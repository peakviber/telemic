//! Single-layer adaptive playout buffer with gentle clock-drift correction.
//!
//! Replaces the stacked app + driver buffers from 0.8: `telemic-core` owns the
//! jitter cushion and drift resampling, while the platform driver keeps only a
//! minimal safety prebuffer.

use std::collections::VecDeque;

pub const SAMPLE_RATE: usize = 48_000;
const SAMPLES_PER_MS: usize = SAMPLE_RATE / 1000; // 48

pub struct Playout {
    buf: VecDeque<f32>,
    prebuffering: bool,
    rate: f64,
    level: f64,
    position: f64,
    target_ms: f64,
    min_target_ms: f64,
    max_target_ms: f64,
    max_backlog_samples: usize,
    correction: f64,
}

impl Default for Playout {
    fn default() -> Self {
        Self::new()
    }
}

impl Playout {
    pub fn new() -> Self {
        Self {
            buf: VecDeque::with_capacity(SAMPLE_RATE / 2),
            prebuffering: true,
            rate: 1.0,
            level: 0.0,
            position: 0.0,
            target_ms: 25.0,
            min_target_ms: 20.0,
            max_target_ms: 120.0,
            max_backlog_samples: 200 * SAMPLES_PER_MS,
            correction: 0.001, // ±0.1%, inaudible
        }
    }

    pub fn reset(&mut self) {
        self.buf.clear();
        self.prebuffering = true;
        self.rate = 1.0;
        self.level = 0.0;
        self.position = 0.0;
    }

    /// Adapts target buffer depth from observed arrival jitter (ms).
    pub fn observe_jitter(&mut self, jitter_ms: f64) {
        let desired = (15.0 + jitter_ms * 3.0).clamp(self.min_target_ms, self.max_target_ms);
        // Expand quickly on jitter spikes, shrink slowly when the network calms down.
        let alpha = if desired > self.target_ms { 0.2 } else { 0.02 };
        self.target_ms += (desired - self.target_ms) * alpha;
    }

    pub fn buffered_ms(&self) -> f64 {
        self.buf.len() as f64 / SAMPLES_PER_MS as f64
    }

    pub fn target_ms(&self) -> f64 {
        self.target_ms
    }

    pub fn len(&self) -> usize {
        self.buf.len()
    }

    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    fn prebuffer_samples(&self) -> usize {
        (self.target_ms * SAMPLES_PER_MS as f64) as usize
    }

    pub fn append(&mut self, pcm: &[f32]) {
        self.buf.extend(pcm.iter().copied());
        if self.buf.len() > self.max_backlog_samples {
            let catch_up_to = (self.prebuffer_samples() + 10 * SAMPLES_PER_MS)
                .min(self.max_backlog_samples / 2);
            let drop = self.buf.len().saturating_sub(catch_up_to);
            self.buf.drain(..drop);
            self.position = 0.0;
            self.level = self.buf.len() as f64;
        }
    }

    /// Reads `out.len()` samples into `out` (scaled by `gain`). Returns false while prebuffering.
    pub fn read(&mut self, out: &mut [f32], gain: f32) -> bool {
        let prebuf = self.prebuffer_samples();
        if self.prebuffering {
            if self.buf.len() < prebuf {
                out.fill(0.0);
                return false;
            }
            self.prebuffering = false;
            self.level = self.buf.len() as f64;
        }

        self.level = self.level * 0.995 + self.buf.len() as f64 * 0.005;
        self.adjust_rate();

        if self.rate == 1.0 && self.position == 0.0 {
            let m = out.len().min(self.buf.len());
            for (dst, s) in out.iter_mut().take(m).zip(self.buf.drain(..m)) {
                *dst = s * gain;
            }
            if m < out.len() {
                out[m..].fill(0.0);
                self.prebuffering = true;
            }
            return true;
        }

        let mut produced = 0;
        while produced < out.len() {
            let idx = self.position as usize;
            if idx + 1 >= self.buf.len() {
                break;
            }
            let frac = (self.position - idx as f64) as f32;
            let s0 = self.buf[idx];
            let s1 = self.buf[idx + 1];
            out[produced] = (s0 + (s1 - s0) * frac) * gain;
            self.position += self.rate;
            produced += 1;
        }
        let consumed = (self.position as usize).min(self.buf.len());
        self.buf.drain(..consumed);
        self.position -= consumed as f64;
        if produced < out.len() {
            out[produced..].fill(0.0);
            self.prebuffering = true;
            self.position = 0.0;
        }
        true
    }

    fn adjust_rate(&mut self) {
        let center = self.target_ms * SAMPLES_PER_MS as f64;
        let low = (center * 0.6).max(10.0 * SAMPLES_PER_MS as f64);
        let high = center * 1.8;
        if self.rate == 1.0 {
            if self.level > high {
                self.rate = 1.0 + self.correction;
            } else if self.level < low {
                self.rate = 1.0 - self.correction;
            }
        } else if (self.rate > 1.0 && self.level <= center)
            || (self.rate < 1.0 && self.level >= center)
        {
            self.rate = 1.0;
            let snap = self.position.round() as usize;
            if snap >= 1 && self.buf.len() >= snap {
                self.buf.drain(..snap);
            }
            self.position = 0.0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prebuffers_then_plays_exact_samples() {
        let mut p = Playout::new();
        let mut out = vec![0.0f32; 480]; // 10 ms
        p.append(&vec![0.5; 480]);
        assert!(!p.read(&mut out, 1.0)); // 10 ms < 25 ms prebuffer
        p.append(&vec![0.5; 960]); // now 30 ms
        assert!(p.read(&mut out, 1.0));
        assert!((out[0] - 0.5).abs() < 1e-6);
    }

    #[test]
    fn hard_catch_up_caps_backlog() {
        let mut p = Playout::new();
        p.append(&vec![0.1; 300 * SAMPLES_PER_MS]);
        assert!(p.buffered_ms() <= 100.0);
    }

    #[test]
    fn adapts_target_up_on_jitter() {
        let mut p = Playout::new();
        let start = p.target_ms();
        for _ in 0..10 {
            p.observe_jitter(20.0);
        }
        assert!(p.target_ms() > start + 20.0);
    }
}
