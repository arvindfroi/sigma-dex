//! Sigma DS in the browser: plays a MIDI file (a producer's version of a game song, uploaded on the website's MUSIC
//! page) with the game's own sounds, the way the plugin would in a DAW: each MIDI track is one "instance", finds the
//! song track it is (or plays a whole merged song note by note), and gets that track's sound, volume and pan.
//!
//! The JS side (scripts/site_template.html): sd_alloc + copy bytes, sd_load(data file), sd_render(midi, song seq, max
//! seconds, rate) -> frames, then read sd_out() (interleaved stereo f32) and sd_info() (JSON: what each track plays).

#[path = "../../sigma-ds/src/data.rs"]
pub mod data;
#[path = "../../sigma-ds/src/engine.rs"]
pub mod engine;
#[path = "../../sigma-ds/src/shared.rs"]
pub mod shared;

use data::Data;
use engine::Engine;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

static mut DATA: Option<Arc<Data>> = None;
static mut OUT: Vec<f32> = Vec::new();
static mut INFO: String = String::new();

#[no_mangle]
pub extern "C" fn sd_alloc(n: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

/// # Safety
/// `p` must come from `sd_alloc(n)`.
#[no_mangle]
pub unsafe extern "C" fn sd_free(p: *mut u8, n: usize) {
    drop(Vec::from_raw_parts(p, 0, n.max(1)));
}

/// # Safety
/// `p..p+n` must be readable.
#[no_mangle]
pub unsafe extern "C" fn sd_load(p: *const u8, n: usize) -> i32 {
    let b = std::slice::from_raw_parts(p, n);
    match data::parse(b, std::path::PathBuf::new()) {
        Some(d) => {
            DATA = Some(Arc::new(d));
            1
        }
        None => 0,
    }
}

#[no_mangle]
pub extern "C" fn sd_out() -> *const f32 {
    unsafe { (&*std::ptr::addr_of!(OUT)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn sd_info() -> *const u8 {
    unsafe { (&*std::ptr::addr_of!(INFO)).as_ptr() }
}

#[no_mangle]
pub extern "C" fn sd_info_len() -> usize {
    unsafe { (&*std::ptr::addr_of!(INFO)).len() }
}

struct Ev {
    tick: u64,
    track: usize,
    bytes: [u8; 3],
}

struct Midi {
    ppq: u64,
    tempos: Vec<(u64, u32)>,
    evs: Vec<Ev>,
    names: Vec<String>,
}

fn vlq(d: &[u8], i: &mut usize) -> Option<u64> {
    let mut v = 0u64;
    for _ in 0..4 {
        let c = *d.get(*i)?;
        *i += 1;
        v = (v << 7) | (c & 127) as u64;
        if c & 128 == 0 {
            return Some(v);
        }
    }
    Some(v)
}

/// A standard MIDI file (type 0 or 1). A track that holds notes on several channels is split by channel (a type-0 file,
/// or a DAW's export of a merged track), so each part is one "instance".
fn read_midi(b: &[u8]) -> Option<Midi> {
    if b.get(0..4)? != b"MThd" {
        return None;
    }
    let ntr = u16::from_be_bytes([b[10], b[11]]) as usize;
    let ppq = (u16::from_be_bytes([b[12], b[13]]) as u64).max(1);
    if ppq & 0x8000 != 0 {
        return None; // SMPTE time: not from a DAW song
    }
    let mut pos = 8 + u32::from_be_bytes([b[4], b[5], b[6], b[7]]) as usize;
    let mut raw: Vec<(u64, usize, [u8; 3])> = Vec::new();
    let mut tempos = Vec::new();
    let mut track_names: Vec<String> = Vec::new();
    for tr in 0..ntr {
        if b.get(pos..pos + 4)? != b"MTrk" {
            break;
        }
        let len = u32::from_be_bytes([b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]]) as usize;
        let d = b.get(pos + 8..(pos + 8 + len).min(b.len()))?;
        pos += 8 + len;
        let (mut i, mut tick, mut status) = (0usize, 0u64, 0u8);
        let mut name = String::new();
        while i < d.len() {
            tick += vlq(d, &mut i)?;
            let mut st = *d.get(i)?;
            if st & 0x80 != 0 {
                i += 1;
            } else {
                st = status; // running status
            }
            match st {
                0xFF => {
                    let kind = *d.get(i)?;
                    i += 1;
                    let n = vlq(d, &mut i)? as usize;
                    let body = d.get(i..i + n)?;
                    if kind == 0x51 && n == 3 {
                        tempos.push((tick, u32::from_be_bytes([0, body[0], body[1], body[2]])));
                    }
                    if kind == 0x03 && name.is_empty() {
                        name = String::from_utf8_lossy(body).trim().to_string();
                    }
                    i += n;
                    if kind == 0x2F {
                        break;
                    }
                }
                0xF0 | 0xF7 => {
                    let n = vlq(d, &mut i)? as usize;
                    i += n;
                }
                s if s >= 0x80 => {
                    status = s;
                    let n = if matches!(s & 0xF0, 0xC0 | 0xD0) { 1 } else { 2 };
                    let a = *d.get(i)?;
                    let c = if n == 2 { *d.get(i + 1)? } else { 0 };
                    i += n;
                    raw.push((tick, tr, [s, a, c]));
                }
                _ => return None,
            }
        }
        track_names.push(name);
    }
    tempos.sort();
    if tempos.first().is_none_or(|t| t.0 > 0) {
        tempos.insert(0, (0, 500_000));
    }
    // split tracks by the channels their notes use
    let mut chans: HashMap<usize, Vec<u8>> = HashMap::new();
    for (_, tr, by) in &raw {
        if by[0] & 0xF0 == 0x90 {
            let v = chans.entry(*tr).or_default();
            if !v.contains(&(by[0] & 15)) {
                v.push(by[0] & 15);
            }
        }
    }
    let mut ids: HashMap<(usize, u8), usize> = HashMap::new();
    let mut names = Vec::new();
    let mut evs = Vec::new();
    let mut keys: Vec<(usize, u8)> = Vec::new();
    for (tr, cs) in &chans {
        for c in cs {
            keys.push((*tr, *c));
        }
    }
    keys.sort();
    for (tr, c) in keys {
        ids.insert((tr, c), names.len());
        let base = track_names.get(tr).cloned().unwrap_or_default();
        names.push(if chans[&tr].len() > 1 { format!("{} (ch {})", base, c + 1) } else { base });
    }
    for (tick, tr, by) in raw {
        let ch = by[0] & 15;
        if let Some(&id) = ids.get(&(tr, ch)) {
            evs.push(Ev { tick, track: id, bytes: by });
        } else if by[0] & 0xF0 != 0x90 && by[0] & 0xF0 != 0x80 {
            // a control on a channel without notes in this track: to every part of the track that has that channel
            for (&(t2, c2), &id) in &ids {
                if c2 == ch && (t2 == tr || !chans.contains_key(&tr)) {
                    evs.push(Ev { tick, track: id, bytes: by });
                }
            }
        }
    }
    evs.sort_by_key(|e| (e.tick, e.bytes[0] & 0xF0 == 0x90));
    Some(Midi { ppq, tempos, evs, names })
}

fn seconds_at(tick: u64, tempos: &[(u64, u32)], ppq: u64) -> f64 {
    let (mut s, mut pt, mut us) = (0.0, 0u64, 500_000u32);
    for &(t, u) in tempos {
        if t >= tick {
            break;
        }
        s += (t - pt) as f64 / ppq as f64 * us as f64 / 1e6;
        pt = t;
        us = u;
    }
    s + (tick - pt) as f64 / ppq as f64 * us as f64 / 1e6
}

/// What one MIDI track plays.
#[derive(Clone)]
enum Plays {
    Track(usize),
    Whole,
    Sound(u16, u16),
}

struct Part {
    plays: Plays,
    engine: Engine,
    own_controls: u8,
    recent: shared::Recent,
    last: usize,
    edits: Option<HashMap<(i64, u8), u8>>,
    program: u16,
}

/// # Safety
/// `p..p+n` must be readable; sd_load must have succeeded.
#[no_mangle]
pub unsafe extern "C" fn sd_render(p: *const u8, n: usize, seq: i32, max_seconds: f32, rate: f32) -> i32 {
    let Some(d) = (&*std::ptr::addr_of!(DATA)).clone() else { return -1 };
    let b = std::slice::from_raw_parts(p, n);
    let Some(m) = read_midi(b) else { return -2 };
    let rate = rate as f64;
    let song_idx = d.songs.iter().position(|s| s.seq as i32 == seq);
    let to48 = |t: u64| ((t as f64) * 48.0 / m.ppq as f64).round() as i64;

    // where the song sits in the file: votes on (song tick - file tick) by key, as the plugin does
    let mut offset = 0i64;
    if let Some(si) = song_idx {
        let mut by_key: Vec<Vec<i64>> = vec![Vec::new(); 128];
        for tr in &d.songs[si].tracks {
            for nt in &tr.notes {
                by_key[nt.key as usize & 127].push(nt.tick as i64);
            }
        }
        let mut votes: HashMap<i64, u32> = HashMap::new();
        for e in m.evs.iter().filter(|e| e.bytes[0] & 0xF0 == 0x90 && e.bytes[2] > 0).take(400) {
            let t = to48(e.tick);
            for st in &by_key[e.bytes[1] as usize & 127] {
                *votes.entry(st - t).or_insert(0) += 1;
            }
        }
        if let Some((&off, &v)) = votes.iter().max_by_key(|(o, v)| (**v, -o.abs())) {
            if v >= 8 {
                offset = off;
            }
        }
    }

    // what each MIDI track is
    let ntracks = m.names.len();
    let mut parts: Vec<Part> = Vec::new();
    let mut info = Vec::new();
    let sets: Vec<HashSet<(i64, u8)>> = song_idx
        .map(|si| d.songs[si].tracks.iter().map(|t| t.notes.iter().map(|n| (n.tick as i64, n.key)).collect()).collect())
        .unwrap_or_default();
    for ti in 0..ntracks {
        let notes: Vec<(i64, u8)> = m
            .evs
            .iter()
            .filter(|e| e.track == ti && e.bytes[0] & 0xF0 == 0x90 && e.bytes[2] > 0)
            .map(|e| (to48(e.tick), e.bytes[1]))
            .collect();
        let first_prog = m.evs.iter().find(|e| e.track == ti && e.bytes[0] & 0xF0 == 0xC0).map(|e| e.bytes[1] as u16);
        let channel = m.evs.iter().find(|e| e.track == ti && e.bytes[0] & 0xF0 == 0x90).map(|e| e.bytes[0] & 15);
        let name = &m.names[ti];
        let mut plays = None;
        let mut why = "";
        if let Some(si) = song_idx {
            let sg = &d.songs[si];
            let sample: Vec<(i64, u8)> = notes.iter().copied().take(2048).collect();
            match shared::which_track(sg, &sample, offset, &sets).0 {
                Some(Some(t)) => {
                    plays = Some(Plays::Track(t));
                    why = "notes";
                }
                Some(None) => {
                    plays = Some(Plays::Whole);
                    why = "notes";
                }
                None => {
                    // a new part: the number its name starts with ("3 Strings", as the website's MIDI names them)
                    let num: String = name.chars().take_while(|c| c.is_ascii_digit()).collect();
                    if let Ok(k) = num.parse::<usize>() {
                        if k >= 1 && k <= sg.tracks.len() {
                            plays = Some(Plays::Track(k - 1));
                            why = "name";
                        }
                    }
                    if plays.is_none() {
                        if let Some(t) = channel.and_then(|c| sg.track_of_channel(c)) {
                            if first_prog.is_none() {
                                plays = Some(Plays::Track(t));
                                why = "channel";
                            }
                        }
                    }
                }
            }
        }
        let bank = song_idx.map(|si| d.songs[si].bank).unwrap_or(700);
        let plays = plays.unwrap_or(Plays::Sound(bank, first_prog.unwrap_or(0)));
        let mut engine = Engine::new(d.clone(), rate);
        engine.seq_volume = song_idx.map(|si| d.songs[si].volume).unwrap_or(127);
        let label = match (&plays, song_idx) {
            (Plays::Track(t), Some(si)) => {
                let sg = &d.songs[si];
                let pname = d.program(sg.bank, sg.tracks[*t].main_program).map(|p| p.name.clone()).unwrap_or_default();
                format!("Spor {}: {}", t + 1, pname)
            }
            (Plays::Whole, _) => "Hele sangen".to_string(),
            (Plays::Sound(bk, pg), _) => {
                format!("Ny: {}", d.program(*bk, *pg).map(|p| p.name.clone()).unwrap_or_else(|| format!("lyd {}", pg)))
            }
            _ => String::new(),
        };
        let edits = match (&plays, song_idx) {
            (Plays::Whole, Some(si)) => {
                let heard: Vec<(i64, u8)> = notes.iter().map(|&(t, k)| (t + offset, k)).collect();
                Some(shared::edit_map(&d, si, &shared::song_map(&d, si), &heard))
            }
            _ => None,
        };
        info.push(format!(
            "{{\"name\":{},\"plays\":{},\"by\":\"{}\",\"notes\":{}}}",
            json_str(name),
            json_str(&label),
            why,
            notes.len()
        ));
        let program = match plays {
            Plays::Sound(_, p) => p,
            _ => 0,
        };
        parts.push(Part { plays, engine, own_controls: 0, recent: shared::Recent::default(), last: 0, edits, program });
    }
    let map = song_idx.map(|si| shared::song_map(&d, si));

    // length: the last event + 2 s, at most max_seconds
    let last = m.evs.last().map(|e| seconds_at(e.tick, &m.tempos, m.ppq)).unwrap_or(0.0);
    let total = (((last + 2.0).min(max_seconds as f64)) * rate) as usize;
    let out = &mut *std::ptr::addr_of_mut!(OUT);
    out.clear();
    out.resize(total * 2, 0.0);
    let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
    let ev_at: Vec<usize> = m.evs.iter().map(|e| (seconds_at(e.tick, &m.tempos, m.ppq) * rate) as usize).collect();
    // file tick at a sample (for the song's controls)
    let tick_at = |sample: usize| -> i64 {
        let sec = sample as f64 / rate;
        let (mut s, mut pt, mut us) = (0.0, 0u64, 500_000u32);
        for &(t, u) in &m.tempos {
            let seg = (t - pt) as f64 / m.ppq as f64 * us as f64 / 1e6;
            if s + seg > sec {
                break;
            }
            s += seg;
            pt = t;
            us = u;
        }
        to48(pt) + (((sec - s) / (us as f64 / 1e6)) * 48.0).round() as i64
    };
    let mut ei = 0usize;
    let mut at = 0usize;
    while at < total {
        // events due now
        while ei < m.evs.len() && ev_at[ei] <= at {
            let e = &m.evs[ei];
            let part = &mut parts[e.track];
            let st = e.bytes[0] & 0xF0;
            let stick = to48(e.tick) + offset;
            match (st, &part.plays, song_idx) {
                (0x90, plays, si) if e.bytes[2] > 0 => {
                    let (key, vel) = (e.bytes[1], e.bytes[2]);
                    match (plays, si) {
                        (Plays::Track(t), Some(si)) => {
                            let sg = &d.songs[si];
                            part.engine.note_on(0, key, vel, sg.bank, sg.tracks[*t].program_at(stick));
                        }
                        (Plays::Whole, Some(si)) => {
                            let sg = &d.songs[si];
                            let (t, until) = shared::route_note(
                                &d,
                                si,
                                map.as_ref().unwrap(),
                                part.edits.as_ref(),
                                stick,
                                key,
                                &mut part.recent,
                                part.last,
                            );
                            let t = t.min(sg.tracks.len() - 1);
                            part.last = t;
                            part.engine.note_on_until(t, key, vel, sg.bank, sg.tracks[t].program_at(stick), until);
                        }
                        (Plays::Sound(bk, _), _) => {
                            let pg = part.program;
                            part.engine.note_on(0, key, vel, *bk, pg);
                        }
                        _ => {}
                    }
                }
                (0x80 | 0x90, Plays::Whole, _) => part.engine.note_off_any(e.bytes[1], stick),
                (0x80 | 0x90, _, _) => part.engine.note_off(0, e.bytes[1]),
                (0xC0, Plays::Sound(..), _) => part.program = e.bytes[1] as u16,
                (0xB0, Plays::Whole, _) | (0xE0, Plays::Whole, _) => {} // merged: the song's own controls
                (0xB0, _, _) => {
                    let k = match e.bytes[1] {
                        7 => Some(0),
                        10 => Some(1),
                        11 => Some(2),
                        1 => Some(3),
                        6 | 38 | 100 | 101 => Some(5),
                        _ => None,
                    };
                    if let Some(k) = k {
                        part.own_controls |= 1 << k;
                    }
                    part.engine.cc(0, e.bytes[1], e.bytes[2]);
                }
                (0xE0, _, _) => {
                    part.own_controls |= 1 << 4;
                    part.engine.pitch_bend(0, ((e.bytes[2] as u32) << 7 | e.bytes[1] as u32) as f32 / 16383.0);
                }
                _ => {}
            }
            ei += 1;
        }
        let next = if ei < m.evs.len() { ev_at[ei].max(at + 1) } else { total };
        let span = (next - at).min(256).min(total - at);
        // the song's own volume/pan/bend where the file has none
        if let Some(si) = song_idx {
            let now = tick_at(at) + offset;
            let sg = &d.songs[si];
            for part in parts.iter_mut() {
                match part.plays {
                    Plays::Track(t) => song_controls(&mut part.engine, 0, &sg.tracks[t], now, part.own_controls),
                    Plays::Whole => {
                        for (i, tr) in sg.tracks.iter().enumerate().take(engine::PARTS) {
                            song_controls(&mut part.engine, i, tr, now, 0);
                        }
                    }
                    Plays::Sound(..) => {}
                }
            }
        }
        for part in parts.iter_mut() {
            l[..span].fill(0.0);
            r[..span].fill(0.0);
            part.engine.render(&mut l[..span], &mut r[..span]);
            for i in 0..span {
                out[2 * (at + i)] += l[i];
                out[2 * (at + i) + 1] += r[i];
            }
        }
        at += span;
    }
    let peak = out.iter().fold(0f32, |a, &x| a.max(x.abs()));
    if peak > 0.95 {
        let g = 0.95 / peak;
        out.iter_mut().for_each(|x| *x *= g);
    }
    let i = &mut *std::ptr::addr_of_mut!(INFO);
    *i = format!(
        "{{\"song\":{},\"offset\":{},\"tracks\":[{}]}}",
        song_idx.map(|si| json_str(&d.songs[si].title)).unwrap_or_else(|| "null".into()),
        offset,
        info.join(",")
    );
    total as i32
}

fn song_controls(engine: &mut Engine, part: usize, tr: &data::Track, tick: i64, own: u8) {
    let p = &mut engine.parts[part.min(engine::PARTS - 1)];
    for k in 0..6 {
        if own & (1 << k) != 0 {
            continue;
        }
        let v = tr.control_at(k, tick);
        match k {
            0 => p.volume = v,
            1 => p.pan = v,
            2 => p.expression = v,
            3 => p.mod_depth = v as i32,
            4 => p.bend = v as i8 as i32,
            _ => p.bend_range = v as i32,
        }
    }
}

fn json_str(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}
