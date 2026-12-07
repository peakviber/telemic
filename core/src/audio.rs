//! Opus 48 kHz mono encoder/decoder and macOS Core Audio loopback sink.

use crate::protocol::DRIVER_LOOPBACK_PORT;
use anyhow::Result;
use std::net::UdpSocket;

pub const SAMPLE_RATE: u32 = 48_000;
pub const BITRATE_BPS: i32 = 32_000;
pub const MAX_FRAME_SAMPLES: usize = 5760; // 120 ms at 48 kHz

pub struct OpusEncoder {
    inner: opus::Encoder,
    out: Vec<u8>,
}

impl OpusEncoder {
    pub fn new() -> Result<Self> {
        let mut inner = opus::Encoder::new(SAMPLE_RATE, opus::Channels::Mono, opus::Application::Voip)?;
        inner.set_bitrate(opus::Bitrate::Bits(BITRATE_BPS))?;
        inner.set_inband_fec(false)?;
        Ok(Self { inner, out: vec![0u8; 4000] })
    }

    pub fn encode(&mut self, pcm: &[f32]) -> Result<Vec<u8>> {
        let n = self.inner.encode_float(pcm, &mut self.out)?;
        Ok(self.out[..n].to_vec())
    }
}

pub struct OpusDecoder {
    inner: opus::Decoder,
    pcm: Vec<f32>,
}

impl OpusDecoder {
    pub fn new() -> Result<Self> {
        Ok(Self {
            inner: opus::Decoder::new(SAMPLE_RATE, opus::Channels::Mono)?,
            pcm: vec![0.0; MAX_FRAME_SAMPLES],
        })
    }

    pub fn decode(&mut self, packet: &[u8]) -> Result<&[f32]> {
        let n = self.inner.decode_float(packet, &mut self.pcm, false)?;
        Ok(&self.pcm[..n])
    }

    pub fn conceal(&mut self, samples: usize) -> Result<&[f32]> {
        let len = samples.min(MAX_FRAME_SAMPLES);
        let n = self.inner.decode_float(&[], &mut self.pcm[..len], false)?;
        Ok(&self.pcm[..n])
    }
}

pub fn peak(pcm: &[f32]) -> f32 {
    pcm.iter().fold(0.0f32, |m, &s| m.max(s.abs()))
}

/// Sends 48 kHz mono float32 PCM to the macOS Telemic Core Audio driver
/// (`127.0.0.1:47811`, `"RMIC" | type(1) | pad(3) | samples`).
pub struct LoopbackDriverSink {
    sock: UdpSocket,
    buf: Vec<u8>,
}

impl LoopbackDriverSink {
    pub fn connect() -> Result<Self> {
        let sock = UdpSocket::bind("127.0.0.1:0")?;
        sock.connect(("127.0.0.1", DRIVER_LOOPBACK_PORT))?;
        Ok(Self { sock, buf: Vec::with_capacity(8 + 1024 * 4) })
    }

    pub fn write_pcm(&mut self, pcm: &[f32]) {
        for chunk in pcm.chunks(1024) {
            self.buf.clear();
            self.buf.extend_from_slice(b"RMIC\x01\0\0\0");
            for s in chunk {
                self.buf.extend_from_slice(&s.to_ne_bytes());
            }
            let _ = self.sock.send(&self.buf);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opus_roundtrip_10ms_and_20ms() {
        let mut enc = OpusEncoder::new().unwrap();
        let mut dec = OpusDecoder::new().unwrap();
        for n in [480usize, 960usize] {
            let pcm: Vec<f32> = (0..n)
                .map(|i| (2.0 * std::f32::consts::PI * 440.0 * i as f32 / 48_000.0).sin() * 0.5)
                .collect();
            let pkt = enc.encode(&pcm).unwrap();
            assert!(!pkt.is_empty());
            let decoded = dec.decode(&pkt).unwrap();
            assert_eq!(decoded.len(), n);
        }
    }
}
