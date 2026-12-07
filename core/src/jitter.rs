//! Sequence-number reorder buffer with redundant-frame recovery and PLC signaling.

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JitterOutput {
    Frame { data: Vec<u8>, recovered: bool },
    Conceal,
}

pub struct JitterBuffer {
    pub loss_wait: u32,
    pub resync_gap: u32,
    play_seq: Option<u32>,
    highest_seq: u32,
    frames: BTreeMap<u32, (Vec<u8>, bool)>,
    late: u64,
    resyncs: u64,
}

impl Default for JitterBuffer {
    fn default() -> Self {
        Self::new()
    }
}

impl JitterBuffer {
    pub fn new() -> Self {
        Self {
            loss_wait: 3,
            resync_gap: 50,
            play_seq: None,
            highest_seq: 0,
            frames: BTreeMap::new(),
            late: 0,
            resyncs: 0,
        }
    }

    pub fn reset(&mut self) {
        self.play_seq = None;
        self.highest_seq = 0;
        self.frames.clear();
    }

    pub fn late_count(&self) -> u64 {
        self.late
    }

    pub fn resync_count(&self) -> u64 {
        self.resyncs
    }

    /// `new_frames[0]` is `seq`, `new_frames[1]` is `seq.wrapping_sub(1)`, etc.
    pub fn insert(&mut self, seq: u32, new_frames: &[Vec<u8>]) {
        if new_frames.is_empty() {
            return;
        }
        if let Some(ps) = self.play_seq {
            let diff = seq.wrapping_sub(ps) as i32;
            if diff > self.resync_gap as i32 {
                self.resyncs += 1;
                self.reset();
            } else if diff < 0 {
                self.late += 1;
                return;
            }
        }
        if self.play_seq.is_none() {
            self.play_seq = Some(seq);
            self.highest_seq = seq;
        } else if (seq.wrapping_sub(self.highest_seq) as i32) > 0 {
            self.highest_seq = seq;
        }
        let ps = self.play_seq.unwrap();
        for (i, f) in new_frames.iter().enumerate() {
            if f.is_empty() {
                continue;
            }
            let s = seq.wrapping_sub(i as u32);
            if (s.wrapping_sub(ps) as i32) < 0 {
                continue;
            }
            if i == 0 {
                self.frames.insert(s, (f.clone(), false));
            } else {
                self.frames.entry(s).or_insert_with(|| (f.clone(), true));
            }
        }
    }

    pub fn pop(&mut self) -> Option<JitterOutput> {
        let ps = self.play_seq?;
        if let Some((data, recovered)) = self.frames.remove(&ps) {
            self.play_seq = Some(ps.wrapping_add(1));
            return Some(JitterOutput::Frame { data, recovered });
        }
        let ahead = self.highest_seq.wrapping_sub(ps) as i32;
        if ahead >= self.loss_wait as i32 {
            self.play_seq = Some(ps.wrapping_add(1));
            return Some(JitterOutput::Conceal);
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovers_lost_packet_from_redundancy() {
        let mut jb = JitterBuffer::new();
        jb.insert(10, &[vec![10]]);
        assert_eq!(jb.pop(), Some(JitterOutput::Frame { data: vec![10], recovered: false }));

        // Packet 11 lost; packet 12 arrives carrying [12, 11, 10].
        jb.insert(12, &[vec![12], vec![11], vec![10]]);
        assert_eq!(jb.pop(), Some(JitterOutput::Frame { data: vec![11], recovered: true }));
        assert_eq!(jb.pop(), Some(JitterOutput::Frame { data: vec![12], recovered: false }));
        assert_eq!(jb.pop(), None);
    }

    #[test]
    fn conceals_after_loss_wait() {
        let mut jb = JitterBuffer::new();
        jb.insert(1, &[vec![1]]);
        assert!(matches!(jb.pop(), Some(JitterOutput::Frame { .. })));

        // Packets 2..=4 lost; packet 5 arrives with only [5].
        jb.insert(5, &[vec![5]]);
        assert_eq!(jb.pop(), Some(JitterOutput::Conceal)); // seq 2 (ahead = 3)
        assert_eq!(jb.pop(), None); // seq 3 (ahead = 2 < loss_wait)
    }

    #[test]
    fn handles_u32_wraparound() {
        let mut jb = JitterBuffer::new();
        jb.insert(u32::MAX, &[vec![1]]);
        assert_eq!(jb.pop(), Some(JitterOutput::Frame { data: vec![1], recovered: false }));
        jb.insert(0, &[vec![2], vec![1]]);
        assert_eq!(jb.pop(), Some(JitterOutput::Frame { data: vec![2], recovered: false }));
        jb.insert(2, &[vec![4], vec![3], vec![2]]);
        assert_eq!(jb.pop(), Some(JitterOutput::Frame { data: vec![3], recovered: true }));
        assert_eq!(jb.pop(), Some(JitterOutput::Frame { data: vec![4], recovered: false }));
    }
}
