//! Telemic Protocol v2 wire format, control messages, and pairing URLs.
//!
//! See `docs/protocol-v2.md` and `docs/vectors/protocol-v2.json`.

use anyhow::{bail, Context, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u8 = 2;
pub const DEFAULT_PORT: u16 = 47810;
pub const DRIVER_LOOPBACK_PORT: u16 = 47811;
pub const RECEIVER_PORTS: [u16; 9] = [47810, 47812, 47813, 47814, 47815, 47816, 47817, 47818, 47819];

pub const KIND_AUDIO: u8 = 1;
pub const KIND_PING: u8 = 2;
pub const KIND_PONG: u8 = 3;

pub const AUDIO_HEADER_LEN: usize = 12;
pub const PING_LEN: usize = 14;
pub const MAX_REDUNDANCY_FRAMES: usize = 4;
pub const MAX_CONTROL_LINE_BYTES: usize = 4096;

/// Reads a single newline-delimited UTF-8 line capped at `max_bytes` (including `\n`).
/// Returns `Ok(None)` on EOF or if the line exceeds `max_bytes` without a newline.
pub async fn read_bounded_line<R: tokio::io::AsyncBufRead + Unpin>(
    reader: &mut R,
    max_bytes: usize,
) -> std::io::Result<Option<String>> {
    use tokio::io::AsyncBufReadExt;
    let mut buf = Vec::with_capacity(256);
    loop {
        let available = reader.fill_buf().await?;
        if available.is_empty() {
            if buf.is_empty() {
                return Ok(None);
            }
            return Ok(String::from_utf8(buf).ok());
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            let take = pos + 1;
            if buf.len() + take > max_bytes {
                reader.consume(take);
                return Ok(None);
            }
            buf.extend_from_slice(&available[..take]);
            reader.consume(take);
            return Ok(String::from_utf8(buf).ok());
        }
        let n = available.len();
        if buf.len() + n > max_bytes {
            return Ok(None);
        }
        buf.extend_from_slice(available);
        reader.consume(n);
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioDatagram {
    pub frame_ms: u8,
    pub seq: u32,
    pub timestamp_ms: u32,
    /// `frames[0]` is `seq`, `frames[1]` is `seq - 1`, etc.
    pub frames: Vec<Vec<u8>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PingDatagram {
    pub ping_id: u32,
    pub sent_us: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Datagram {
    Audio(AudioDatagram),
    Ping(PingDatagram),
    Pong(PingDatagram),
}

impl AudioDatagram {
    pub fn encode(&self) -> Result<Vec<u8>> {
        if self.frame_ms != 10 && self.frame_ms != 20 {
            bail!("unsupported frame_ms: {}", self.frame_ms);
        }
        if self.frames.is_empty() || self.frames.len() > MAX_REDUNDANCY_FRAMES {
            bail!("invalid frame count: {}", self.frames.len());
        }
        let payload_bytes: usize = self.frames.iter().map(|f| 2 + f.len()).sum();
        let mut out = Vec::with_capacity(AUDIO_HEADER_LEN + payload_bytes);
        out.push(PROTOCOL_VERSION);
        out.push(KIND_AUDIO);
        out.push(self.frame_ms);
        out.push(self.frames.len() as u8);
        out.extend_from_slice(&self.seq.to_be_bytes());
        out.extend_from_slice(&self.timestamp_ms.to_be_bytes());
        for f in &self.frames {
            if f.is_empty() || f.len() > u16::MAX as usize {
                bail!("invalid opus frame length: {}", f.len());
            }
            out.extend_from_slice(&(f.len() as u16).to_be_bytes());
            out.extend_from_slice(f);
        }
        Ok(out)
    }

    pub fn decode(buf: &[u8]) -> Result<Self> {
        if buf.len() < AUDIO_HEADER_LEN {
            bail!("truncated audio datagram");
        }
        if buf[0] != PROTOCOL_VERSION || buf[1] != KIND_AUDIO {
            bail!("not a v2 audio datagram");
        }
        let frame_ms = buf[2];
        if frame_ms != 10 && frame_ms != 20 {
            bail!("unsupported frame_ms: {frame_ms}");
        }
        let count = buf[3] as usize;
        if count == 0 || count > MAX_REDUNDANCY_FRAMES {
            bail!("invalid frame count: {count}");
        }
        let seq = u32::from_be_bytes([buf[4], buf[5], buf[6], buf[7]]);
        let timestamp_ms = u32::from_be_bytes([buf[8], buf[9], buf[10], buf[11]]);
        let mut frames = Vec::with_capacity(count);
        let mut off = AUDIO_HEADER_LEN;
        for _ in 0..count {
            if off + 2 > buf.len() {
                bail!("truncated frame length");
            }
            let len = u16::from_be_bytes([buf[off], buf[off + 1]]) as usize;
            off += 2;
            if len == 0 || off + len > buf.len() {
                bail!("invalid or truncated frame payload");
            }
            frames.push(buf[off..off + len].to_vec());
            off += len;
        }
        if off != buf.len() {
            bail!("trailing bytes in audio datagram");
        }
        Ok(Self { frame_ms, seq, timestamp_ms, frames })
    }
}

impl PingDatagram {
    pub fn encode(&self, kind: u8) -> [u8; PING_LEN] {
        let mut out = [0u8; PING_LEN];
        out[0] = PROTOCOL_VERSION;
        out[1] = kind;
        out[2..6].copy_from_slice(&self.ping_id.to_be_bytes());
        out[6..14].copy_from_slice(&self.sent_us.to_be_bytes());
        out
    }

    pub fn decode(buf: &[u8]) -> Result<(u8, Self)> {
        if buf.len() != PING_LEN {
            bail!("invalid ping/pong length: {}", buf.len());
        }
        if buf[0] != PROTOCOL_VERSION || (buf[1] != KIND_PING && buf[1] != KIND_PONG) {
            bail!("not a v2 ping/pong datagram");
        }
        let ping_id = u32::from_be_bytes([buf[2], buf[3], buf[4], buf[5]]);
        let sent_us = u64::from_be_bytes([
            buf[6], buf[7], buf[8], buf[9], buf[10], buf[11], buf[12], buf[13],
        ]);
        Ok((buf[1], Self { ping_id, sent_us }))
    }
}

pub fn decode_datagram(buf: &[u8]) -> Result<Datagram> {
    if buf.len() < 2 {
        bail!("datagram too short");
    }
    if buf[0] != PROTOCOL_VERSION {
        bail!("unsupported protocol version: {}", buf[0]);
    }
    match buf[1] {
        KIND_AUDIO => Ok(Datagram::Audio(AudioDatagram::decode(buf)?)),
        KIND_PING => Ok(Datagram::Ping(PingDatagram::decode(buf)?.1)),
        KIND_PONG => Ok(Datagram::Pong(PingDatagram::decode(buf)?.1)),
        other => bail!("unknown datagram kind: {other}"),
    }
}

/// Control stream messages from client to receiver (newline-delimited JSON).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMsg {
    Hello {
        device_id: String,
        name: String,
        client: String,
        version: String,
    },
    Bye {
        #[serde(default)]
        reason: String,
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LinkState {
    Pending,
    Active,
    Standby,
    Denied,
}

/// Control stream messages from receiver to client (newline-delimited JSON).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMsg {
    Status {
        state: LinkState,
        receiver_name: String,
        receiver_version: String,
        #[serde(default)]
        cert_hashes: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cert_hashes_valid_until: Option<i64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        device_token: Option<String>,
    },
    Stats(ReceiverStats),
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ReceiverStats {
    pub packets: u64,
    pub frames: u64,
    pub recovered: u64,
    pub concealed: u64,
    pub late: u64,
    pub resyncs: u64,
    pub jitter_ms: f64,
    pub buffer_ms: f64,
    pub quic_rtt_ms: f64,
    pub peak: f32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairingTarget {
    pub addr: String,
    pub token: String,
    pub cert_hash: Option<[u8; 32]>,
    pub name: Option<String>,
}

impl PairingTarget {
    pub fn to_url(&self, base: &str) -> String {
        let base = base.split('#').next().unwrap_or(base);
        let mut s = format!("{}#a={}&t={}", base, self.addr, self.token);
        if let Some(h) = &self.cert_hash {
            s.push_str("&h=");
            s.push_str(&B64.encode(h));
        }
        if let Some(n) = &self.name {
            s.push_str("&n=");
            s.push_str(&pct_encode(n));
        }
        s
    }

    pub fn parse(input: &str) -> Result<Self> {
        let frag = match input.split_once('#') {
            Some((_, f)) => f,
            None => input,
        };
        let mut addr = None;
        let mut token = None;
        let mut cert_hash = None;
        let mut name = None;
        for part in frag.split('&') {
            if part.is_empty() {
                continue;
            }
            let Some((k, v)) = part.split_once('=') else { continue };
            match k {
                "a" => addr = Some(pct_decode(v)?),
                "t" => token = Some(pct_decode(v)?),
                "h" => {
                    let raw = B64.decode(v).context("invalid base64url cert hash")?;
                    let arr: [u8; 32] = raw
                        .try_into()
                        .map_err(|_| anyhow::anyhow!("cert hash must be 32 bytes"))?;
                    cert_hash = Some(arr);
                }
                "n" => name = Some(pct_decode(v)?),
                _ => {}
            }
        }
        let addr = addr.filter(|s| !s.is_empty()).context("missing 'a' (addr)")?;
        let token = token.filter(|s| !s.is_empty()).context("missing 't' (token)")?;
        Ok(Self { addr, token, cert_hash, name })
    }
}

fn pct_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn pct_decode(s: &str) -> Result<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                bail!("truncated percent escape");
            }
            let hi = hex_val(bytes[i + 1])?;
            let lo = hex_val(bytes[i + 2])?;
            out.push((hi << 4) | lo);
            i += 3;
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    Ok(String::from_utf8(out)?)
}

fn hex_val(b: u8) -> Result<u8> {
    match b {
        b'0'..=b'9' => Ok(b - b'0'),
        b'a'..=b'f' => Ok(b - b'a' + 10),
        b'A'..=b'F' => Ok(b - b'A' + 10),
        _ => bail!("invalid hex byte: {b}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn decode_hex(s: &str) -> Vec<u8> {
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn verify_protocol_v2_vectors() {
        let raw = include_str!("../../docs/vectors/protocol-v2.json");
        let v: Value = serde_json::from_str(raw).unwrap();

        for case in v["audio_datagrams"].as_array().unwrap() {
            let expected = decode_hex(case["datagram_hex"].as_str().unwrap());
            let frames: Vec<Vec<u8>> = case["frames_hex"]
                .as_array()
                .unwrap()
                .iter()
                .map(|x| decode_hex(x.as_str().unwrap()))
                .collect();
            let msg = AudioDatagram {
                frame_ms: case["frame_ms"].as_u64().unwrap() as u8,
                seq: case["seq"].as_u64().unwrap() as u32,
                timestamp_ms: case["timestamp_ms"].as_u64().unwrap() as u32,
                frames,
            };
            assert_eq!(msg.encode().unwrap(), expected, "encode {}", case["name"]);
            assert_eq!(
                decode_datagram(&expected).unwrap(),
                Datagram::Audio(msg),
                "decode {}",
                case["name"]
            );
        }

        for case in v["invalid_datagrams"].as_array().unwrap() {
            let bytes = decode_hex(case["datagram_hex"].as_str().unwrap());
            assert!(decode_datagram(&bytes).is_err(), "expected err for {}", case["name"]);
        }

        for case in v["ping_pong"].as_array().unwrap() {
            let p = PingDatagram {
                ping_id: case["ping_id"].as_u64().unwrap() as u32,
                sent_us: case["sent_us"].as_u64().unwrap(),
            };
            let ping_hex = decode_hex(case["ping_hex"].as_str().unwrap());
            let pong_hex = decode_hex(case["pong_hex"].as_str().unwrap());
            assert_eq!(p.encode(KIND_PING).to_vec(), ping_hex);
            assert_eq!(p.encode(KIND_PONG).to_vec(), pong_hex);
            assert_eq!(decode_datagram(&ping_hex).unwrap(), Datagram::Ping(p));
            assert_eq!(decode_datagram(&pong_hex).unwrap(), Datagram::Pong(p));
        }

        for case in v["pairing_urls"].as_array().unwrap() {
            let parsed = PairingTarget::parse(case["url"].as_str().unwrap()).unwrap();
            assert_eq!(parsed.addr, case["addr"].as_str().unwrap());
            assert_eq!(parsed.token, case["token"].as_str().unwrap());
            match case["cert_hash_b64url"].as_str() {
                Some(h) => assert_eq!(B64.encode(parsed.cert_hash.unwrap()), h),
                None => assert!(parsed.cert_hash.is_none()),
            }
            assert_eq!(parsed.name.as_deref(), case["name"].as_str());
        }
    }
}
