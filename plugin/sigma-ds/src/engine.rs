//! The DS sound driver's channels, as Creature Maker's player (cm/song/dsplay.lua) runs them: samples played with no
//! smoothing, the PSG's squares and noise, the envelope moved once a driver frame (~192 a second), the volume as the
//! driver adds up decibels, its pan. One engine plays one DAW track, or a whole song: each song track is a "part" with
//! its own volume, pan and bend, and all parts share the DS's 16 channels as the game does.

use crate::data::{Data, Region};
use std::sync::Arc;

const CLOCK: f64 = 33513982.0 / 2.0;
pub const HZ: f64 = 33513982.0 / (2728.0 * 64.0);
const FLOOR: i32 = -723 * 128;
const PSG_TIMER: f64 = 8006.0;
const STEEP: [i32; 19] = [0, 1, 5, 14, 26, 38, 51, 63, 73, 84, 92, 100, 109, 116, 123, 127, 132, 137, 143];
pub const VOICES: usize = 16;

fn attack_factor(v: u8) -> i32 {
    let v = v.min(127) as i32;
    if v >= 109 { STEEP[(127 - v) as usize] } else { 255 - v }
}

fn fall_rate(v: u8) -> i32 {
    let v = v.min(127) as i32;
    match v {
        127 => 0xFFFF,
        126 => 0x3C00,
        v if v < 50 => v * 2 + 1,
        v => 0x1E00 / (126 - v),
    }
}

fn square_db(v: u8) -> i32 {
    if v == 0 { return -723; }
    ((400.0 * ((v.min(127) as f64) / 127.0).log10()).round() as i32).max(-723)
}

fn linear_db(v: u8) -> i32 {
    if v == 0 { return -723; }
    ((200.0 * ((v.min(127) as f64) / 127.0).log10()).round() as i32).max(-723)
}

fn sustain_level(v: u8) -> i32 {
    if v >= 127 { 0 } else if v == 0 { FLOOR } else { square_db(v) * 128 }
}

fn sine(i: i32) -> i32 {
    (127.0 * (2.0 * std::f64::consts::PI * (i as f64) / 128.0).sin()).round() as i32
}

#[derive(Clone, Copy, PartialEq)]
enum Env {
    Attack,
    Decay,
    Sustain,
    Release,
}

#[derive(Clone, Copy)]
struct Voice {
    on: bool,
    key: u8,
    base: u8,
    vel: u8,
    kind: u8,
    sample: usize,
    timer: f64,
    duty: u8,
    pos: f64,
    step: f64,
    lfsr: u32,
    noise: f32,
    acc: f64,
    attack_f: i32,
    decay_r: i32,
    sustain_l: i32,
    release_r: i32,
    ampl: i32,
    env: Env,
    inst_pan: i32,
    l: f32,
    r: f32,
    lfo: i32,
    lfo_wait: i32,
    age: u64,
    part: u8,
    /// when the game's own note ends (song tick), to match a merged track's note-off to the right note; -1 = unknown
    until: i64,
}

/// One track's controls (MIDI CCs carry the DS values 0..127 one to one, as sseq_to_midi.py writes them).
#[derive(Clone, Copy)]
pub struct Part {
    pub volume: u8,
    pub expression: u8,
    pub pan: u8,
    pub bend: i32,
    pub bend_range: i32,
    pub mod_depth: i32,
    rpn: (u8, u8),
}

impl Default for Part {
    fn default() -> Self {
        Part { volume: 127, expression: 127, pan: 64, bend: 0, bend_range: 2, mod_depth: 0, rpn: (127, 127) }
    }
}

pub const PARTS: usize = 16;

impl Default for Voice {
    fn default() -> Self {
        Voice {
            on: false, key: 0, base: 60, vel: 0, kind: 0, sample: 0, timer: 1.0, duty: 0, pos: 0.0, step: 0.0,
            lfsr: 0x7FFF, noise: 1.0, acc: 0.0, attack_f: 0, decay_r: 0, sustain_l: 0, release_r: 0, ampl: FLOOR,
            env: Env::Attack, inst_pan: 64, l: 0.0, r: 0.0, lfo: 0, lfo_wait: 0, age: 0, part: 0, until: -1,
        }
    }
}

pub struct Engine {
    data: Arc<Data>,
    voices: [Voice; VOICES],
    rate: f64,
    until_frame: f64,
    counter: u64,
    pub parts: [Part; PARTS],
    /// the song's own volume (its SDAT record), 127 when no song is known
    pub seq_volume: u8,
}

impl Engine {
    pub fn new(data: Arc<Data>, rate: f64) -> Self {
        Engine {
            data,
            voices: [Voice::default(); VOICES],
            rate,
            until_frame: 0.0,
            counter: 0,
            parts: [Part::default(); PARTS],
            seq_volume: 127,
        }
    }

    pub fn set_rate(&mut self, rate: f64) {
        self.rate = rate;
    }

    pub fn reset(&mut self) {
        for v in self.voices.iter_mut() {
            v.on = false;
        }
        self.parts = [Part::default(); PARTS];
    }

    pub fn active(&self) -> usize {
        self.voices.iter().filter(|v| v.on).count()
    }

    fn region(&self, bank: u16, prog: u16, key: u8) -> Option<Region> {
        let p = self.data.program(bank, prog)?;
        p.regions.iter().find(|r| r.lo <= key && key <= r.hi).copied()
    }

    pub fn note_on(&mut self, part: usize, key: u8, vel: u8, bank: u16, prog: u16) {
        self.note_on_until(part, key, vel, bank, prog, -1);
    }

    /// A note whose game note ends at song tick `until` (-1 = unknown).
    pub fn note_on_until(&mut self, part: usize, key: u8, vel: u8, bank: u16, prog: u16, until: i64) {
        let part = part.min(PARTS - 1);
        let Some(reg) = self.region(bank, prog, key) else { return };
        if reg.kind == 0 && (reg.refr as usize) >= self.data.samples.len() {
            return;
        }
        // a free channel, else the quietest releasing one, else the oldest
        let idx = match self.voices.iter().position(|v| !v.on) {
            Some(i) => i,
            None => {
                let mut best = 0;
                let mut best_key = (2u8, u64::MAX);
                for (i, v) in self.voices.iter().enumerate() {
                    let k = (if v.env == Env::Release { 0 } else { 1 }, v.age);
                    if k < best_key {
                        best_key = k;
                        best = i;
                    }
                }
                best
            }
        };
        self.counter += 1;
        let v = &mut self.voices[idx];
        *v = Voice::default();
        v.on = true;
        v.key = key;
        v.base = reg.base;
        v.vel = vel;
        v.kind = reg.kind;
        v.age = self.counter;
        v.part = part as u8;
        v.until = until;
        v.inst_pan = reg.pan as i32;
        v.attack_f = attack_factor(reg.attack);
        v.decay_r = fall_rate(reg.decay);
        v.sustain_l = sustain_level(reg.sustain);
        v.release_r = fall_rate(reg.release);
        v.ampl = FLOOR;
        v.env = Env::Attack;
        match reg.kind {
            0 => {
                v.sample = reg.refr as usize;
                v.timer = self.data.samples[v.sample].timer.max(1) as f64;
            }
            _ => {
                v.timer = PSG_TIMER;
                v.duty = (reg.refr % 8) as u8;
            }
        }
        // the driver moves a new channel on in the frame the note starts
        update(v, &self.parts[part], self.seq_volume, self.rate);
    }

    /// Releases the oldest held note of this key on this part (two tracks may hold the same key in one part's
    /// merged MIDI; each note-off ends one of them).
    pub fn note_off(&mut self, part: usize, key: u8) {
        let part = part.min(PARTS - 1) as u8;
        let mut pick: Option<usize> = None;
        for (i, v) in self.voices.iter().enumerate() {
            if v.on && v.key == key && v.part == part && v.env != Env::Release
                && pick.is_none_or(|p| v.age < self.voices[p].age)
            {
                pick = Some(i);
            }
        }
        if let Some(i) = pick {
            self.voices[i].env = Env::Release;
        }
    }

    /// Releases the oldest held note of this key on any part (the note-off of a merged MIDI track, whose note-on
    /// went to the part of the song track it belongs to).
    /// `now` = the song tick of the note-off: of two held notes of this key, the one whose game note ends then.
    pub fn note_off_any(&mut self, key: u8, now: i64) {
        let mut pick: Option<usize> = None;
        let rank = |v: &Voice| (if v.until >= 0 { (v.until - now).abs() } else { i64::MAX / 2 }, v.age);
        for (i, v) in self.voices.iter().enumerate() {
            if v.on && v.key == key && v.env != Env::Release && pick.is_none_or(|p| rank(v) < rank(&self.voices[p])) {
                pick = Some(i);
            }
        }
        if let Some(i) = pick {
            self.voices[i].env = Env::Release;
        }
    }

    pub fn all_off(&mut self) {
        for v in self.voices.iter_mut() {
            if v.on {
                v.env = Env::Release;
            }
        }
    }

    pub fn cc(&mut self, part: usize, cc: u8, value: u8) {
        let p = &mut self.parts[part.min(PARTS - 1)];
        match cc {
            1 => p.mod_depth = value as i32,
            7 => p.volume = value,
            10 => p.pan = value,
            11 => p.expression = value,
            101 => p.rpn.0 = value,
            100 => p.rpn.1 = value,
            6 if p.rpn == (0, 0) => p.bend_range = value as i32,
            121 => *p = Part::default(),
            123 => self.all_off(),
            120 => {
                // all sound off: silent at once
                for v in self.voices.iter_mut() {
                    v.on = false;
                }
            }
            _ => {}
        }
    }

    /// MIDI pitch bend 0..1 (0.5 = none) -> the driver's -128..127 (sseq_to_midi.py writes 8192 + bend * 64)
    pub fn pitch_bend(&mut self, part: usize, value: f32) {
        let pb = (value as f64 * 16383.0).round() - 8192.0;
        self.parts[part.min(PARTS - 1)].bend = ((pb / 64.0).round() as i32).clamp(-128, 127);
    }

    /// Adds this track's sound into `left`/`right`.
    pub fn render(&mut self, left: &mut [f32], right: &mut [f32]) {
        let frame_len = self.rate / HZ;
        let n = left.len().min(right.len());
        let mut i = 0;
        while i < n {
            if self.until_frame <= 0.0 {
                let seqv = self.seq_volume;
                for v in self.voices.iter_mut() {
                    if v.on {
                        envelope(v);
                        if v.on {
                            update(v, &self.parts[v.part as usize], seqv, self.rate);
                        }
                    }
                }
                self.until_frame += frame_len;
            }
            let span = (self.until_frame.ceil() as usize).max(1).min(n - i);
            for v in self.voices.iter_mut() {
                if !v.on || (v.l == 0.0 && v.r == 0.0) {
                    if v.on {
                        advance(v, &self.data, span);
                    }
                    continue;
                }
                for k in 0..span {
                    let s = sample(v, &self.data);
                    left[i + k] += s * v.l;
                    right[i + k] += s * v.r;
                    if !v.on {
                        break;
                    }
                }
            }
            self.until_frame -= span as f64;
            i += span;
        }
    }
}

fn envelope(v: &mut Voice) {
    match v.env {
        Env::Attack => {
            v.ampl = ((v.ampl as i64 * v.attack_f as i64) / 256) as i32;
            if v.ampl == 0 {
                v.env = Env::Decay;
            }
        }
        Env::Decay => {
            v.ampl -= v.decay_r;
            if v.ampl <= v.sustain_l {
                v.ampl = v.sustain_l;
                v.env = Env::Sustain;
            }
        }
        Env::Sustain => {}
        Env::Release => {
            v.ampl -= v.release_r;
            if v.ampl <= FLOOR {
                v.on = false;
            }
        }
    }
}

fn update(v: &mut Voice, p: &Part, seqv: u8, rate: f64) {
    let (volume, expression, pan, bend, range, depth) = (p.volume, p.expression, p.pan, p.bend, p.bend_range, p.mod_depth);
    let mut m = 0;
    if depth > 0 {
        // the driver's defaults for the rest of the modulation: speed 16, range 1, no delay, on the pitch
        if v.lfo_wait < 0 {
            v.lfo_wait += 1;
        } else {
            v.lfo = (v.lfo + 16 * 64) % 32768;
            m = sine(v.lfo / 256) * depth;
        }
    }
    let pitch = (v.key as i32 - v.base as i32) * 64 + (bend * range) / 2 + (m * 64) / 16384;
    let hz = CLOCK / (v.timer * 2f64.powf(-(pitch as f64) / 768.0));
    v.step = hz / rate;
    let db = square_db(v.vel) + square_db(volume) + square_db(expression) + linear_db(127) + linear_db(seqv)
        + v.ampl.div_euclid(128);
    let amp = if db <= -723 { 0.0 } else { 10f64.powf(db as f64 / 200.0) as f32 };
    let p = (pan as i32 + v.inst_pan - 64).clamp(0, 127) as f32;
    v.l = amp * (128.0 - p) / 128.0;
    v.r = amp * p / 128.0;
}

#[inline]
fn sample(v: &mut Voice, data: &Data) -> f32 {
    match v.kind {
        0 => {
            let s = &data.samples[v.sample];
            let n = s.pcm.len();
            let mut at = v.pos as usize;
            if at >= n {
                let ls = s.loop_start as usize;
                if s.looped && ls < n {
                    let span = (n - ls) as f64;
                    v.pos = ls as f64 + (v.pos - n as f64) % span;
                    at = (v.pos as usize).min(n - 1);
                } else {
                    v.on = false;
                    return 0.0;
                }
            }
            v.pos += v.step;
            s.pcm[at] as f32 / 32768.0
        }
        1 => {
            let high = if v.duty == 7 { -1 } else { v.duty as i32 + 1 };
            let out = if (v.pos as i32) < high { 1.0 } else { -1.0 };
            v.pos = (v.pos + v.step) % 8.0;
            out
        }
        _ => {
            v.acc += v.step;
            while v.acc >= 1.0 {
                v.acc -= 1.0;
                if v.lfsr & 1 == 1 {
                    v.lfsr = (v.lfsr >> 1) ^ 0x6000;
                    v.noise = -1.0;
                } else {
                    v.lfsr >>= 1;
                    v.noise = 1.0;
                }
            }
            v.noise
        }
    }
}

/// a silent channel still moves through its sample (so a fade-in or a loop lands where the DS's would)
fn advance(v: &mut Voice, data: &Data, n: usize) {
    for _ in 0..n {
        sample(v, data);
        if !v.on {
            break;
        }
    }
}
