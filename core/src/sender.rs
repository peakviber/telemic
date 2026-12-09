//! Protocol v2 WebTransport sender: connects with optional SHA-256 certificate pinning,
//! exchanges control JSON, encodes 48 kHz mono PCM to Opus, and sends redundant datagrams.

use crate::audio::OpusEncoder;
use crate::protocol::{
    decode_datagram, read_bounded_line, AudioDatagram, ClientMsg, Datagram, LinkState,
    PingDatagram, ReceiverStats, ServerMsg, KIND_PING, MAX_CONTROL_LINE_BYTES,
};
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::BufReader;
use tokio::sync::{mpsc, watch};
use wtransport::tls::Sha256Digest;
use wtransport::{ClientConfig, Endpoint};

const REDUNDANCY_FRAMES: usize = 3; // current + 2 previous

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SenderConfig {
    /// Receiver address `host:port`.
    pub addr: String,
    /// Session path: `/v2/t/<token>`, `/v2/d/<device_token>`, or `/v2/pair`.
    pub path: String,
    /// Optional 32-byte SHA-256 cert fingerprint for self-signed receivers.
    pub cert_hash: Option<[u8; 32]>,
    /// Additional SHA-256 certificate fingerprints learned from receiver status.
    #[serde(default)]
    pub cert_hashes: Vec<[u8; 32]>,
    pub device_id: String,
    pub device_name: String,
    pub client: String,
    pub version: String,
    /// 10 or 20 ms (default 10 for native).
    pub frame_ms: u8,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SenderStatus {
    pub connected: bool,
    pub link_state: Option<LinkState>,
    pub receiver_name: Option<String>,
    pub receiver_version: Option<String>,
    pub cert_hashes: Vec<String>,
    pub cert_hashes_valid_until: Option<i64>,
    pub device_token: Option<String>,
    pub rtt_ms: Option<f64>,
    pub sent_packets: u64,
    pub remote_stats: Option<ReceiverStats>,
}

pub struct Sender {
    pcm_tx: mpsc::UnboundedSender<Vec<f32>>,
    status: Arc<Mutex<SenderStatus>>,
    shutdown_tx: watch::Sender<bool>,
}

impl Sender {
    pub async fn connect(config: SenderConfig) -> Result<Self> {
        if config.frame_ms != 10 && config.frame_ms != 20 {
            bail!("frame_ms must be 10 or 20");
        }
        let mut cert_hashes = Vec::new();
        for hash in config.cert_hashes {
            if !cert_hashes.contains(&hash) {
                cert_hashes.push(hash);
            }
        }
        if let Some(hash) = config.cert_hash {
            if !cert_hashes.contains(&hash) {
                cert_hashes.push(hash);
            }
        }
        let builder = ClientConfig::builder().with_bind_default();
        let client_cfg = if !cert_hashes.is_empty() {
            builder
                .with_server_certificate_hashes(cert_hashes.into_iter().map(Sha256Digest::new))
                .keep_alive_interval(Some(Duration::from_secs(3)))
                .build()
        } else {
            builder
                .with_native_certs()
                .keep_alive_interval(Some(Duration::from_secs(3)))
                .build()
        };
        let endpoint = Endpoint::client(client_cfg)?;
        let url = format!("https://{}{}", config.addr, config.path);
        let conn = endpoint.connect(&url).await?;

        let status = Arc::new(Mutex::new(SenderStatus {
            connected: true,
            ..Default::default()
        }));
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let (pcm_tx, mut pcm_rx) = mpsc::unbounded_channel::<Vec<f32>>();

        // Control stream: send Hello, read Status & Stats.
        let (mut ctrl_send, ctrl_recv) = conn.open_bi().await?.await?;
        let hello = ClientMsg::Hello {
            device_id: config.device_id.clone(),
            name: config.device_name.clone(),
            client: config.client.clone(),
            version: config.version.clone(),
        };
        let mut line = serde_json::to_string(&hello)?;
        line.push('\n');
        ctrl_send.write_all(line.as_bytes()).await?;

        {
            let status = status.clone();
            let shutdown_ctrl = shutdown_tx.clone();
            tokio::spawn(async move {
                let mut reader = BufReader::new(ctrl_recv);
                while let Ok(Some(buf)) = read_bounded_line(&mut reader, MAX_CONTROL_LINE_BYTES).await {
                    let Ok(msg) = serde_json::from_str::<ServerMsg>(buf.trim()) else { continue };
                    let mut should_close = false;
                    {
                        let mut st = status.lock().unwrap();
                        match msg {
                            ServerMsg::Status {
                                state,
                                receiver_name,
                                receiver_version,
                                cert_hashes,
                                cert_hashes_valid_until,
                                device_token,
                            } => {
                                st.link_state = Some(state);
                                st.receiver_name = Some(receiver_name);
                                if !receiver_version.is_empty() {
                                    st.receiver_version = Some(receiver_version);
                                }
                                if device_token.is_some() {
                                    st.device_token = device_token;
                                }
                                if !cert_hashes.is_empty() {
                                    st.cert_hashes = cert_hashes;
                                }
                                if cert_hashes_valid_until.is_some() {
                                    st.cert_hashes_valid_until = cert_hashes_valid_until;
                                }
                                if state == LinkState::Denied {
                                    should_close = true;
                                }
                            }
                            ServerMsg::Stats(s) => {
                                st.remote_stats = Some(s);
                            }
                        }
                    }
                    if should_close {
                        let _ = shutdown_ctrl.send(true);
                        break;
                    }
                }
            });
        }

        // Main audio + ping loop.
        let frame_ms = config.frame_ms;
        let frame_samples = (frame_ms as usize) * 48;
        let status_bg = status.clone();
        tokio::spawn(async move {
            let Ok(mut encoder) = OpusEncoder::new() else { return };
            let start = Instant::now();
            let mut accum: Vec<f32> = Vec::with_capacity(frame_samples * 2);
            let mut history: VecDeque<Vec<u8>> = VecDeque::with_capacity(REDUNDANCY_FRAMES);
            let mut seq: u32 = 0;
            let mut ping_id: u32 = 0;
            let mut pinger = tokio::time::interval(Duration::from_millis(500));

            loop {
                tokio::select! {
                    Some(samples) = pcm_rx.recv() => {
                        accum.extend_from_slice(&samples);
                        while accum.len() >= frame_samples {
                            let frame: Vec<f32> = accum.drain(..frame_samples).collect();
                            if let Ok(opus) = encoder.encode(&frame) {
                                history.push_front(opus);
                                while history.len() > REDUNDANCY_FRAMES {
                                    history.pop_back();
                                }
                                let pkt = AudioDatagram {
                                    frame_ms,
                                    seq,
                                    timestamp_ms: start.elapsed().as_millis() as u32,
                                    frames: history.iter().cloned().collect(),
                                };
                                if let Ok(bytes) = pkt.encode() {
                                    if conn.send_datagram(bytes).is_ok() {
                                        status_bg.lock().unwrap().sent_packets += 1;
                                    }
                                }
                                seq = seq.wrapping_add(1);
                            }
                        }
                    }
                    dgram = conn.receive_datagram() => {
                        let Ok(d) = dgram else { break };
                        if let Ok(Datagram::Pong(p)) = decode_datagram(&d.payload()) {
                            let now_us = start.elapsed().as_micros() as u64;
                            if now_us >= p.sent_us {
                                status_bg.lock().unwrap().rtt_ms = Some((now_us - p.sent_us) as f64 / 1000.0);
                            }
                        }
                    }
                    _ = pinger.tick() => {
                        ping_id = ping_id.wrapping_add(1);
                        let p = PingDatagram { ping_id, sent_us: start.elapsed().as_micros() as u64 };
                        let _ = conn.send_datagram(p.encode(KIND_PING).to_vec());
                    }
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            let _ = ctrl_send.write_all(b"{\"type\":\"bye\",\"reason\":\"user_stop\"}\n").await;
                            conn.close(0u32.into(), b"bye");
                            break;
                        }
                    }
                }
            }
            status_bg.lock().unwrap().connected = false;
        });

        Ok(Self { pcm_tx, status, shutdown_tx })
    }

    pub fn push_pcm(&self, samples: &[f32]) {
        let _ = self.pcm_tx.send(samples.to_vec());
    }

    pub fn status(&self) -> SenderStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn disconnect(&self) {
        let _ = self.shutdown_tx.send(true);
    }
}

impl Drop for Sender {
    fn drop(&mut self) {
        self.disconnect();
    }
}
