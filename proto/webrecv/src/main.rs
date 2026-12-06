//! Prototype receiver for the browser sender (send.telemic.app).
//!
//! Browser → WebTransport datagrams (QUIC, TLS) → this program → Opus decode →
//! the Telemic virtual microphone driver (127.0.0.1:47811), and/or a WAV file.
//!
//! The certificate is self-signed (valid 14 days, the WebTransport maximum);
//! the page pins its SHA-256 hash, so no public certificate is needed and any
//! reachable IP works (Tailscale, LAN). The link also carries a random token
//! that the session path must match.

use anyhow::{bail, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use std::net::{IpAddr, UdpSocket};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use wtransport::{Endpoint, Identity, ServerConfig};

const DRIVER_ADDR: &str = "127.0.0.1:47811";
const MAX_FRAME: usize = 5760; // 120 ms at 48 kHz
const RESYNC_GAP: u32 = 50;

/// Id of the newest sender; older sessions close so streams never interleave.
static ACTIVE: AtomicU64 = AtomicU64::new(0);

// Datagram types (first byte).
const T_AUDIO: u8 = 1; // n(1) seq(u32 BE, newest) then n × [len(u16 BE) opus], newest first
const T_PING: u8 = 2; // echoed back as T_PONG with the same payload
const T_PONG: u8 = 3;
const T_STATS: u8 = 4; // receiver → page, UTF-8 JSON

struct Args {
    port: u16,
    wav: Option<String>,
    driver: bool,
    page: String,
}

fn parse_args() -> Result<Args> {
    let mut a = Args { port: 47812, wav: None, driver: true, page: "https://send.telemic.app/".into() };
    let mut it = std::env::args().skip(1);
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--port" => a.port = it.next().context("--port needs a value")?.parse()?,
            "--wav" => a.wav = Some(it.next().context("--wav needs a path")?),
            "--no-driver" => a.driver = false,
            "--page" => a.page = it.next().context("--page needs a URL")?,
            "-h" | "--help" => {
                println!("usage: telemic-webrecv [--port 47812] [--wav out.wav] [--no-driver] [--page URL]");
                std::process::exit(0);
            }
            other => bail!("unknown argument {other}"),
        }
    }
    Ok(a)
}

fn is_tailscale(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            o[0] == 100 && (64..128).contains(&o[1])
        }
        IpAddr::V6(v6) => v6.segments()[0] == 0xfd7a && v6.segments()[1] == 0x115c,
    }
}

fn local_ips() -> Vec<IpAddr> {
    let mut ips: Vec<IpAddr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .map(|i| i.ip())
        .filter(|ip| !ip.is_loopback() && !matches!(ip, IpAddr::V6(v6) if (v6.segments()[0] & 0xffc0) == 0xfe80))
        .collect();
    // Tailscale first, then IPv4 LAN, then the rest.
    ips.sort_by_key(|ip| (!is_tailscale(ip), !ip.is_ipv4()));
    ips.dedup();
    ips
}

fn host_port(ip: &IpAddr, port: u16) -> String {
    match ip {
        IpAddr::V4(v4) => format!("{v4}:{port}"),
        IpAddr::V6(v6) => format!("[{v6}]:{port}"),
    }
}

/// Where decoded PCM goes.
struct Sink {
    driver: Option<UdpSocket>,
    wav: Option<hound::WavWriter<std::io::BufWriter<std::fs::File>>>,
}

impl Sink {
    fn write(&mut self, pcm: &[f32]) {
        if let Some(sock) = &self.driver {
            // "RMIC" | type 1 (PCM f32 mono 48 kHz, native endian) | pad(3) | samples
            for chunk in pcm.chunks(1024) {
                let mut buf = Vec::with_capacity(8 + chunk.len() * 4);
                buf.extend_from_slice(b"RMIC\x01\0\0\0");
                for s in chunk {
                    buf.extend_from_slice(&s.to_ne_bytes());
                }
                let _ = sock.send(&buf);
            }
        }
        if let Some(w) = &mut self.wav {
            for s in pcm {
                let _ = w.write_sample(*s);
            }
        }
    }
}

#[derive(Default)]
struct Stats {
    packets: u64,
    frames: u64,
    recovered: u64,
    concealed: u64,
    late: u64,
    resyncs: u64,
    peak: f32,
    // inter-arrival jitter (RFC 3550 style), in ms
    jitter_ms: f64,
    last_arrival: Option<Instant>,
}

struct Session {
    decoder: opus::Decoder,
    next: Option<u32>,
    last_samples: usize,
    pcm: Vec<f32>,
    stats: Stats,
}

impl Session {
    fn new() -> Result<Self> {
        Ok(Self {
            decoder: opus::Decoder::new(48_000, opus::Channels::Mono)?,
            next: None,
            last_samples: 960,
            pcm: vec![0.0; MAX_FRAME],
            stats: Stats::default(),
        })
    }

    fn on_audio(&mut self, d: &[u8], sink: &Mutex<Sink>) -> Result<()> {
        if d.len() < 6 {
            bail!("short audio datagram");
        }
        let n = d[1] as usize;
        let seq = u32::from_be_bytes([d[2], d[3], d[4], d[5]]);
        let mut frames: Vec<&[u8]> = Vec::with_capacity(n);
        let mut off = 6;
        for _ in 0..n {
            let len = u16::from_be_bytes([*d.get(off).context("trunc")?, *d.get(off + 1).context("trunc")?]) as usize;
            off += 2;
            frames.push(d.get(off..off + len).context("trunc")?);
            off += len;
        }
        if frames.is_empty() {
            return Ok(());
        }

        let now = Instant::now();
        self.stats.packets += 1;
        if let Some(prev) = self.stats.last_arrival {
            let gap = now.duration_since(prev).as_secs_f64() * 1000.0;
            let expected = self.last_samples as f64 / 48.0;
            self.stats.jitter_ms += ((gap - expected).abs() - self.stats.jitter_ms) / 16.0;
        }
        self.stats.last_arrival = Some(now);

        let next = *self.next.get_or_insert(seq);
        let ahead = seq.wrapping_sub(next);
        if ahead as i32 >= 0 && ahead > RESYNC_GAP {
            self.stats.resyncs += 1;
            self.next = Some(seq);
        } else if (ahead as i32) < 0 {
            self.stats.late += 1;
            return Ok(());
        }
        let mut s = self.next.unwrap();
        let mut sink = sink.lock().unwrap();
        loop {
            let idx = seq.wrapping_sub(s) as usize;
            let samples = if idx < frames.len() {
                if idx > 0 {
                    self.stats.recovered += 1;
                }
                self.decoder.decode_float(frames[idx], &mut self.pcm, false)?
            } else {
                self.stats.concealed += 1;
                let len = self.last_samples;
                self.decoder.decode_float(&[], &mut self.pcm[..len], false)?
            };
            self.last_samples = samples;
            self.stats.frames += 1;
            let out = &self.pcm[..samples];
            for v in out {
                self.stats.peak = self.stats.peak.max(v.abs());
            }
            sink.write(out);
            if s == seq {
                break;
            }
            s = s.wrapping_add(1);
        }
        self.next = Some(seq.wrapping_add(1));
        Ok(())
    }
}

async fn handle(incoming: wtransport::endpoint::IncomingSession, token: Arc<String>, sink: Arc<Mutex<Sink>>) -> Result<()> {
    let request = incoming.await?;
    let who = request.remote_address();
    if request.path().trim_start_matches('/') != token.as_str() {
        eprintln!("rejected {who}: wrong token");
        request.forbidden().await;
        return Ok(());
    }
    let conn = request.accept().await?;
    // Claimed on the first audio packet, so a sender that never starts
    // (e.g. mic permission denied) doesn't cut off the current one.
    let mut id = None;
    eprintln!("connected: {who}");
    let mut session = Session::new()?;
    let mut tick = tokio::time::interval(Duration::from_secs(1));
    loop {
        tokio::select! {
            dgram = conn.receive_datagram() => {
                let dgram = match dgram { Ok(d) => d, Err(e) => { eprintln!("disconnected: {who} ({e})"); return Ok(()); } };
                let d = dgram.payload();
                if d.first() == Some(&T_AUDIO) && id.is_none() {
                    id = Some(ACTIVE.fetch_add(1, Ordering::SeqCst) + 1);
                }
                if id.is_some_and(|id| ACTIVE.load(Ordering::SeqCst) != id) {
                    eprintln!("replaced by a newer sender: {who}");
                    conn.close(1u32.into(), b"replaced by another sender");
                    return Ok(());
                }
                match d.first() {
                    Some(&T_AUDIO) => if let Err(e) = session.on_audio(&d, &sink) { eprintln!("bad packet: {e}"); },
                    Some(&T_PING) => { let mut p = d.to_vec(); p[0] = T_PONG; let _ = conn.send_datagram(p); }
                    _ => {}
                }
            }
            _ = tick.tick() => {
                let st = &mut session.stats;
                let rtt = conn.rtt().as_secs_f64() * 1000.0;
                let json = serde_json::json!({
                    "packets": st.packets, "frames": st.frames, "recovered": st.recovered,
                    "concealed": st.concealed, "late": st.late, "resyncs": st.resyncs,
                    "jitterMs": (st.jitter_ms * 10.0).round() / 10.0, "quicRttMs": (rtt * 10.0).round() / 10.0,
                    "peak": (st.peak * 100.0).round() / 100.0,
                });
                if st.packets > 0 {
                    eprintln!("{json}");
                }
                st.peak = 0.0;
                let mut p = vec![T_STATS];
                p.extend_from_slice(json.to_string().as_bytes());
                let _ = conn.send_datagram(p);
            }
        }
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = parse_args()?;
    let ips = local_ips();
    let mut sans: Vec<String> = vec!["localhost".into(), "127.0.0.1".into(), "::1".into()];
    sans.extend(ips.iter().map(|ip| ip.to_string()));
    let identity = Identity::self_signed(&sans)?;
    let hash = B64.encode(identity.certificate_chain().as_slice()[0].hash().as_ref());
    let token = B64.encode(rand::random::<[u8; 16]>());

    let config = ServerConfig::builder()
        .with_bind_default(args.port)
        .with_identity(identity)
        .keep_alive_interval(Some(Duration::from_secs(3)))
        .build();
    let endpoint = Endpoint::server(config)?;

    let driver = if args.driver {
        let s = UdpSocket::bind("127.0.0.1:0")?;
        s.connect(DRIVER_ADDR)?;
        Some(s)
    } else {
        None
    };
    let wav = match &args.wav {
        Some(path) => Some(hound::WavWriter::create(
            path,
            hound::WavSpec { channels: 1, sample_rate: 48_000, bits_per_sample: 32, sample_format: hound::SampleFormat::Float },
        )?),
        None => None,
    };
    let sink = Arc::new(Mutex::new(Sink { driver, wav }));
    let token = Arc::new(token);

    let link = |ip: &IpAddr| format!("{}#a={}&t={}&h={}", args.page, host_port(ip, args.port), token, hash);
    println!("Telemic web receiver listening on UDP {} (WebTransport)", args.port);
    if args.driver {
        println!("Audio goes to the Telemic microphone ({DRIVER_ADDR}). Quit the Telemic app's receiver first.");
    }
    if let Some(first) = ips.first() {
        let url = link(first);
        let qr = qrcode::QrCode::new(url.as_bytes())?;
        println!("\n{}", qr.render::<qrcode::render::unicode::Dense1x2>().quiet_zone(true).build());
        println!("Scan, or open on the sending device:");
    }
    for ip in &ips {
        println!("  {}", link(ip));
    }
    println!("  {}  (this machine)", link(&"127.0.0.1".parse().unwrap()));
    println!("Links stop working when this program restarts (new certificate and token).\n");

    let accept = async {
        loop {
            let incoming = endpoint.accept().await;
            tokio::spawn({
                let token = token.clone();
                let sink = sink.clone();
                async move {
                    if let Err(e) = handle(incoming, token, sink).await {
                        eprintln!("session error: {e:#}");
                    }
                }
            });
        }
    };
    tokio::select! {
        _ = accept => {}
        _ = tokio::signal::ctrl_c() => {}
    }
    if let Some(w) = sink.lock().unwrap().wav.take() {
        w.finalize()?;
    }
    Ok(())
}
