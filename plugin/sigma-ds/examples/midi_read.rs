#![allow(dead_code)]
pub struct Ev {
    pub tick: u64,
    pub track: usize,
    pub bytes: Vec<u8>,
}

pub fn vlq(d: &[u8], i: &mut usize) -> u64 {
    let mut v = 0u64;
    loop {
        let c = d[*i];
        *i += 1;
        v = (v << 7) | (c & 127) as u64;
        if c & 128 == 0 {
            return v;
        }
    }
}

/// (events by tick, tempo map (tick, us per quarter), ppq)
pub fn read_midi(path: &str) -> (Vec<Ev>, Vec<(u64, u32)>, u64) {
    let b = std::fs::read(path).expect("midi");
    let ntr = u16::from_be_bytes([b[10], b[11]]) as usize;
    let ppq = u16::from_be_bytes([b[12], b[13]]) as u64;
    let mut pos = 14;
    let mut evs = Vec::new();
    let mut tempos = Vec::new();
    for tr in 0..ntr {
        let len = u32::from_be_bytes([b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]]) as usize;
        let d = &b[pos + 8..pos + 8 + len];
        pos += 8 + len;
        let (mut i, mut t, mut run) = (0usize, 0u64, 0u8);
        while i < d.len() {
            t += vlq(d, &mut i);
            let st = d[i];
            if st == 0xFF {
                let ty = d[i + 1];
                i += 2;
                let l = vlq(d, &mut i) as usize;
                if ty == 0x51 {
                    tempos.push((t, ((d[i] as u32) << 16) | ((d[i + 1] as u32) << 8) | d[i + 2] as u32));
                }
                i += l;
            } else if st == 0xF0 || st == 0xF7 {
                i += 1;
                let l = vlq(d, &mut i) as usize;
                i += l;
            } else {
                if st & 0x80 != 0 {
                    run = st;
                    i += 1;
                }
                let k = if matches!(run & 0xF0, 0xC0 | 0xD0) { 1 } else { 2 };
                let mut bytes = vec![run];
                bytes.extend_from_slice(&d[i..i + k]);
                i += k;
                evs.push(Ev { tick: t, track: tr, bytes });
            }
        }
    }
    evs.sort_by_key(|e| e.tick);
    tempos.sort();
    (evs, tempos, ppq)
}

pub fn seconds_at(tick: u64, tempos: &[(u64, u32)], ppq: u64) -> f64 {
    let (mut s, mut pt, mut us) = (0.0, 0u64, 500000u32);
    for &(t, u) in tempos {
        if t > tick {
            break;
        }
        s += (t - pt) as f64 / ppq as f64 * us as f64 / 1e6;
        pt = t;
        us = u;
    }
    s + (tick - pt) as f64 / ppq as f64 * us as f64 / 1e6
}

