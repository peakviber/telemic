//! Protocol v2 WebTransport receiver: auth/allowlist, control stream, jitter buffer,
//! Opus decode, single-layer adaptive playout, and pluggable PCM sink.

use crate::audio::{peak, OpusDecoder};
use crate::cert::{build_pairing_url, local_ips, random_token_b64url};
use crate::identity_store::IdentityStore;
use crate::jitter::{JitterBuffer, JitterOutput};
use crate::playout::Playout;
use crate::protocol::{
    decode_datagram, read_bounded_line, AudioDatagram, ClientMsg, Datagram, LinkState,
    ReceiverStats, ServerMsg, KIND_PONG, MAX_CONTROL_LINE_BYTES, RECEIVER_PORTS,
};
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::net::IpAddr;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::BufReader;
use tokio::sync::{mpsc, watch};
use wtransport::{Endpoint, ServerConfig};

pub const DEFAULT_PAGE_URL: &str = "https://send.telemic.app/";
pub const CORE_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_PENDING_PEERS: usize = 8;
const PENDING_SESSION_TIMEOUT: Duration = Duration::from_secs(60);
const IDENTITY_POLICY_INTERVAL: Duration = Duration::from_secs(60 * 60);

/// Receives 48 kHz mono float32 PCM frames (10 ms = 480 samples per tick).
pub type PcmSinkFn = Arc<dyn Fn(&[f32]) + Send + Sync>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceiverConfig {
    /// Explicit UDP port, or `None` to bind the first free port in `RECEIVER_PORTS`.
    pub port: Option<u16>,
    pub receiver_name: String,
    /// Version reported to senders; defaults to the core version.
    #[serde(default)]
    pub receiver_version: Option<String>,
    /// Optional directory for the persisted receiver identity and pairing token.
    #[serde(default)]
    pub state_dir: Option<String>,
    pub page_url: String,
    /// Previously persisted approved device tokens (`device_token -> device_id`).
    #[serde(default)]
    pub approved_tokens: HashMap<String, String>,
}

impl Default for ReceiverConfig {
    fn default() -> Self {
        Self {
            port: None,
            receiver_name: "Telemic".into(),
            receiver_version: None,
            state_dir: None,
            page_url: DEFAULT_PAGE_URL.into(),
            approved_tokens: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerSnapshot {
    pub id: String,
    pub name: String,
    pub client: String,
    pub version: String,
    pub state: LinkState,
    pub muted: bool,
    pub gain: f32,
    pub stats: ReceiverStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReceiverSnapshot {
    pub port: u16,
    pub cert_hash: String,
    pub cert_hashes: [String; 2],
    pub cert_hashes_valid_until: i64,
    pub pairing_token: String,
    pub pairing_urls: Vec<String>,
    pub active_peer_id: Option<String>,
    pub peers: Vec<PeerSnapshot>,
    /// Currently approved device tokens (`device_token -> device_id`), for persistence across restarts.
    #[serde(default)]
    pub approved_tokens: HashMap<String, String>,
}

static NEXT_SESSION_ID: AtomicU64 = AtomicU64::new(1);

struct PeerState {
    session_id: u64,
    id: String,
    name: String,
    client: String,
    version: String,
    state: LinkState,
    device_token: Option<String>,
    muted: bool,
    gain: f32,
    jb: JitterBuffer,
    decoder: OpusDecoder,
    playout: Playout,
    last_samples: usize,
    last_arrival: Option<Instant>,
    stats: ReceiverStats,
    control_tx: Option<mpsc::UnboundedSender<ServerMsg>>,
    conn: Option<wtransport::Connection>,
}

impl PeerState {
    fn new(
        session_id: u64,
        id: String,
        name: String,
        client: String,
        version: String,
        state: LinkState,
    ) -> Result<Self> {
        Ok(Self {
            session_id,
            id,
            name,
            client,
            version,
            state,
            device_token: None,
            muted: false,
            gain: 1.0,
            jb: JitterBuffer::new(),
            decoder: OpusDecoder::new()?,
            playout: Playout::new(),
            last_samples: 960,
            last_arrival: None,
            stats: ReceiverStats::default(),
            control_tx: None,
            conn: None,
        })
    }

    fn on_audio(&mut self, a: &AudioDatagram) -> Result<()> {
        let now = Instant::now();
        self.stats.packets += 1;
        if let Some(prev) = self.last_arrival {
            let gap = now.duration_since(prev).as_secs_f64() * 1000.0;
            let expected = a.frame_ms as f64;
            self.stats.jitter_ms += ((gap - expected).abs() - self.stats.jitter_ms) / 16.0;
            self.playout.observe_jitter(self.stats.jitter_ms);
        }
        self.last_arrival = Some(now);

        self.jb.insert(a.seq, &a.frames);
        self.stats.late = self.jb.late_count();
        self.stats.resyncs = self.jb.resync_count();

        let expected_samples = (a.frame_ms as usize) * 48;
        while let Some(out) = self.jb.pop() {
            let pcm = match out {
                JitterOutput::Frame { data, recovered } => {
                    if recovered {
                        self.stats.recovered += 1;
                    }
                    self.decoder.decode(&data)?
                }
                JitterOutput::Conceal => {
                    self.stats.concealed += 1;
                    self.decoder.conceal(self.last_samples.max(expected_samples))?
                }
            };
            self.last_samples = pcm.len();
            self.stats.frames += 1;
            self.stats.peak = self.stats.peak.max(peak(pcm));
            if !self.muted {
                self.playout.append(pcm);
            }
        }
        self.stats.buffer_ms = self.playout.buffered_ms();
        Ok(())
    }

    fn snapshot(&self) -> PeerSnapshot {
        PeerSnapshot {
            id: self.id.clone(),
            name: self.name.clone(),
            client: self.client.clone(),
            version: self.version.clone(),
            state: self.state,
            muted: self.muted,
            gain: self.gain,
            stats: self.stats.clone(),
        }
    }
}

struct Inner {
    receiver_name: String,
    receiver_version: String,
    page_url: String,
    port: u16,
    cert_hash: [u8; 32],
    cert_hash_b64url: String,
    cert_hashes: [String; 2],
    cert_hashes_valid_until: i64,
    identity_store: IdentityStore,
    ips: Vec<std::net::IpAddr>,
    pairing_token: String,
    pairing_urls: Vec<String>,
    approved_tokens: HashMap<String, String>, // device_token -> device_id
    active_peer_id: Option<String>,
    stopped: bool,
    peers: HashMap<String, PeerState>,
}

impl Inner {
    fn snapshot(&self) -> ReceiverSnapshot {
        let mut peers: Vec<PeerSnapshot> = self.peers.values().map(|p| p.snapshot()).collect();
        peers.sort_by(|a, b| a.name.cmp(&b.name).then(a.id.cmp(&b.id)));
        ReceiverSnapshot {
            port: self.port,
            cert_hash: self.cert_hash_b64url.clone(),
            cert_hashes: self.cert_hashes.clone(),
            cert_hashes_valid_until: self.cert_hashes_valid_until,
            pairing_token: self.pairing_token.clone(),
            pairing_urls: self.pairing_urls.clone(),
            active_peer_id: self.active_peer_id.clone(),
            peers,
            approved_tokens: self.approved_tokens.clone(),
        }
    }

    fn send_status(
        receiver_name: &str,
        receiver_version: &str,
        cert_hashes: &[String; 2],
        cert_hashes_valid_until: i64,
        peer: &PeerState,
    ) {
        if let Some(tx) = &peer.control_tx {
            let _ = tx.send(ServerMsg::Status {
                state: peer.state,
                receiver_name: receiver_name.to_string(),
                receiver_version: receiver_version.to_string(),
                cert_hashes: cert_hashes.to_vec(),
                cert_hashes_valid_until: Some(cert_hashes_valid_until),
                device_token: peer.device_token.clone(),
            });
        }
    }

    fn set_active(&mut self, target_id: Option<String>) {
        self.active_peer_id = target_id.clone();
        let receiver_name = self.receiver_name.clone();
        let receiver_version = self.receiver_version.clone();
        let cert_hashes = self.cert_hashes.clone();
        let cert_hashes_valid_until = self.cert_hashes_valid_until;
        let ids: Vec<String> = self.peers.keys().cloned().collect();
        for id in ids {
            if let Some(p) = self.peers.get_mut(&id) {
                if matches!(p.state, LinkState::Active | LinkState::Standby) {
                    let next = if target_id.as_deref() == Some(id.as_str()) {
                        LinkState::Active
                    } else {
                        LinkState::Standby
                    };
                    if p.state != next {
                        p.state = next;
                        if next == LinkState::Active {
                            p.playout.reset();
                        }
                        Self::send_status(
                            &receiver_name,
                            &receiver_version,
                            &cert_hashes,
                            cert_hashes_valid_until,
                            p,
                        );
                    }
                }
            }
        }
    }
}

pub struct Receiver {
    inner: Arc<Mutex<Inner>>,
    shutdown_tx: watch::Sender<bool>,
    rt: tokio::runtime::Handle,
    mixer_task: Mutex<Option<tokio::task::JoinHandle<()>>>,
}

impl Receiver {
    pub async fn start(config: ReceiverConfig, sink: PcmSinkFn) -> Result<Self> {
        let identity_store = IdentityStore::load_or_create(
            config
                .state_dir
                .as_deref()
                .filter(|dir| !dir.is_empty())
                .map(Path::new),
        )?;
        Self::start_with_identity_store(config, sink, identity_store).await
    }

    #[cfg(test)]
    pub(crate) async fn start_at(
        config: ReceiverConfig,
        sink: PcmSinkFn,
        now: i64,
    ) -> Result<Self> {
        let identity_store = IdentityStore::load_at(
            config
                .state_dir
                .as_deref()
                .filter(|dir| !dir.is_empty())
                .map(Path::new),
            now,
        )?;
        Self::start_with_identity_store(config, sink, identity_store).await
    }

    async fn start_with_identity_store(
        config: ReceiverConfig,
        sink: PcmSinkFn,
        identity_store: IdentityStore,
    ) -> Result<Self> {
        let cert_hash = identity_store.current.cert_hash;
        let cert_hashes = identity_store.cert_hashes();
        let cert_hashes_valid_until = identity_store.cert_hashes_valid_until();
        let pairing_token = identity_store.pairing_token.clone();
        let ips = local_ips();
        let receiver_version = config
            .receiver_version
            .filter(|version| !version.is_empty())
            .unwrap_or_else(|| CORE_VERSION.to_string());

        let (endpoint, port) = bind_endpoint(
            config.port,
            identity_store.current.identity.clone_identity(),
        )?;
        let pairing_urls = build_all_pairing_urls(
            &config.page_url,
            &ips,
            port,
            &pairing_token,
            cert_hash,
            &config.receiver_name,
        );

        let inner = Arc::new(Mutex::new(Inner {
            receiver_name: config.receiver_name,
            receiver_version,
            page_url: config.page_url,
            port,
            cert_hash,
            cert_hash_b64url: cert_hashes[0].clone(),
            cert_hashes,
            cert_hashes_valid_until,
            identity_store,
            ips,
            pairing_token,
            pairing_urls,
            approved_tokens: config.approved_tokens,
            active_peer_id: None,
            stopped: false,
            peers: HashMap::new(),
        }));

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

        // 10 ms playout mixer tick -> PCM sink.
        let mixer_task = {
            let inner = inner.clone();
            let mut rx = shutdown_tx.subscribe();
            tokio::spawn(async move {
                let mut interval = tokio::time::interval(Duration::from_millis(10));
                interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                let mut pcm = vec![0.0f32; 480];
                loop {
                    tokio::select! {
                        _ = interval.tick() => {
                            let produced = {
                                let mut g = inner.lock().unwrap();
                                if let Some(active_id) = g.active_peer_id.clone() {
                                    if let Some(peer) = g.peers.get_mut(&active_id) {
                                        if peer.state == LinkState::Active && !peer.muted {
                                            peer.playout.read(&mut pcm, peer.gain)
                                        } else {
                                            false
                                        }
                                    } else {
                                        false
                                    }
                                } else {
                                    false
                                }
                            };
                            if produced {
                                (sink)(&pcm);
                            }
                        }
                        _ = rx.changed() => {
                            if *rx.borrow() {
                                break;
                            }
                        }
                    }
                }
            })
        };

        // Accept WebTransport sessions and periodically apply the identity rotation policy.
        {
            let inner = inner.clone();
            tokio::spawn(async move {
                let mut policy_check = tokio::time::interval_at(
                    tokio::time::Instant::now() + IDENTITY_POLICY_INTERVAL,
                    IDENTITY_POLICY_INTERVAL,
                );
                policy_check.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
                let mut ip_refresh = tokio::time::interval_at(
                    tokio::time::Instant::now() + Duration::from_secs(5),
                    Duration::from_secs(5),
                );
                ip_refresh.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
                loop {
                    tokio::select! {
                        incoming = endpoint.accept() => {
                            let inner = inner.clone();
                            let rx = shutdown_rx.clone();
                            tokio::spawn(async move {
                                let _ = handle_session(incoming, inner, rx).await;
                            });
                        }
                        _ = ip_refresh.tick() => {
                            let current_ips = crate::cert::local_ips();
                            let mut g = inner.lock().unwrap();
                            if g.ips != current_ips {
                                g.ips = current_ips;
                                g.pairing_urls = build_all_pairing_urls(
                                    &g.page_url,
                                    &g.ips,
                                    port,
                                    &g.pairing_token,
                                    g.cert_hash,
                                    &g.receiver_name,
                                );
                            }
                        }
                        _ = policy_check.tick() => {
                            let mut g = inner.lock().unwrap();
                            let previous = g.identity_store.duplicate();
                            match g.identity_store.apply_policy_now() {
                                Ok(true) => {
                                    let new_cfg = ServerConfig::builder()
                                        .with_bind_default(port)
                                        .with_identity(g.identity_store.current.identity.clone_identity())
                                        .keep_alive_interval(Some(Duration::from_secs(3)))
                                        .build();
                                    if endpoint.reload_config(new_cfg, false).is_ok() {
                                        g.cert_hash = g.identity_store.current.cert_hash;
                                        g.cert_hashes = g.identity_store.cert_hashes();
                                        g.cert_hash_b64url = g.cert_hashes[0].clone();
                                        g.cert_hashes_valid_until =
                                            g.identity_store.cert_hashes_valid_until();
                                        g.ips = local_ips();
                                        g.pairing_urls = build_all_pairing_urls(
                                            &g.page_url,
                                            &g.ips,
                                            port,
                                            &g.pairing_token,
                                            g.cert_hash,
                                            &g.receiver_name,
                                        );
                                        if let Err(error) = g.identity_store.save() {
                                            eprintln!("failed to persist rotated receiver identity: {error:#}");
                                        }
                                        let receiver_name = g.receiver_name.clone();
                                        let receiver_version = g.receiver_version.clone();
                                        let cert_hashes = g.cert_hashes.clone();
                                        let cert_hashes_valid_until = g.cert_hashes_valid_until;
                                        for peer in g.peers.values() {
                                            Inner::send_status(
                                                &receiver_name,
                                                &receiver_version,
                                                &cert_hashes,
                                                cert_hashes_valid_until,
                                                peer,
                                            );
                                        }
                                    } else {
                                        g.identity_store = previous;
                                    }
                                }
                                Ok(false) => {}
                                Err(error) => {
                                    g.identity_store = previous;
                                    eprintln!("failed to rotate receiver identity: {error:#}");
                                }
                            }
                        }
                        _ = shutdown_rx.changed() => {
                            if *shutdown_rx.borrow() {
                                break;
                            }
                        }
                    }
                }
            });
        }

        Ok(Self {
            inner,
            shutdown_tx,
            rt: tokio::runtime::Handle::current(),
            mixer_task: Mutex::new(Some(mixer_task)),
        })
    }

    pub fn snapshot(&self) -> ReceiverSnapshot {
        self.inner.lock().unwrap().snapshot()
    }

    pub fn port(&self) -> u16 {
        self.inner.lock().unwrap().port
    }

    pub fn cert_hash_b64url(&self) -> String {
        self.inner.lock().unwrap().cert_hash_b64url.clone()
    }

    pub fn pairing_token(&self) -> String {
        self.inner.lock().unwrap().pairing_token.clone()
    }

    pub fn decide(&self, peer_id: &str, approve: bool) {
        let mut g = self.inner.lock().unwrap();
        let rname = g.receiver_name.clone();
        let receiver_version = g.receiver_version.clone();
        let cert_hashes = g.cert_hashes.clone();
        let cert_hashes_valid_until = g.cert_hashes_valid_until;
        if approve {
            if !g.peers.contains_key(peer_id) {
                return;
            }
            let token = random_token_b64url();
            g.approved_tokens.insert(token.clone(), peer_id.to_string());
            let should_activate = !g.stopped && g.active_peer_id.is_none();
            if let Some(p) = g.peers.get_mut(peer_id) {
                p.device_token = Some(token);
                p.state = if should_activate { LinkState::Active } else { LinkState::Standby };
                Inner::send_status(
                    &rname,
                    &receiver_version,
                    &cert_hashes,
                    cert_hashes_valid_until,
                    p,
                );
            }
            if should_activate {
                g.active_peer_id = Some(peer_id.to_string());
            }
        } else if let Some(p) = g.peers.get_mut(peer_id) {
            p.state = LinkState::Denied;
            Inner::send_status(
                &rname,
                &receiver_version,
                &cert_hashes,
                cert_hashes_valid_until,
                p,
            );
            if let Some(c) = p.conn.clone() {
                self.rt.spawn(async move {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    c.close(0u32.into(), b"denied");
                });
            }
        }
    }

    pub fn select(&self, peer_id: Option<&str>) {
        let mut g = self.inner.lock().unwrap();
        g.stopped = peer_id.is_none();
        g.set_active(peer_id.map(|s| s.to_string()));
    }

    pub fn set_muted(&self, peer_id: &str, muted: bool) {
        if let Some(p) = self.inner.lock().unwrap().peers.get_mut(peer_id) {
            p.muted = muted;
            if muted {
                p.playout.reset();
            }
        }
    }

    pub fn set_gain(&self, peer_id: &str, gain: f32) {
        if let Some(p) = self.inner.lock().unwrap().peers.get_mut(peer_id) {
            p.gain = gain.clamp(0.0, 4.0);
        }
    }

    pub fn forget(&self, peer_id: &str) {
        let mut g = self.inner.lock().unwrap();
        let pairing_token = random_token_b64url();
        g.pairing_token = pairing_token.clone();
        g.identity_store.pairing_token = pairing_token;
        if let Err(error) = g.identity_store.save() {
            eprintln!("failed to persist receiver identity after forgetting peer: {error:#}");
        }
        g.pairing_urls = build_all_pairing_urls(
            &g.page_url,
            &g.ips,
            g.port,
            &g.pairing_token,
            g.cert_hash,
            &g.receiver_name,
        );
        let rname = g.receiver_name.clone();
        let receiver_version = g.receiver_version.clone();
        let cert_hashes = g.cert_hashes.clone();
        let cert_hashes_valid_until = g.cert_hashes_valid_until;
        g.approved_tokens.retain(|_, v| v != peer_id);
        let was_active = g.active_peer_id.as_deref() == Some(peer_id);
        if let Some(p) = g.peers.get_mut(peer_id) {
            p.device_token = None;
            p.state = LinkState::Denied;
            Inner::send_status(
                &rname,
                &receiver_version,
                &cert_hashes,
                cert_hashes_valid_until,
                p,
            );
            if let Some(c) = p.conn.clone() {
                self.rt.spawn(async move {
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    c.close(0u32.into(), b"forgotten");
                });
            }
        }
        if was_active {
            let next = if g.stopped {
                None
            } else {
                g.peers
                    .values()
                    .find(|p| p.id != peer_id && p.state == LinkState::Standby)
                    .map(|p| p.id.clone())
            };
            g.set_active(next);
        }
    }

    pub fn stop(&self) {
        let _ = self.shutdown_tx.send(true);
    }

    /// Signals shutdown and waits for the PCM mixer task to exit so no further sink callbacks run.
    pub async fn stop_and_wait(&self) {
        self.stop();
        let handle = self.mixer_task.lock().unwrap().take();
        if let Some(h) = handle {
            let _ = h.await;
        }
    }
}

impl Drop for Receiver {
    fn drop(&mut self) {
        self.stop();
    }
}

fn build_all_pairing_urls(
    page_url: &str,
    ips: &[IpAddr],
    port: u16,
    pairing_token: &str,
    cert_hash: [u8; 32],
    receiver_name: &str,
) -> Vec<String> {
    let mut urls: Vec<String> = ips
        .iter()
        .map(|ip| build_pairing_url(page_url, ip, port, pairing_token, cert_hash, Some(receiver_name)))
        .collect();
    let loopback: IpAddr = "127.0.0.1".parse().unwrap();
    urls.push(build_pairing_url(
        page_url,
        &loopback,
        port,
        pairing_token,
        cert_hash,
        Some(receiver_name),
    ));
    urls
}

fn bind_endpoint(explicit: Option<u16>, identity: wtransport::Identity) -> Result<(Endpoint<wtransport::endpoint::endpoint_side::Server>, u16)> {
    if let Some(port) = explicit {
        let cfg = ServerConfig::builder()
            .with_bind_default(port)
            .with_identity(identity)
            .keep_alive_interval(Some(Duration::from_secs(3)))
            .build();
        let ep = Endpoint::server(cfg)?;
        let actual = ep.local_addr()?.port();
        return Ok((ep, actual));
    }
    let mut last_err = None;
    for port in RECEIVER_PORTS {
        let cfg = ServerConfig::builder()
            .with_bind_default(port)
            .with_identity(identity.clone_identity())
            .keep_alive_interval(Some(Duration::from_secs(3)))
            .build();
        match Endpoint::server(cfg) {
            Ok(ep) => return Ok((ep, port)),
            Err(e) => last_err = Some(e),
        }
    }
    bail!("no free receiver port in {:?}: {:?}", RECEIVER_PORTS, last_err)
}

enum AuthMode {
    PairingToken,
    DeviceToken { device_id: String, token: String },
    PairRequest,
}

fn classify_path(path: &str, inner: &Inner) -> Option<AuthMode> {
    if let Some(tok) = path.strip_prefix("/v2/t/") {
        if tok == inner.pairing_token {
            return Some(AuthMode::PairingToken);
        }
        return None;
    }
    if let Some(tok) = path.strip_prefix("/v2/d/") {
        if let Some(device_id) = inner.approved_tokens.get(tok) {
            return Some(AuthMode::DeviceToken {
                device_id: device_id.clone(),
                token: tok.to_string(),
            });
        }
        return None;
    }
    if path == "/v2/pair" {
        let pending = inner
            .peers
            .values()
            .filter(|p| p.state == LinkState::Pending)
            .count();
        if pending >= MAX_PENDING_PEERS {
            return None;
        }
        return Some(AuthMode::PairRequest);
    }
    None
}

async fn handle_session(
    incoming: wtransport::endpoint::IncomingSession,
    inner: Arc<Mutex<Inner>>,
    mut shutdown_rx: watch::Receiver<bool>,
) -> Result<()> {
    let request = incoming.await?;
    let path = request.path().to_string();
    let remote = request.remote_address();

    let auth = {
        let g = inner.lock().unwrap();
        classify_path(&path, &g)
    };
    let Some(auth) = auth else {
        request.forbidden().await;
        return Ok(());
    };

    let conn = request.accept().await?;
    let default_id = match &auth {
        AuthMode::DeviceToken { device_id, .. } => device_id.clone(),
        _ => format!("peer-{}", remote),
    };
    let (ctrl_tx, mut ctrl_rx) = mpsc::unbounded_channel::<ServerMsg>();

    let session_id = NEXT_SESSION_ID.fetch_add(1, Ordering::Relaxed);
    let peer_id = Arc::new(Mutex::new(default_id.clone()));
    {
        let mut g = inner.lock().unwrap();
        if matches!(auth, AuthMode::PairRequest) {
            let pending = g.peers.values().filter(|p| p.state == LinkState::Pending).count();
            if pending >= MAX_PENDING_PEERS {
                conn.close(0u32.into(), b"too many pending requests");
                return Ok(());
            }
        }
        let should_activate = match &auth {
            AuthMode::PairingToken | AuthMode::DeviceToken { .. } => {
                !g.stopped
                    && (g.active_peer_id.is_none()
                        || g.active_peer_id.as_deref() == Some(default_id.as_str()))
            }
            AuthMode::PairRequest => false,
        };
        let initial_state = match &auth {
            AuthMode::PairingToken | AuthMode::DeviceToken { .. } => {
                if should_activate {
                    LinkState::Active
                } else {
                    LinkState::Standby
                }
            }
            AuthMode::PairRequest => LinkState::Pending,
        };
        let mut peer = PeerState::new(
            session_id,
            default_id.clone(),
            remote.ip().to_string(),
            "unknown".into(),
            "".into(),
            initial_state,
        )?;
        match &auth {
            AuthMode::PairingToken => {
                let dt = random_token_b64url();
                g.approved_tokens.insert(dt.clone(), default_id.clone());
                peer.device_token = Some(dt);
            }
            AuthMode::DeviceToken { token, .. } => {
                if !g.approved_tokens.contains_key(token) {
                    conn.close(0u32.into(), b"revoked");
                    return Ok(());
                }
                peer.device_token = Some(token.clone());
            }
            AuthMode::PairRequest => {}
        }
        peer.control_tx = Some(ctrl_tx.clone());
        peer.conn = Some(conn.clone());
        if let Some(prev) = g.peers.get(&default_id) {
            peer.muted = prev.muted;
            peer.gain = prev.gain;
        }
        g.peers.insert(default_id.clone(), peer);
        if should_activate {
            g.set_active(Some(default_id.clone()));
        }
    }

    // Spawn control stream handler (client opens one bidirectional stream).
    {
        let conn_bi = conn.clone();
        let inner_bi = inner.clone();
        let peer_id_bi = peer_id.clone();
        let auth_approved = !matches!(auth, AuthMode::PairRequest);
        tokio::spawn(async move {
            let Ok((mut send, recv)) = conn_bi.accept_bi().await else { return };
            let conn_writer = conn_bi.clone();
            let writer = tokio::spawn(async move {
                while let Some(msg) = ctrl_rx.recv().await {
                    let is_denied = matches!(
                        msg,
                        ServerMsg::Status { state: LinkState::Denied, .. }
                    );
                    if let Ok(mut line) = serde_json::to_string(&msg) {
                        line.push('\n');
                        if send.write_all(line.as_bytes()).await.is_err() {
                            break;
                        }
                    }
                    if is_denied {
                        let _ = send.finish().await;
                        conn_writer.close(0u32.into(), b"denied");
                        break;
                    }
                }
            });

            let mut reader = BufReader::new(recv);
            while let Ok(Some(line)) = read_bounded_line(&mut reader, MAX_CONTROL_LINE_BYTES).await {
                let Ok(msg) = serde_json::from_str::<ClientMsg>(line.trim()) else { continue };
                match msg {
                    ClientMsg::Hello { device_id, name, client, version } => {
                        let mut g = inner_bi.lock().unwrap();
                        let old_id = {
                            let mut pid = peer_id_bi.lock().unwrap();
                            let old = pid.clone();
                            if !device_id.is_empty() {
                                *pid = device_id.clone();
                            }
                            old
                        };
                        let new_id = peer_id_bi.lock().unwrap().clone();
                        if let Some(mut peer) = g.peers.remove(&old_id) {
                            peer.id = new_id.clone();
                            peer.name = name.chars().take(64).collect();
                            peer.client = client;
                            peer.version = version;
                            if auth_approved && peer.state != LinkState::Denied {
                                if let Some(dt) = &peer.device_token {
                                    if g.approved_tokens.contains_key(dt) {
                                        g.approved_tokens.insert(dt.clone(), new_id.clone());
                                    } else {
                                        peer.device_token = None;
                                        peer.state = LinkState::Denied;
                                    }
                                }
                            }
                            g.peers.insert(new_id.clone(), peer);
                            if g.active_peer_id.as_deref() == Some(old_id.as_str()) {
                                g.active_peer_id = Some(new_id.clone());
                            }
                            if let Some(p) = g.peers.get(&new_id) {
                                Inner::send_status(
                                    &g.receiver_name,
                                    &g.receiver_version,
                                    &g.cert_hashes,
                                    g.cert_hashes_valid_until,
                                    p,
                                );
                            }
                        }
                    }
                    ClientMsg::Bye { .. } => {
                        conn_bi.close(0u32.into(), b"bye");
                        break;
                    }
                }
            }
            writer.abort();
        });
    }

    let mut stats_tick = tokio::time::interval(Duration::from_secs(1));
    let pending_timeout = tokio::time::sleep(PENDING_SESSION_TIMEOUT);
    tokio::pin!(pending_timeout);
    let mut check_pending_timeout = matches!(auth, AuthMode::PairRequest);
    loop {
        tokio::select! {
            _ = &mut pending_timeout, if check_pending_timeout => {
                check_pending_timeout = false;
                let pid = peer_id.lock().unwrap().clone();
                let still_pending = inner
                    .lock()
                    .unwrap()
                    .peers
                    .get(&pid)
                    .map(|p| p.state == LinkState::Pending)
                    .unwrap_or(false);
                if still_pending {
                    conn.close(0u32.into(), b"pairing timeout");
                    break;
                }
            }
            dgram = conn.receive_datagram() => {
                let dgram = match dgram {
                    Ok(d) => d,
                    Err(_) => break,
                };
                match decode_datagram(&dgram.payload()) {
                    Ok(Datagram::Audio(a)) => {
                        let pid = peer_id.lock().unwrap().clone();
                        let mut g = inner.lock().unwrap();
                        if let Some(peer) = g.peers.get_mut(&pid) {
                            if peer.session_id == session_id && peer.state == LinkState::Active {
                                let _ = peer.on_audio(&a);
                            }
                        }
                    }
                    Ok(Datagram::Ping(p)) => {
                        let _ = conn.send_datagram(p.encode(KIND_PONG).to_vec());
                    }
                    _ => {}
                }
            }
            _ = stats_tick.tick() => {
                let pid = peer_id.lock().unwrap().clone();
                let rtt = conn.rtt().as_secs_f64() * 1000.0;
                let mut g = inner.lock().unwrap();
                if let Some(peer) = g.peers.get_mut(&pid) {
                    if peer.session_id != session_id {
                        continue;
                    }
                    peer.stats.quic_rtt_ms = (rtt * 10.0).round() / 10.0;
                    peer.stats.buffer_ms = (peer.playout.buffered_ms() * 10.0).round() / 10.0;
                    peer.stats.jitter_ms = (peer.stats.jitter_ms * 10.0).round() / 10.0;
                    if peer.state == LinkState::Active {
                        if let Some(tx) = &peer.control_tx {
                            let _ = tx.send(ServerMsg::Stats(peer.stats.clone()));
                        }
                    }
                    peer.stats.peak = 0.0;
                }
            }
            _ = shutdown_rx.changed() => {
                if *shutdown_rx.borrow() {
                    conn.close(0u32.into(), b"receiver stopped");
                    break;
                }
            }
        }
    }

    let pid = peer_id.lock().unwrap().clone();
    let mut g = inner.lock().unwrap();
    if g.peers.get(&pid).map(|p| p.session_id) == Some(session_id) {
        g.peers.remove(&pid);
        if g.active_peer_id.as_deref() == Some(pid.as_str()) {
            let next = if g.stopped {
                None
            } else {
                g.peers
                    .values()
                    .find(|p| p.state == LinkState::Standby)
                    .map(|p| p.id.clone())
            };
            g.set_active(next);
        }
    }
    Ok(())
}
