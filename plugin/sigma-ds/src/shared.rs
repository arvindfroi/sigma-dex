//! What all the plugin's instances in a DAW share: who is playing what, which game song it is, and the checklist.
//! A small background thread looks at the notes every half second and asks "is this <song>?".

use crate::data::{self, Data};
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

pub const TICKS_PER_BEAT: f64 = 48.0;
const LOG_CAP: usize = 2048;

/// One instance (one DAW track).
pub struct Handle {
    pub id: u64,
    /// recent notes this track played: (beat position in the DAW, key)
    pub log: Mutex<Vec<(f64, u8)>>,
    pub log_count: AtomicU64,
    pub voices: AtomicUsize,
    /// which track of the confirmed song this is: (song index, track index, offset in ticks), or none
    pub assigned: Mutex<Option<(usize, usize, i64)>>,
    /// what the instance keeps in the DAW project (written here, saved with the project)
    pub saved: Arc<parking_lot::RwLock<Saved>>,
    /// a sound picked by hand: bank << 16 | program, u32::MAX = none
    pub manual: AtomicU32,
    /// the sound playing now, for the window: bank << 16 | program, u32::MAX = none yet
    pub sounding: AtomicU32,
    pub last_active: Mutex<Instant>,
}

impl Handle {
    pub fn manual(&self) -> Option<(u16, u16)> {
        let v = self.manual.load(Ordering::Relaxed);
        (v != u32::MAX).then(|| ((v >> 16) as u16, (v & 0xFFFF) as u16))
    }
}

#[derive(Clone, Copy, PartialEq)]
pub struct Candidate {
    pub song: usize,
    pub offset: i64,
    pub votes: usize,
    pub heard: usize,
}

#[derive(Default)]
pub struct Transport {
    pub playing: bool,
    pub tempo: f64,
    pub loop_beats: Option<(f64, f64)>,
    pub pos_beats: f64,
}

pub struct Shared {
    pub handles: Vec<Arc<Handle>>,
    pub candidate: Option<Candidate>,
    pub confirmed: Option<(usize, i64)>,
    pub rejected: HashSet<usize>,
    pub transport: Transport,
    pub peak_voices: usize,
    pub no_effects: bool,
    /// notes heard in one pass, per (tick, key) once: for the size estimate
    pub heard_notes: usize,
}

static NEXT_ID: AtomicU64 = AtomicU64::new(1);
static SHARED: OnceLock<Mutex<Shared>> = OnceLock::new();
/// The background thread, and the flag that stops it. It must be gone before the DAW unloads the plugin's library
/// (FL on Windows frees the DLL when the last instance closes): a thread left sleeping in unloaded code would crash it.
static BRAIN_THREAD: Mutex<Option<std::thread::JoinHandle<()>>> = parking_lot::const_mutex(None);
static STOP: AtomicBool = AtomicBool::new(false);
pub static GENERATION: AtomicI64 = AtomicI64::new(0);

pub fn shared() -> &'static Mutex<Shared> {
    SHARED.get_or_init(|| {
        Mutex::new(Shared {
            handles: Vec::new(),
            candidate: None,
            confirmed: None,
            rejected: HashSet::new(),
            transport: Transport::default(),
            peak_voices: 0,
            no_effects: false,
            heard_notes: 0,
        })
    })
}

/// Kept in the DAW project, so a reopened project has its sounds at once.
#[derive(serde::Serialize, serde::Deserialize, Default, Clone)]
pub struct Saved {
    pub song_seq: Option<u16>,
    pub offset: i64,
    pub track_number: Option<u8>,
    pub manual: Option<(u16, u16)>,
}

pub fn register(saved: Arc<parking_lot::RwLock<Saved>>) -> Arc<Handle> {
    let h = Arc::new(Handle {
        saved,
        id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
        log: Mutex::new(Vec::with_capacity(LOG_CAP)),
        log_count: AtomicU64::new(0),
        voices: AtomicUsize::new(0),
        assigned: Mutex::new(None),
        manual: AtomicU32::new(u32::MAX),
        sounding: AtomicU32::new(u32::MAX),
        last_active: Mutex::new(Instant::now()),
    });
    shared().lock().handles.push(h.clone());
    let mut t = BRAIN_THREAD.lock();
    if t.is_none() {
        STOP.store(false, Ordering::SeqCst);
        *t = std::thread::Builder::new().name("sigma-ds-brain".into()).spawn(brain).ok();
    }
    h
}

/// An instance closed. The last one stops the background thread and waits for it, and forgets the song (a new
/// project starts fresh).
pub fn unregister(id: u64) {
    let last = {
        let mut s = shared().lock();
        s.handles.retain(|h| h.id != id);
        if s.handles.is_empty() {
            s.candidate = None;
            s.confirmed = None;
            s.rejected.clear();
            s.peak_voices = 0;
            s.heard_notes = 0;
        }
        s.handles.is_empty()
    };
    if last {
        let t = BRAIN_THREAD.lock().take();
        if let Some(t) = t {
            STOP.store(true, Ordering::SeqCst);
            let _ = t.join();
        }
    }
}

/// called from the audio thread: never blocks (a busy log just misses the note)
pub fn log_note(h: &Handle, beat: f64, key: u8) {
    if let Some(mut log) = h.log.try_lock() {
        if log.len() >= LOG_CAP {
            log.drain(..LOG_CAP / 2);
        }
        log.push((beat, key));
        h.log_count.fetch_add(1, Ordering::Relaxed);
    }
}

pub fn confirm(yes: bool) {
    let mut s = shared().lock();
    if let Some(c) = s.candidate {
        if yes {
            s.confirmed = Some((c.song, c.offset));
            GENERATION.fetch_add(1, Ordering::Relaxed);
        } else {
            s.rejected.insert(c.song);
            s.candidate = None;
        }
    }
}

pub fn forget_song() {
    let mut s = shared().lock();
    s.confirmed = None;
    s.candidate = None;
    s.rejected.clear();
    for h in &s.handles {
        *h.assigned.lock() = None;
        let mut sv = h.saved.write();
        sv.song_seq = None;
        sv.track_number = None;
    }
    GENERATION.fetch_add(1, Ordering::Relaxed);
}

/// every song note by key: (song, track, tick)
pub struct Index {
    by_key: Vec<Vec<(u16, u8, u32)>>,
}

pub fn build_index(d: &Data) -> Index {
    let mut by_key = vec![Vec::new(); 128];
    for (s, song) in d.songs.iter().enumerate() {
        // each (tick, key) once per song, so a note heard gives one vote however many tracks double it
        let mut seen = HashSet::new();
        for (t, tr) in song.tracks.iter().enumerate() {
            for n in &tr.notes {
                if seen.insert((n.tick, n.key)) {
                    by_key[n.key as usize & 127].push((s as u16, t as u8, n.tick));
                }
            }
        }
    }
    Index { by_key }
}

/// The best song for the notes heard: votes for (song, offset) by every note's key; the offset is song tick minus
/// DAW tick, so a clip may sit anywhere in the DAW.
pub fn recognise(ix: &Index, heard: &[(i64, u8)], skip: &HashSet<usize>, only: Option<usize>) -> Option<Candidate> {
    if heard.len() < 16 {
        return None;
    }
    let mut votes: HashMap<(u16, i64), u32> = HashMap::new();
    for &(tick, key) in heard {
        for &(s, _, st) in &ix.by_key[key as usize & 127] {
            if only.is_some_and(|o| o != s as usize) {
                continue;
            }
            *votes.entry((s, st as i64 - tick)).or_insert(0) += 1;
        }
    }
    let mut best: HashMap<u16, (u32, i64)> = HashMap::new();
    for (&(s, off), &n) in &votes {
        let e = best.entry(s).or_insert((0, 0));
        if n > e.0 || (n == e.0 && off.abs() < e.1.abs()) {
            *e = (n, off);
        }
    }
    let mut ranked: Vec<(u32, u16, i64)> =
        best.into_iter().filter(|(s, _)| !skip.contains(&(*s as usize))).map(|(s, (n, off))| (n, s, off)).collect();
    // most votes first; a tie goes to the lower sequence number (the normal song before its variants)
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    let (n, s, off) = *ranked.first()?;
    // at least 16 notes, and 60 % of what was heard, so a new song of one's own is not taken for a game song
    let need = (heard.len() as f64 * 0.6).max(16.0) as u32;
    if n < need {
        return None;
    }
    // and the notes that fit must be a melody, not only a beat: at least 8 different keys (a kick/snare/hi-hat loop
    // fits half the battle songs)
    let mut keys = HashSet::new();
    for &(tick, key) in heard {
        if ix.by_key[key as usize & 127].iter().any(|&(ss, _, st)| ss == s && st as i64 - tick == off) {
            keys.insert(key);
        }
    }
    if keys.len() < 8 {
        return None;
    }
    Some(Candidate { song: s as usize, offset: off, votes: n as usize, heard: heard.len() })
}

/// which track of `song` a set of notes is: the track with the most notes at (tick + offset, key)
pub fn which_track(d: &Data, song: usize, offset: i64, notes: &[(i64, u8)], sets: &[HashSet<(i64, u8)>]) -> Option<usize> {
    let _ = d;
    let _ = song;
    let mut best = (0usize, None);
    for (t, set) in sets.iter().enumerate() {
        let hits = notes.iter().filter(|&&(tick, key)| set.contains(&(tick + offset, key))).count();
        if hits > best.0 {
            best = (hits, Some(t));
        }
    }
    if best.0 >= 2 { best.1 } else { None }
}

fn brain() {
    let Some(d) = data::get() else {
        // no data file: nothing to recognise; wait to be stopped
        while !STOP.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(50));
        }
        return;
    };
    let ix = build_index(&d);
    let mut seen: HashMap<u64, u64> = HashMap::new();
    let mut track_sets: Option<(usize, Vec<HashSet<(i64, u8)>>)> = None;
    let mut last_full = Instant::now() - Duration::from_secs(10);
    loop {
        for _ in 0..10 {
            std::thread::sleep(Duration::from_millis(50));
            if STOP.load(Ordering::SeqCst) {
                return;
            }
        }
        let handles: Vec<Arc<Handle>> = shared().lock().handles.clone();
        // anything new since last time?
        let mut changed = false;
        for h in &handles {
            let c = h.log_count.load(Ordering::Relaxed);
            if seen.insert(h.id, c) != Some(c) {
                changed = true;
            }
        }
        let gen_now = GENERATION.load(Ordering::Relaxed);
        if !changed && seen.get(&0) == Some(&(gen_now as u64)) {
            continue;
        }
        seen.insert(0, gen_now as u64);
        let logs: Vec<(Arc<Handle>, Vec<(i64, u8)>)> = handles
            .iter()
            .map(|h| {
                let l = h.log.lock();
                (h.clone(), l.iter().map(|&(b, k)| ((b * TICKS_PER_BEAT).round() as i64, k)).collect())
            })
            .collect();
        let mut pooled: Vec<(i64, u8)> = logs.iter().flat_map(|(_, l)| l.iter().copied()).collect();
        pooled.sort();
        pooled.dedup();
        let heard_notes = pooled.len();
        if pooled.len() > 200 {
            pooled = pooled[pooled.len() - 200..].to_vec();
        }
        let (confirmed, rejected) = {
            let s = shared().lock();
            (s.confirmed, s.rejected.clone())
        };
        match confirmed {
            None => {
                // a question already up only needs a fresh look now and then
                if shared().lock().candidate.is_some() && last_full.elapsed() < Duration::from_secs(3) {
                    continue;
                }
                last_full = Instant::now();
                let c = recognise(&ix, &pooled, &rejected, None);
                let mut s = shared().lock();
                s.heard_notes = heard_notes;
                if s.confirmed.is_none() {
                    s.candidate = c;
                }
            }
            Some((song, offset)) => {
                // the clip may have moved: follow the best offset for the confirmed song
                let offset = match recognise(&ix, &pooled, &HashSet::new(), Some(song)) {
                    Some(c) if c.song == song => c.offset,
                    _ => offset,
                };
                if track_sets.as_ref().map(|t| t.0) != Some(song) {
                    let sets = d.songs[song]
                        .tracks
                        .iter()
                        .map(|t| t.notes.iter().map(|n| (n.tick as i64, n.key)).collect())
                        .collect();
                    track_sets = Some((song, sets));
                }
                let sets = &track_sets.as_ref().unwrap().1;
                for (h, l) in &logs {
                    if h.manual().is_some() {
                        continue;
                    }
                    let t = which_track(&d, song, offset, l, sets);
                    if let Some(t) = t {
                        *h.assigned.lock() = Some((song, t, offset));
                        let mut sv = h.saved.write();
                        sv.song_seq = Some(d.songs[song].seq);
                        sv.offset = offset;
                        sv.track_number = Some(d.songs[song].tracks[t].number);
                    }
                }
                let mut s = shared().lock();
                s.heard_notes = heard_notes;
                if let Some(c) = s.confirmed.as_mut() {
                    c.1 = offset;
                }
            }
        }
    }
}

/// The checklist, worked out for the window.
pub struct Check {
    pub ok: Option<bool>,
    pub text: String,
}

pub fn checklist(d: &Data) -> Vec<Check> {
    let s = shared().lock();
    let mut out = Vec::new();
    let active: Vec<&Arc<Handle>> = s.handles.iter().filter(|h| h.log_count.load(Ordering::Relaxed) > 0).collect();
    let song = s.confirmed.map(|c| &d.songs[c.0]);
    out.push(match song {
        Some(sg) => Check { ok: Some(true), text: format!("Sang: {} (erstatter {})", sg.title, sg.name) },
        None => Check { ok: Some(false), text: "Sangen er ikke valgt ennå (trykk play)".into() },
    });
    let without: usize = active
        .iter()
        .filter(|h| h.manual().is_none() && h.assigned.lock().is_none())
        .count();
    out.push(Check {
        ok: Some(without == 0 && !active.is_empty()),
        text: if active.is_empty() {
            "Ingen spor har spilt ennå".into()
        } else if without == 0 {
            format!("Alle {} spor har en lyd fra spillet", active.len())
        } else {
            format!("{} av {} spor mangler lyd", without, active.len())
        },
    });
    out.push(Check {
        ok: Some(active.len() <= 16),
        text: format!("Spor: {} av høyst 16", active.len()),
    });
    let peak = s.peak_voices;
    out.push(Check {
        ok: Some(peak <= 16),
        text: if peak > 12 && peak <= 16 {
            format!("Toner samtidig: {} av 16 (lite plass til lydeffekter)", peak)
        } else {
            format!("Toner samtidig: {} av 16", peak)
        },
    });
    let tempo = s.transport.tempo;
    out.push(Check {
        ok: Some(tempo >= 1.0 && tempo <= 1023.0),
        text: if tempo.fract().abs() > 1e-6 {
            format!("Tempo {:.2} BPM (spillet bruker hele tall: {})", tempo, tempo.round())
        } else {
            format!("Tempo {} BPM", tempo.round())
        },
    });
    out.push(match s.transport.loop_beats {
        Some((a, b)) if b > a => Check {
            ok: Some(true),
            text: format!("Løkke: takt {} til {}", (a / 4.0).floor() as i64 + 1, (b / 4.0).ceil() as i64 + 1),
        },
        _ => Check { ok: Some(false), text: "Løkke ikke satt (marker løkka med loop-området i DAW-en)".into() },
    });
    if let Some(sg) = song {
        let notes: usize = sg.tracks.iter().map(|t| t.notes.len()).sum();
        let est = if notes > 0 { s.heard_notes as f64 * sg.bytes as f64 / notes as f64 } else { 0.0 };
        out.push(Check {
            ok: Some(est <= sg.bytes as f64 * 1.0001),
            text: format!("Størrelse: ca. {:.0} av {} byte", est, sg.bytes),
        });
        let mut foreign = 0;
        for h in &active {
            let v = h.sounding.load(Ordering::Relaxed);
            if v != u32::MAX {
                let bank = (v >> 16) as u16;
                if bank != 700 && bank != sg.bank {
                    foreign += 1;
                }
            }
        }
        out.push(Check {
            ok: Some(foreign == 0),
            text: if foreign == 0 {
                "Alle lyder finnes i sangens lydbank".into()
            } else {
                format!("{} spor bruker lyd fra en annen bank (koster minne)", foreign)
            },
        });
    }
    out.push(Check {
        ok: Some(s.no_effects),
        text: "Ingen effekter (reverb, EQ ...) etter pluginen".into(),
    });
    out
}
