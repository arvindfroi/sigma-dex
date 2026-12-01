//! Sigma DS in the browser: plays a MIDI file (a producer's version of a game song, uploaded on the website's MUSIC
//! page) with the game's own sounds, the way the plugin would in a DAW: each MIDI track is one "instance", finds the
//! song track it is (or plays a whole merged song note by note), and gets that track's sound, volume and pan.
//! It also checks the file against what the game can play (the "game check") and plays the loop's seam.
//!
//! The JS side (scripts/site_template.html): sd_alloc + copy bytes, sd_load(data file), sd_render(midi, song seq, max
//! seconds, rate, settings) -> frames, then read sd_out() (interleaved stereo f32) and sd_info() (JSON: what each
//! track plays, the checks, the loop, the sounds to pick from).
//!
//! Settings (text, one per line): `part <i> auto|t<track>|p<bank>:<program>` (a sound picked on the site),
//! `loop <start beat> <end beat, -1 = the end>` (beats = quarter notes from the file's start), `pcmap <cc0>:<pc>=<bank>:<program>`
//! (how a soundfont's bank/preset numbers map to the game's: the fan HGSS soundfont's are not the game's).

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
    /// (tick, text) of marker / text / cue events: loop marks
    marks: Vec<(u64, String)>,
    /// quarter notes per bar (from the first time signature, else 4)
    bar: f64,
    /// the hidden ID notes per part (file tick, key): Sigma DS's track/song ID at the start of each track
    ids: Vec<Vec<(u64, u8)>>,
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
    if b.get(0..4)? != b"MThd" || b.len() < 14 {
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
    let mut marks = Vec::new();
    let mut bar = None;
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
                    match kind {
                        0x51 if n == 3 => tempos.push((tick, u32::from_be_bytes([0, body[0], body[1], body[2]]))),
                        0x03 if name.is_empty() => name = String::from_utf8_lossy(body).trim().to_string(),
                        0x01 | 0x06 | 0x07 => marks.push((tick, String::from_utf8_lossy(body).to_string())),
                        0x58 if n >= 2 && bar.is_none() => bar = Some(body[0] as f64 * 4.0 / (1u32 << body[1].min(6)) as f64),
                        _ => {}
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
        let base = if base.is_empty() { format!("Track {}", tr) } else { base };
        names.push(if chans[&tr].len() > 1 { format!("{} (ch {})", base, c + 1) } else { base });
    }
    for (tick, tr, by) in raw {
        let ch = by[0] & 15;
        if let Some(&id) = ids.get(&(tr, ch)) {
            evs.push(Ev { tick, track: id, bytes: by });
        } else if by[0] & 0xF0 != 0x90 && by[0] & 0xF0 != 0x80 {
            // a control on a channel without notes in this track (a type-1 file's conductor track): every part with
            // that channel
            for (&(t2, c2), &id) in &ids {
                if c2 == ch && (t2 == tr || !chans.contains_key(&tr)) {
                    evs.push(Ev { tick, track: id, bytes: by });
                }
            }
        }
    }
    evs.sort_by_key(|e| (e.tick, e.bytes[0] & 0xF0 == 0x90));
    // the hidden ID (keys 0-15, velocity <= 10): kept apart, and out of the notes
    let mut ids: Vec<Vec<(u64, u8)>> = vec![Vec::new(); names.len()];
    evs.retain(|e| {
        let st = e.bytes[0] & 0xF0;
        if e.bytes[1] < shared::ID_KEYS && (st == 0x90 || st == 0x80) {
            if st == 0x90 && e.bytes[2] > 0 && e.bytes[2] <= 10 {
                ids[e.track].push((e.tick, e.bytes[1]));
                return false;
            }
            if st == 0x80 || e.bytes[2] == 0 {
                return false;
            }
        }
        true
    });
    Some(Midi { ppq, tempos, evs, names, marks, bar: bar.unwrap_or(4.0), ids })
}

/// "Trumpet [700:29]": the bank and program in square brackets at the end of a track's name
fn sound_tag(name: &str) -> Option<(u16, u16)> {
    let a = name.rfind('[')?;
    let inner = name[a + 1..].strip_suffix(']')?;
    let (b, p) = inner.split_once(':')?;
    Some((b.trim().parse().ok()?, p.trim().parse().ok()?))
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
#[derive(Clone, PartialEq)]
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
}

struct Settings {
    parts: HashMap<usize, Plays>,
    /// (start beat, end beat; < 0 = the end)
    lp: Option<(f64, f64)>,
    pcmap: HashMap<(u8, u8), (u16, u16)>,
}

fn parse_settings(s: &str) -> Settings {
    let mut out = Settings { parts: HashMap::new(), lp: None, pcmap: HashMap::new() };
    for line in s.lines() {
        let w: Vec<&str> = line.split_whitespace().collect();
        match w.as_slice() {
            ["part", i, v] => {
                let Ok(i) = i.parse::<usize>() else { continue };
                if let Some(t) = v.strip_prefix('t').and_then(|t| t.parse::<usize>().ok()) {
                    out.parts.insert(i, Plays::Track(t));
                } else if let Some((b, p)) = v.strip_prefix('p').and_then(|x| x.split_once(':')) {
                    if let (Ok(b), Ok(p)) = (b.parse(), p.parse()) {
                        out.parts.insert(i, Plays::Sound(b, p));
                    }
                }
            }
            ["loop", a, b] => {
                if let (Ok(a), Ok(b)) = (a.parse::<f64>(), b.parse::<f64>()) {
                    if a >= 0.0 {
                        out.lp = Some((a, b));
                    }
                }
            }
            ["pcmap", m] => {
                if let Some((from, to)) = m.split_once('=') {
                    let f: Vec<u16> = from.split(':').filter_map(|x| x.parse().ok()).collect();
                    let t: Vec<u16> = to.split(':').filter_map(|x| x.parse().ok()).collect();
                    if f.len() == 2 && t.len() == 2 {
                        out.pcmap.insert((f[0] as u8, f[1] as u8), (t[0], t[1]));
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// An SSEQ's size for these notes, about: per note its key, velocity and length, a rest before it, the track's start.
fn sseq_estimate(tracks: &[Vec<(i64, i64)>]) -> usize {
    let vl = |v: i64| if v < 128 { 1 } else if v < 16384 { 2 } else { 3 };
    let mut n = 0x1C + 3;
    for notes in tracks {
        n += 5 + 1;
        let mut t = 0i64;
        for &(tick, dur) in notes {
            if tick > t {
                n += 1 + vl(tick - t);
                t = tick;
            }
            n += 2 + vl(dur.max(1));
        }
    }
    n
}

fn cc_name(cc: u8) -> String {
    match cc {
        64 => "sustain pedal (CC64)".into(),
        91 => "reverb (CC91)".into(),
        93 => "chorus (CC93)".into(),
        5 | 65 => "portamento (CC5/65)".into(),
        2 => "breath (CC2)".into(),
        4 => "foot pedal (CC4)".into(),
        8 => "balance (CC8)".into(),
        71..=79 => format!("sound control (CC{})", cc),
        c => format!("CC{}", c),
    }
}

/// Which game song a MIDI file is (the website's upload finds it, the person confirms it): the hidden ID at the start
/// of the tracks (Sigma DS's own MIDI files, kept through FL/Logic), else the notes (at least 30 % of the first 600 must
/// sit in one song at one offset, over at least 8 keys, as the plugin's own recognition asks with 60 %).
/// Returns the song's sequence number, -1 = not a game song's notes, -2 = not a MIDI file, -3 = sounds not loaded.
/// sd_info() then holds {"seq":..,"how":"id"|"notes"|null}.
///
/// # Safety
/// `p..p+n` must be readable.
#[no_mangle]
pub unsafe extern "C" fn sd_identify(p: *const u8, n: usize) -> i32 {
    let i = &mut *std::ptr::addr_of_mut!(INFO);
    *i = "{\"seq\":-1,\"how\":null}".into();
    let Some(d) = (&*std::ptr::addr_of!(DATA)).clone() else { return -3 };
    let Some(m) = read_midi(std::slice::from_raw_parts(p, n)) else { return -2 };
    let to48 = |t: u64| ((t as f64) * 48.0 / m.ppq as f64).round() as i64;
    // the IDs: the song most tracks name
    let mut by_id: HashMap<usize, usize> = HashMap::new();
    for ids in &m.ids {
        let idn: Vec<(i64, u8)> = ids.iter().map(|&(t, k)| (to48(t), k)).collect();
        if let Some((sid, _)) = shared::decode_id(&d, &idn) {
            *by_id.entry(sid).or_insert(0) += 1;
        }
    }
    let found = if let Some((&sid, _)) = by_id.iter().max_by_key(|(s, c)| (**c, std::cmp::Reverse(**s))) {
        Some((sid, "id"))
    } else {
        let mut heard: Vec<(i64, u8)> =
            m.evs.iter().filter(|e| e.bytes[0] & 0xF0 == 0x90 && e.bytes[2] > 0).map(|e| (to48(e.tick), e.bytes[1])).collect();
        heard.sort();
        heard.dedup();
        heard.truncate(600);
        shared::recognise_share(&shared::build_index(&d), &heard, &HashSet::new(), None, 0.3).map(|c| (c.song, "notes"))
    };
    match found {
        Some((sid, how)) => {
            let seq = d.songs[sid].seq as i32;
            *i = format!("{{\"seq\":{},\"how\":\"{}\"}}", seq, how);
            seq
        }
        None => -1,
    }
}

/// # Safety
/// `p..p+n` and `sp..sp+sn` must be readable; sd_load must have succeeded.
#[no_mangle]
pub unsafe extern "C" fn sd_render(p: *const u8, n: usize, seq: i32, max_seconds: f32, rate: f32, sp: *const u8, sn: usize) -> i32 {
    let Some(d) = (&*std::ptr::addr_of!(DATA)).clone() else { return -1 };
    let b = std::slice::from_raw_parts(p, n);
    let settings = if sn > 0 { parse_settings(&String::from_utf8_lossy(std::slice::from_raw_parts(sp, sn))) } else { parse_settings("") };
    let Some(m) = read_midi(b) else { return -2 };
    let rate = rate as f64;
    let song_idx = d.songs.iter().position(|s| s.seq as i32 == seq);
    let to48 = |t: u64| ((t as f64) * 48.0 / m.ppq as f64).round() as i64;

    // where the song sits in the file: votes on (song tick - file tick) by key, as the plugin does
    let mut offset = 0i64;
    let mut matched_song = false;
    if let Some(si) = song_idx {
        let mut by_key: Vec<Vec<i64>> = vec![Vec::new(); 128];
        for tr in &d.songs[si].tracks {
            for nt in &tr.notes {
                by_key[nt.key as usize & 127].push(nt.tick as i64);
            }
        }
        let mut votes: HashMap<i64, u32> = HashMap::new();
        let considered = m.evs.iter().filter(|e| e.bytes[0] & 0xF0 == 0x90 && e.bytes[2] > 0).take(400).count() as u32;
        for e in m.evs.iter().filter(|e| e.bytes[0] & 0xF0 == 0x90 && e.bytes[2] > 0).take(400) {
            let t = to48(e.tick);
            for st in &by_key[e.bytes[1] as usize & 127] {
                *votes.entry(st - t).or_insert(0) += 1;
            }
        }
        if let Some((&off, &v)) = votes.iter().max_by_key(|(o, v)| (**v, -o.abs())) {
            // a version built on the game song: a fair share of its notes are the song's (a new song's notes hit
            // some by chance)
            // and over at least 8 different keys, as the plugin asks: a song of one's own in a narrow range (a bass or
            // drum part, keys 30-42) hit 30 % by chance and got the song's first sound (Emil's upload, 1 Dec 2026)
            let keys: HashSet<u8> = m
                .evs
                .iter()
                .filter(|e| e.bytes[0] & 0xF0 == 0x90 && e.bytes[2] > 0)
                .take(400)
                .filter(|e| by_key[e.bytes[1] as usize & 127].contains(&(to48(e.tick) + off)))
                .map(|e| e.bytes[1])
                .collect();
            // (a short jingle with fewer keys than that needs all of its own)
            let song_keys = by_key.iter().filter(|k| !k.is_empty()).count();
            if v >= 8 && v * 10 >= considered * 3 && keys.len() >= 8.min(song_keys) {
                offset = off;
                matched_song = true;
            }
        }
    }
    let song_bank = song_idx.map(|si| d.songs[si].bank).unwrap_or(700);
    let prog_name = |bk: u16, pg: u16| d.program(bk, pg).map(|p| p.name.clone()).unwrap_or_else(|| format!("Sound {}", pg));

    // the sounds one can pick: the song's own bank, then the basic bank
    let mut programs: Vec<(u16, u16, String)> = Vec::new();
    for bk in [song_bank, 700] {
        if let Some(bank) = d.bank(bk) {
            for (pg, prog) in bank.programs.iter().enumerate() {
                if !prog.regions.is_empty() && !programs.iter().any(|x| x.0 == bk && x.1 == pg as u16) {
                    programs.push((bk, pg as u16, prog.name.clone()));
                }
            }
        }
        if bk == 700 {
            break;
        }
    }

    // what each MIDI track is
    let ntracks = m.names.len();
    let mut parts: Vec<Part> = Vec::new();
    let mut info = Vec::new();
    let mut no_sound = 0usize;
    let mut foreign = 0usize;
    let sets: Vec<HashSet<(i64, u8)>> = song_idx
        .map(|si| d.songs[si].tracks.iter().map(|t| t.notes.iter().map(|n| (n.tick as i64, n.key)).collect()).collect())
        .unwrap_or_default();
    // FL's "Prepare for MIDI export" gives every channel program 0 (Emil's export, 1 Dec 2026: all Grand Piano): a
    // program 0 on every track says nothing, the names say more
    let pcs: Vec<(u8, u8)> = (0..ntracks)
        .filter_map(|ti| {
            let pc = m.evs.iter().find(|e| e.track == ti && e.bytes[0] & 0xF0 == 0xC0)?.bytes[1];
            let cc0 = m.evs.iter().find(|e| e.track == ti && e.bytes[0] & 0xF0 == 0xB0 && e.bytes[1] == 0).map(|e| e.bytes[2]).unwrap_or(0);
            Some((pc, cc0))
        })
        .collect();
    let pc_says_nothing = pcs.len() >= 2 && pcs.iter().all(|&p| p == (0, 0));
    for ti in 0..ntracks {
        let notes: Vec<(i64, u8)> = m
            .evs
            .iter()
            .filter(|e| e.track == ti && e.bytes[0] & 0xF0 == 0x90 && e.bytes[2] > 0)
            .map(|e| (to48(e.tick), e.bytes[1]))
            .collect();
        let first_pc = m.evs.iter().find(|e| e.track == ti && e.bytes[0] & 0xF0 == 0xC0).map(|e| e.bytes[1]).filter(|_| !pc_says_nothing);
        let first_cc0 = m.evs.iter().find(|e| e.track == ti && e.bytes[0] & 0xF0 == 0xB0 && e.bytes[1] == 0).map(|e| e.bytes[2]).unwrap_or(0);
        let channel = m.evs.iter().find(|e| e.track == ti && e.bytes[0] & 0xF0 == 0x90).map(|e| e.bytes[0] & 15);
        let name = &m.names[ti];
        let mut plays: Option<Plays> = None;
        let mut why = "";
        if let Some(choice) = settings.parts.get(&ti) {
            plays = Some(choice.clone());
            why = "picked";
        }
        if plays.is_none() {
            // the sound Sigma DS played, in the name its "Save MIDI for the website" gives the track: "Trumpet [700:29]"
            if let Some((bk, pg)) = sound_tag(name) {
                if d.program(bk, pg).is_some() {
                    (plays, why) = (Some(Plays::Sound(bk, pg)), "plugin");
                }
            }
        }
        if plays.is_none() && !m.ids[ti].is_empty() {
            // the hidden ID Sigma DS's MIDI files carry: this track's place in the game song
            let idn: Vec<(i64, u8)> = m.ids[ti].iter().map(|&(t, k)| (to48(t), k)).collect();
            if let Some((sid, mask)) = shared::decode_id(&d, &idn) {
                if Some(sid) == song_idx {
                    (plays, why) = if mask.count_ones() == 1 { (Some(Plays::Track(mask.trailing_zeros() as usize)), "id") } else { (Some(Plays::Whole), "id") };
                }
            }
        }
        if plays.is_none() {
            if let Some(si) = song_idx {
                let sg = &d.songs[si];
                let sample: Vec<(i64, u8)> = notes.iter().copied().take(2048).collect();
                let fit = sample.iter().filter(|&&(t, k)| sets.iter().any(|st| st.contains(&(t + offset, k)))).count();
                if matched_song && fit * 10 >= sample.len() * 4 {
                    match shared::which_track(sg, &sample, offset, &sets).0 {
                        Some(Some(t)) => (plays, why) = (Some(Plays::Track(t)), "notes"),
                        Some(None) => (plays, why) = (Some(Plays::Whole), "notes"),
                        None => {}
                    }
                }
                if plays.is_none() {
                    // the number its name starts with ("3 Strings", as the website's MIDI names them)
                    let num: String = name.chars().take_while(|c| c.is_ascii_digit()).collect();
                    if let Ok(k) = num.parse::<usize>() {
                        if k >= 1 && k <= sg.tracks.len() && name.len() > num.len() {
                            (plays, why) = (Some(Plays::Track(k - 1)), "name");
                        }
                    }
                }
            }
        }
        if plays.is_none() {
            // a soundfont's preset number: through the soundfont's table, else the game's own numbers (our soundfont)
            if let Some(pc) = first_pc {
                if let Some(&(bk, pg)) = settings.pcmap.get(&(first_cc0, pc)) {
                    (plays, why) = (Some(Plays::Sound(bk, pg)), "soundfont");
                } else {
                    let bk = 700 + first_cc0 as u16;
                    if d.program(bk, pc as u16).is_some() {
                        (plays, why) = (Some(Plays::Sound(bk, pc as u16)), "soundfont");
                    }
                }
            }
        }
        if plays.is_none() {
            // the track's name names a sound ("Trumpet", "Strings 2", "Bells" = Tubular Bell, "Lead" = Square lead,
            // "808 Kick" = the drum kit)
            let lname = name.to_lowercase();
            let drums = ["kick", "snare", "hihat", "hi-hat", "hi hat", "hat", "clap", "808", "drum", "perc", "cymbal", "crash", "ride", "tom", "beat"];
            let is_drum = drums.iter().any(|w| lname.split(|c: char| !c.is_alphanumeric() && c != '-').any(|x| x == *w || (w.len() >= 4 && x.starts_with(w))));
            let mut best: Option<(usize, u16, u16)> = None;
            for (bk, pg, pn) in &programs {
                let pl = pn.to_lowercase();
                let word_hit = pl.split_whitespace().filter(|w| w.len() >= 4 && lname.contains(*w)).map(|w| w.len()).max().unwrap_or(0);
                let hit = if pl.len() >= 4 && lname.contains(&pl) {
                    pl.len() + 100
                } else if is_drum && pl.contains("drum kit") {
                    50
                } else {
                    word_hit
                };
                if hit > 0 && best.is_none_or(|b| hit > b.0) {
                    best = Some((hit, *bk, *pg));
                }
            }
            if let Some((_, bk, pg)) = best {
                (plays, why) = (Some(Plays::Sound(bk, pg)), "name");
            }
        }
        if plays.is_none() && first_pc.is_none() && matched_song {
            if let (Some(si), Some(c)) = (song_idx, channel) {
                if let Some(t) = d.songs[si].track_of_channel(c) {
                    (plays, why) = (Some(Plays::Track(t)), "channel");
                }
            }
        }
        let plays = match plays {
            Some(p) => p,
            None => {
                no_sound += 1;
                why = "none";
                Plays::Sound(700, 0)
            }
        };
        let mut engine = Engine::new(d.clone(), rate);
        engine.seq_volume = song_idx.map(|si| d.songs[si].volume).unwrap_or(127);
        let (label, bk, pg, tk) = match (&plays, song_idx) {
            (Plays::Track(t), Some(si)) => {
                let sg = &d.songs[si];
                let t = (*t).min(sg.tracks.len() - 1);
                let pg = sg.tracks[t].main_program;
                (format!("Track {} of the song: {}", t + 1, prog_name(sg.bank, pg)), sg.bank as i64, pg as i64, t as i64)
            }
            (Plays::Whole, _) => ("The whole song".to_string(), -1, -1, -1),
            (Plays::Sound(bk, pg), _) => (prog_name(*bk, *pg), *bk as i64, *pg as i64, -1),
            _ => (String::new(), -1, -1, -1),
        };
        if bk >= 0 && bk != 700 && bk != song_bank as i64 {
            foreign += 1;
        }
        let edits = match (&plays, song_idx) {
            (Plays::Whole, Some(si)) => {
                let heard: Vec<(i64, u8)> = notes.iter().map(|&(t, k)| (t + offset, k)).collect();
                Some(shared::edit_map(&d, si, &shared::song_map(&d, si), &heard))
            }
            _ => None,
        };
        info.push(format!(
            "{{\"name\":{},\"plays\":{},\"by\":\"{}\",\"notes\":{},\"bank\":{},\"prog\":{},\"track\":{}}}",
            json_str(name),
            json_str(&label),
            why,
            notes.len(),
            bk,
            pg,
            tk
        ));
        // (a track of a song that isn't loaded: plays its program)
        let plays = match (&plays, song_idx) {
            (Plays::Track(_) | Plays::Whole, None) => Plays::Sound(700, first_pc.unwrap_or(0) as u16),
            _ => plays,
        };
        parts.push(Part { plays, engine, own_controls: 0, recent: shared::Recent::default(), last: 0, edits });
    }
    let map = song_idx.map(|si| shared::song_map(&d, si));

    // the loop: picked on the site, else marks in the file, else the game song's own loop point
    let last_tick = m.evs.last().map(|e| e.tick).unwrap_or(0);
    let beats_of = |t: u64| t as f64 / m.ppq as f64;
    let end_beats = (beats_of(last_tick) / m.bar).ceil() * m.bar;
    let mut suggest: Option<(f64, f64, &str)> = None;
    {
        let (mut a, mut z) = (None, None);
        for (t, text) in &m.marks {
            let l = text.to_lowercase().replace([' ', '_', '-'], "");
            if l.contains("loopstart") || l == "loop" || l.starts_with("loopstart") || l == "[" {
                a.get_or_insert(beats_of(*t));
            } else if l.contains("loopend") || l == "]" {
                z = Some(beats_of(*t));
            }
        }
        if a.is_none() {
            // CC111 = loop start (RPG Maker's convention)
            if let Some(e) = m.evs.iter().find(|e| e.bytes[0] & 0xF0 == 0xB0 && e.bytes[1] == 111) {
                a = Some(beats_of(e.tick));
            }
        }
        if let Some(a) = a {
            suggest = Some((a, z.unwrap_or(-1.0), "a mark in the file"));
        } else if let (Some(si), true) = (song_idx, matched_song) {
            let lt = d.songs[si].loop_tick;
            if lt >= 0 && (lt as i64 - offset) >= 0 {
                suggest = Some(((lt as i64 - offset) as f64 / 48.0, -1.0, "the game song's own loop"));
            }
        }
    }
    // the loop picked on the site, else one the file marks itself (the DAW's loop region in Sigma DS's saved MIDI, or a
    // producer's "loop start" marker): a mark is meant, a guess from the game song is only suggested
    let marked = suggest.filter(|x| x.2 == "a mark in the file").map(|x| (x.0, x.1));
    let lp = settings.lp.or(marked).map(|(a, z)| (a, if z < 0.0 { end_beats } else { z })).filter(|(a, z)| z > a);

    // checks: what the game can play
    let mut checks: Vec<(Option<bool>, String)> = Vec::new();
    let ntracks_game: usize = parts
        .iter()
        .map(|p| match (&p.plays, song_idx) {
            (Plays::Whole, Some(si)) => d.songs[si].tracks.len(),
            _ => 1,
        })
        .sum();
    checks.push((Some(ntracks_game <= 16), format!("Tracks: {} of max 16", ntracks_game)));
    {
        let mut on: HashMap<(usize, u8), i32> = HashMap::new();
        let (mut now, mut peak) = (0i32, 0i32);
        for e in &m.evs {
            let st = e.bytes[0] & 0xF0;
            if st == 0x90 && e.bytes[2] > 0 {
                *on.entry((e.track, e.bytes[1])).or_insert(0) += 1;
                now += 1;
                peak = peak.max(now);
            } else if st == 0x80 || st == 0x90 {
                if let Some(c) = on.get_mut(&(e.track, e.bytes[1])) {
                    if *c > 0 {
                        *c -= 1;
                        now -= 1;
                    }
                }
            }
        }
        checks.push((
            Some(peak <= 16),
            if peak > 12 && peak <= 16 {
                format!("Notes at once: {} of 16 (little room left for sound effects)", peak)
            } else {
                format!("Notes at once: {} of max 16", peak)
            },
        ));
    }
    {
        let bpms: Vec<f64> = m.tempos.iter().map(|&(_, us)| 60e6 / us as f64).collect();
        let bad: Vec<f64> = bpms.iter().copied().filter(|b| (b - b.round()).abs() > 0.01 || *b < 1.0 || *b > 1023.0).collect();
        let shown = bpms.iter().map(|b| format!("{}", (b * 100.0).round() / 100.0)).collect::<Vec<_>>();
        let mut shown_u: Vec<String> = Vec::new();
        for s in shown {
            if !shown_u.contains(&s) {
                shown_u.push(s);
            }
        }
        checks.push((
            Some(bad.is_empty()),
            if bad.is_empty() {
                format!("Tempo: {} BPM", shown_u.join(", "))
            } else {
                format!("Tempo {} BPM: the game takes whole numbers from 1 to 1023", (bad[0] * 100.0).round() / 100.0)
            },
        ));
    }
    {
        let off = m.evs.iter().filter(|e| matches!(e.bytes[0] & 0xF0, 0x80 | 0x90) && (e.tick * 48) % m.ppq != 0).count();
        checks.push((
            if off == 0 { Some(true) } else { None },
            if off == 0 {
                "Timing: every note on the game's grid".into()
            } else {
                format!("Timing: {} note starts/ends move a hair (the game has 48 steps per beat)", off)
            },
        ));
    }
    checks.push((
        Some(no_sound == 0),
        if no_sound == 0 {
            if ntracks == 1 { "Sounds: the track has a game sound".to_string() } else { format!("Sounds: all {} tracks have a game sound", ntracks) }
        } else {
            format!("Sounds: {} track{} without a game sound: pick one below", no_sound, if no_sound == 1 { "" } else { "s" })
        },
    ));
    if song_idx.is_some() {
        checks.push((
            Some(foreign == 0),
            if foreign == 0 {
                "Sounds are in the song's own sound bank".into()
            } else {
                format!("{} track{} use another song's sound (needs extra memory)", foreign, if foreign == 1 { "" } else { "s" })
            },
        ));
    }
    {
        let allowed = [0u8, 1, 6, 7, 10, 11, 32, 38, 100, 101, 111, 120, 121, 123];
        let mut odd: Vec<String> = Vec::new();
        for e in &m.evs {
            let st = e.bytes[0] & 0xF0;
            let what = match st {
                0xB0 if !allowed.contains(&e.bytes[1]) => Some(cc_name(e.bytes[1])),
                0xD0 | 0xA0 => Some("aftertouch".to_string()),
                _ => None,
            };
            if let Some(w) = what {
                if !odd.contains(&w) {
                    odd.push(w);
                }
            }
        }
        checks.push((
            Some(odd.is_empty()),
            if odd.is_empty() {
                "Effects: only volume, pan, bend and vibrato".into()
            } else {
                format!("Not in the game (left out): {}", odd.join(", "))
            },
        ));
    }
    if let Some(si) = song_idx {
        let mine: Vec<Vec<(i64, i64)>> = (0..ntracks)
            .map(|ti| {
                let mut held: HashMap<u8, Vec<i64>> = HashMap::new();
                let mut v = Vec::new();
                for e in m.evs.iter().filter(|e| e.track == ti) {
                    let st = e.bytes[0] & 0xF0;
                    if st == 0x90 && e.bytes[2] > 0 {
                        held.entry(e.bytes[1]).or_default().push(to48(e.tick));
                    } else if st == 0x80 || st == 0x90 {
                        if let Some(t0) = held.get_mut(&e.bytes[1]).and_then(|h| if h.is_empty() { None } else { Some(h.remove(0)) }) {
                            v.push((t0, to48(e.tick) - t0));
                        }
                    }
                }
                v.sort();
                v
            })
            .collect();
        let theirs: Vec<Vec<(i64, i64)>> =
            d.songs[si].tracks.iter().map(|t| t.notes.iter().map(|n| (n.tick as i64, n.dur as i64)).collect()).collect();
        let (a, z) = (sseq_estimate(&mine), sseq_estimate(&theirs).max(1));
        let pct = a * 100 / z;
        checks.push((Some(pct <= 125), format!("Size: about {} % of the song it replaces", pct)));
    }
    checks.push(match lp {
        Some((a, z)) => (
            Some(true),
            format!(
                "Loop: bar {} to {}",
                (a / m.bar).floor() as i64 + 1,
                if (z - end_beats).abs() < 1e-6 { "the end".to_string() } else { format!("the end of bar {}", (z / m.bar).round() as i64) }
            ),
        ),
        None => (Some(false), "No loop set: the game needs to know where to jump back to".into()),
    });

    // the timeline: with a loop, the song to the loop's end and then the loop once more (as the game goes on)
    let lp_ticks = lp.map(|(a, z)| ((a * m.ppq as f64).round() as u64, (z * m.ppq as f64).round() as u64));
    let ev_sec: Vec<f64> = m.evs.iter().map(|e| seconds_at(e.tick, &m.tempos, m.ppq)).collect();
    // (seconds, event index, pass)
    let mut timeline: Vec<(f64, usize, u8)> = Vec::new();
    let mut seam = None;
    match lp_ticks {
        Some((a, z)) => {
            let (sa, sz) = (seconds_at(a, &m.tempos, m.ppq), seconds_at(z, &m.tempos, m.ppq));
            seam = Some(sz);
            for (i, e) in m.evs.iter().enumerate() {
                if e.tick < z {
                    timeline.push((ev_sec[i], i, 0));
                }
            }
            for (i, e) in m.evs.iter().enumerate() {
                if e.tick >= a && e.tick < z {
                    timeline.push((sz + ev_sec[i] - sa, i, 1));
                }
            }
        }
        None => {
            for i in 0..m.evs.len() {
                timeline.push((ev_sec[i], i, 0));
            }
        }
    }
    timeline.sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap().then(x.1.cmp(&y.1)));
    let last = timeline.last().map(|t| t.0).unwrap_or(0.0);
    let total = (((last + 2.0).min(max_seconds as f64)) * rate) as usize;
    let out = &mut *std::ptr::addr_of_mut!(OUT);
    out.clear();
    out.resize(total * 2, 0.0);
    let (mut l, mut r) = (vec![0f32; 256], vec![0f32; 256]);
    let seam_sample = seam.map(|s| (s * rate) as usize);
    let loop_start_sec = lp_ticks.map(|(a, _)| seconds_at(a, &m.tempos, m.ppq)).unwrap_or(0.0);
    // the file tick at a sample (for the song's controls), the loop folded back
    let tick_at = |sample: usize| -> i64 {
        let mut sec = sample as f64 / rate;
        if let Some(ss) = seam_sample {
            if sample >= ss {
                sec = sec - ss as f64 / rate + loop_start_sec;
            }
        }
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
    let mut jumped = false;
    while at < total {
        if let Some(ss) = seam_sample {
            if !jumped && at >= ss {
                // the jump back: what still sounds is let go, as the game's tracks jump together
                for part in parts.iter_mut() {
                    part.engine.all_off();
                }
                jumped = true;
            }
        }
        while ei < timeline.len() && (timeline[ei].0 * rate) as usize <= at {
            let e = &m.evs[timeline[ei].1];
            let part = &mut parts[e.track];
            let st = e.bytes[0] & 0xF0;
            let stick = to48(e.tick) + offset;
            match (st, &part.plays, song_idx) {
                (0x90, plays, si) if e.bytes[2] > 0 => {
                    let (key, vel) = (e.bytes[1], e.bytes[2]);
                    match (plays, si) {
                        (Plays::Track(t), Some(si)) => {
                            let sg = &d.songs[si];
                            let t = (*t).min(sg.tracks.len() - 1);
                            part.engine.note_on(0, key, vel, sg.bank, sg.tracks[t].program_at(stick));
                        }
                        (Plays::Whole, Some(si)) => {
                            let sg = &d.songs[si];
                            let (t, until) = shared::route_note(
                                &d,
                                si,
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
                        (Plays::Sound(bk, pg), _) => {
                            part.engine.note_on(0, key, vel, *bk, *pg);
                        }
                        _ => {}
                    }
                }
                (0x80 | 0x90, Plays::Whole, _) => part.engine.note_off_any(e.bytes[1], stick),
                (0x80 | 0x90, _, _) => part.engine.note_off(0, e.bytes[1]),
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
        let mut next = if ei < timeline.len() { ((timeline[ei].0 * rate) as usize).max(at + 1) } else { total };
        if let Some(ss) = seam_sample {
            if !jumped && ss > at {
                next = next.min(ss);
            }
        }
        let span = (next - at).min(256).min(total - at);
        // the song's own volume/pan/bend where the file has none
        if let Some(si) = song_idx {
            let now = tick_at(at) + offset;
            let sg = &d.songs[si];
            for part in parts.iter_mut() {
                match part.plays {
                    Plays::Track(t) => {
                        let t = t.min(sg.tracks.len() - 1);
                        song_controls(&mut part.engine, 0, &sg.tracks[t], now, part.own_controls)
                    }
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
    let fmt_f = |x: f64| format!("{}", (x * 1000.0).round() / 1000.0);
    let i = &mut *std::ptr::addr_of_mut!(INFO);
    *i = format!(
        "{{\"song\":{},\"song_tracks\":[{}],\"matched\":{},\"offset\":{},\"bar\":{},\"end\":{},\"seam\":{},\"loop\":{},\"suggest\":{},\"tracks\":[{}],\"checks\":[{}],\"programs\":[{}]}}",
        song_idx.map(|si| json_str(&d.songs[si].title)).unwrap_or_else(|| "null".into()),
        song_idx
            .map(|si| {
                let sg = &d.songs[si];
                sg.tracks.iter().map(|t| json_str(&prog_name(sg.bank, t.main_program))).collect::<Vec<_>>().join(",")
            })
            .unwrap_or_default(),
        matched_song,
        offset,
        fmt_f(m.bar),
        fmt_f(end_beats),
        seam.map(fmt_f).unwrap_or_else(|| "null".into()),
        lp.map(|(a, z)| format!("[{},{}]", fmt_f(a), fmt_f(z))).unwrap_or_else(|| "null".into()),
        suggest
            .map(|(a, z, why)| format!("{{\"start\":{},\"end\":{},\"from\":{}}}", fmt_f(a), fmt_f(z), json_str(why)))
            .unwrap_or_else(|| "null".into()),
        info.join(","),
        checks
            .iter()
            .map(|(ok, t)| format!("{{\"ok\":{},\"text\":{}}}", ok.map(|b| b.to_string()).unwrap_or_else(|| "null".into()), json_str(t)))
            .collect::<Vec<_>>()
            .join(","),
        programs.iter().map(|(bk, pg, nm)| format!("[{},{},{}]", bk, pg, json_str(nm))).collect::<Vec<_>>().join(",")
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
