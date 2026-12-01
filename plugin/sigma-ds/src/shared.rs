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
    /// which track of the confirmed song this is (or the whole song), or none
    pub assigned: Mutex<Option<Assign>>,
    /// how many of the song's tracks this instance plays (1, or more for a whole song on one DAW track)
    pub tracks_played: AtomicUsize,
    /// the hidden ID read at the start of the MIDI (see decode_id), packed by pack_id; u64::MAX = none
    pub id_assign: AtomicU64,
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

/// What an instance plays of the confirmed song: one track, or every track (a whole song's MIDI on one DAW track,
/// each note then played with the sound of the track it belongs to).
#[derive(Clone)]
pub struct Assign {
    pub song: usize,
    pub track: Option<usize>,
    pub offset: i64,
    /// for a whole song: where each (tick, key) of the song is
    pub map: Option<Arc<SongMap>>,
    /// for a whole song: the producer's changed notes (song tick, key) -> the track of the game note they replace
    pub edits: Option<Arc<HashMap<(i64, u8), u8>>>,
}

impl Assign {
    /// the same assignment as far as the audio thread cares (same maps too)
    pub fn same(&self, o: &Assign) -> bool {
        self.song == o.song
            && self.track == o.track
            && self.offset == o.offset
            && match (&self.edits, &o.edits) {
                (Some(a), Some(b)) => Arc::ptr_eq(a, b),
                (None, None) => true,
                _ => false,
            }
    }
}

/// The producer's changed notes in a whole song: each note heard that the game song doesn't have is paired with a
/// game note near it that was NOT heard (the note it replaced: moved up/down or in time), cheapest pairs first; it
/// then plays with that note's track. (After one play-through every changed note knows its track.)
pub fn edit_map(d: &Data, song: usize, map: &SongMap, heard: &[(i64, u8)]) -> HashMap<(i64, u8), u8> {
    let heard_set: HashSet<(i64, u8)> = heard.iter().copied().collect();
    let in_song = |t: i64, k: u8| (-3..=3).any(|dt| t + dt >= 0 && map.at.contains_key(&((t + dt) as u32, k)));
    let was_heard = |t: i64, k: u8| (-3..=3).any(|dt| heard_set.contains(&(t + dt, k)));
    let sg = &d.songs[song];
    let mut pairs: Vec<(u32, (i64, u8), (usize, usize))> = Vec::new();
    for &(t, k) in heard {
        if in_song(t, k) {
            continue;
        }
        for (ti, tr) in sg.tracks.iter().enumerate() {
            let lo = tr.notes.partition_point(|n| (n.tick as i64) < t - 96);
            for (ni, n) in tr.notes[lo..].iter().enumerate().take_while(|(_, n)| (n.tick as i64) <= t + 96) {
                if was_heard(n.tick as i64, n.key) {
                    continue;
                }
                // a semitone costs like a 32nd note: changed notes are mostly moved in pitch, not in time
                let cost = (n.key as i64 - k as i64).unsigned_abs() as u32 * 6 + (n.tick as i64 - t).unsigned_abs() as u32;
                pairs.push((cost, (t, k), (ti, lo + ni)));
            }
        }
    }
    pairs.sort();
    let mut out = HashMap::new();
    let mut used = HashSet::new();
    for (_, heard_note, original) in pairs {
        if out.contains_key(&heard_note) || used.contains(&original) {
            continue;
        }
        used.insert(original);
        out.insert(heard_note, original.0 as u8);
    }
    out
}

/// Every note of a song by (tick, key): the tracks that play it.
pub struct SongMap {
    pub at: HashMap<(u32, u8), Vec<u8>>,
}

static MAPS: Mutex<Vec<(usize, Arc<SongMap>)>> = parking_lot::const_mutex(Vec::new());

/// The song's note map, built once and kept (so the audio thread never frees one).
pub fn song_map(d: &Data, song: usize) -> Arc<SongMap> {
    let mut maps = MAPS.lock();
    if let Some((_, m)) = maps.iter().find(|(s, _)| *s == song) {
        return m.clone();
    }
    let mut at: HashMap<(u32, u8), Vec<u8>> = HashMap::new();
    for (ti, tr) in d.songs[song].tracks.iter().enumerate() {
        for n in &tr.notes {
            at.entry((n.tick, n.key)).or_default().push(ti as u8);
        }
    }
    let m = Arc::new(SongMap { at });
    maps.push((song, m.clone()));
    m
}

/// The keys of the hidden ID (sseq_to_midi.py id_notes): no game song plays keys 0-15.
pub const ID_KEYS: u8 = 16;

/// The hidden ID at the start of every track of the website's MIDI files: four tiny notes on four ticks in a row,
/// keys 0-15: the track's place in the song, then the song's sequence number in three 4-bit pieces. A whole song on one
/// DAW track brings every track's ID at once (many keys on the first tick). `notes` = (when, key) in any order, where
/// "when" only has to keep the order (ticks, or samples: a tempo change inside the first ticks must not matter).
/// Returns (song index, the tracks as a bit mask).
pub fn decode_id(d: &Data, notes: &[(i64, u8)]) -> Option<(usize, u16)> {
    // the first four moments at which ID notes came
    let mut when = [i64::MAX; 4];
    for &(t, _) in notes {
        if when.contains(&t) {
            continue;
        }
        if let Some(i) = when.iter().position(|&w| t < w) {
            when.copy_within(i..3, i + 1);
            when[i] = t;
        }
    }
    if when[3] == i64::MAX {
        return None;
    }
    let at = |i: usize| notes.iter().filter(move |n| n.0 == when[i]).map(|n| n.1);
    let mut mask = 0u16;
    for k in at(0) {
        mask |= 1 << (k & 15);
    }
    let mut parts = [0u16; 3];
    for (i, p) in parts.iter_mut().enumerate() {
        let mut it = at(i + 1);
        let first = it.next()?;
        if it.any(|k| k != first) {
            return None;
        }
        *p = first as u16 & 15;
    }
    let seq = (parts[0] << 8) | (parts[1] << 4) | parts[2];
    let song = d.songs.iter().position(|s| s.seq == seq)?;
    let n = d.songs[song].tracks.len().min(16);
    if mask == 0 || (mask as u32) >> n != 0 {
        return None;
    }
    Some((song, mask))
}

/// (song index, track mask, offset song tick - DAW tick) in one atomic word
pub fn pack_id(song: usize, mask: u16, offset: i64) -> u64 {
    ((song as u64 & 0xFFFF) << 48) | ((mask as u64) << 32) | (offset as i32 as u32 as u64)
}

pub fn unpack_id(v: u64) -> Option<(usize, u16, i64)> {
    (v != u64::MAX).then(|| ((v >> 48) as usize, (v >> 32) as u16, v as u32 as i32 as i64))
}

/// Notes just given a track, so a note doubled in two tracks (same tick and key) goes to both, one each.
#[derive(Clone, Copy)]
pub struct Recent {
    items: [(i64, u8, u8); 32],
    next: usize,
}

impl Default for Recent {
    fn default() -> Self {
        Recent { items: [(i64::MIN, 0, 0); 32], next: 0 }
    }
}

impl Recent {
    fn used(&self, tick: i64, key: u8, track: u8) -> bool {
        self.items.iter().any(|&(t, k, tr)| k == key && tr == track && (t - tick).abs() <= 3)
    }
    fn push(&mut self, tick: i64, key: u8, track: u8) {
        self.items[self.next] = (tick, key, track);
        self.next = (self.next + 1) % self.items.len();
    }
}

/// Which track of the song a note heard at song tick `tick` belongs to: the track that has this note (near this tick),
/// else the track with the nearest note (an edited or new note: within two beats, a semitone weighs like a 16th),
/// else `fallback`. Allocation-free: called from the audio thread.
#[allow(clippy::too_many_arguments)]
pub fn route_note(
    d: &Data,
    song: usize,
    edits: Option<&HashMap<(i64, u8), u8>>,
    tick: i64,
    key: u8,
    recent: &mut Recent,
    fallback: usize,
) -> (usize, i64) {
    let sg = &d.songs[song];
    for dt in [0i64, -1, 1, -2, 2, -3, 3] {
        let t = tick + dt;
        if t < 0 || t > u32::MAX as i64 {
            continue;
        }
        // the tracks that play this key at this tick, in track order (no allocation: a fixed list)
        let mut list = [0u8; 16];
        let mut n = 0usize;
        for (ti, tr) in sg.tracks.iter().enumerate().take(16) {
            let i = tr.notes.partition_point(|x| (x.tick as i64) < t);
            if tr.notes[i..].iter().take_while(|x| x.tick as i64 == t).any(|x| x.key == key) {
                list[n] = ti as u8;
                n += 1;
            }
        }
        if n > 0 {
            let pick = list[..n].iter().copied().find(|&tr| !recent.used(t, key, tr)).unwrap_or(list[0]);
            recent.push(t, key, pick);
            return (pick as usize, note_end(sg, pick as usize, t, key, tick));
        }
    }
    if let Some(e) = edits {
        for dt in [0i64, -1, 1, -2, 2, -3, 3] {
            if let Some(&t) = e.get(&(tick + dt, key)) {
                if (t as usize) < sg.tracks.len() {
                    return (t as usize, -1);
                }
            }
        }
    }
    let mut best = (f64::MAX, fallback);
    for (ti, tr) in sg.tracks.iter().enumerate() {
        let lo = tr.notes.partition_point(|n| (n.tick as i64) < tick - 96);
        for n in tr.notes[lo..].iter().take_while(|n| (n.tick as i64) <= tick + 96) {
            let cost = (n.tick as i64 - tick).abs() as f64 / 12.0 + (n.key as i64 - key as i64).abs() as f64;
            if cost < best.0 {
                best = (cost, ti);
            }
        }
    }
    (best.1, -1)
}

/// where the game's note (track `t`, at song tick `at`, key) ends, moved to where it was heard (`heard`)
fn note_end(sg: &data::Song, t: usize, at: i64, key: u8, heard: i64) -> i64 {
    let tr = &sg.tracks[t];
    let i = tr.notes.partition_point(|n| (n.tick as i64) < at);
    tr.notes[i..]
        .iter()
        .take_while(|n| n.tick as i64 == at)
        .find(|n| n.key == key)
        .map(|n| heard + n.dur as i64)
        .unwrap_or(-1)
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
    /// this DAW track plays the whole song (every track's notes)
    #[serde(default)]
    pub whole: bool,
}

pub fn register(saved: Arc<parking_lot::RwLock<Saved>>) -> Arc<Handle> {
    let h = Arc::new(Handle {
        saved,
        id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
        log: Mutex::new(Vec::with_capacity(LOG_CAP)),
        log_count: AtomicU64::new(0),
        voices: AtomicUsize::new(0),
        assigned: Mutex::new(None),
        tracks_played: AtomicUsize::new(1),
        id_assign: AtomicU64::new(u64::MAX),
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
        h.id_assign.store(u64::MAX, Ordering::Relaxed);
        let mut sv = h.saved.write();
        sv.song_seq = None;
        sv.track_number = None;
        sv.whole = false;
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
    recognise_share(ix, heard, skip, only, 0.6)
}

/// `recognise` with the share of the heard notes the best song must hold (the plugin asks 60 %; the website's upload,
/// where the person confirms the song, takes a remix that keeps 30 %).
pub fn recognise_share(ix: &Index, heard: &[(i64, u8)], skip: &HashSet<usize>, only: Option<usize>, share: f64) -> Option<Candidate> {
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
    let need = (heard.len() as f64 * share).max(16.0) as u32;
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

/// What a set of notes is of `song`: one track, or the whole song (`Some(None)`: a DAW put a whole song's MIDI on one
/// track), or not known yet (`None`). Also returns how many tracks the notes touch.
/// One track = the track with the most fitting notes, unless the notes left over are another track's notes heard almost
/// in full over the same stretch (a track that is really there, not a few new notes that happen to hit it).
pub fn which_track(song: &data::Song, notes: &[(i64, u8)], offset: i64, sets: &[HashSet<(i64, u8)>]) -> (Option<Option<usize>>, usize) {
    let mut seen = HashSet::new();
    let mut fits: Vec<(i64, Vec<usize>)> = Vec::new();
    let mut hits = vec![0usize; sets.len()];
    let (mut lo, mut hi) = (i64::MAX, i64::MIN);
    for &(tick, key) in notes {
        if !seen.insert((tick, key)) {
            continue;
        }
        lo = lo.min(tick + offset);
        hi = hi.max(tick + offset);
        let ts: Vec<usize> = (0..sets.len()).filter(|&t| sets[t].contains(&(tick + offset, key))).collect();
        for &t in &ts {
            hits[t] += 1;
        }
        if !ts.is_empty() {
            fits.push((tick + offset, ts));
        }
    }
    let touched = hits.iter().filter(|&&h| h > 0).count();
    let matched = fits.len();
    if matched < 2 {
        return (None, touched);
    }
    // the track's notes over the stretch heard
    let in_window = |t: usize| {
        let tr = &song.tracks[t];
        let a = tr.notes.partition_point(|n| (n.tick as i64) < lo);
        let b = tr.notes.partition_point(|n| (n.tick as i64) <= hi);
        tr.notes[a..b].iter().map(|n| (n.tick, n.key)).collect::<HashSet<(u32, u8)>>().len()
    };
    // most notes; a tie (a small track doubled inside a bigger one) goes to the track heard most fully
    let top = *hits.iter().max().unwrap();
    let best = (0..sets.len())
        .filter(|&t| hits[t] == top)
        .max_by(|&a, &b| {
            let (ca, cb) = (hits[a] as f64 / in_window(a).max(1) as f64, hits[b] as f64 / in_window(b).max(1) as f64);
            ca.partial_cmp(&cb).unwrap().then(b.cmp(&a))
        })
        .unwrap();
    // the notes the best track doesn't have, by the tracks that do
    let mut rest = vec![0usize; sets.len()];
    let mut left = 0usize;
    for (_, ts) in &fits {
        if !ts.contains(&best) {
            left += 1;
            for &t in ts {
                rest[t] += 1;
            }
        }
    }
    let need = 3usize.max(matched / 20);
    let really_there = (0..sets.len()).any(|t| {
        if t == best || rest[t] < need {
            return false;
        }
        let w = in_window(t);
        w > 0 && hits[t] * 2 >= w
    });
    if left * 20 <= matched || !really_there {
        if hits[best] >= 2 { (Some(Some(best)), 1) } else { (None, touched) }
    } else {
        (Some(None), touched)
    }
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
    let mut graveyard: Vec<Arc<HashMap<(i64, u8), u8>>> = Vec::new();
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
        // tracks that brought their hidden ID: the song is known (no question), and so is the track
        let mut by_id: HashSet<u64> = HashSet::new();
        for h in &handles {
            let Some((song, mask, offset)) = unpack_id(h.id_assign.load(Ordering::Relaxed)) else { continue };
            if song >= d.songs.len() {
                continue;
            }
            by_id.insert(h.id);
            {
                let mut s = shared().lock();
                if s.confirmed.map(|c| c.0) != Some(song) {
                    s.confirmed = Some((song, offset));
                    s.candidate = None;
                    GENERATION.fetch_add(1, Ordering::Relaxed);
                }
            }
            if h.manual().is_some() {
                continue;
            }
            let whole = mask.count_ones() > 1;
            let track = (!whole).then(|| mask.trailing_zeros() as usize);
            let keep = h.assigned.lock().as_ref().is_some_and(|a| a.song == song && a.track == track && a.offset == offset && (!whole || a.map.is_some()));
            if !keep {
                let map = whole.then(|| song_map(&d, song));
                *h.assigned.lock() = Some(Assign { song, track, offset, map, edits: None });
            }
            h.tracks_played.store(mask.count_ones().max(1) as usize, Ordering::Relaxed);
            let mut sv = h.saved.write();
            sv.song_seq = Some(d.songs[song].seq);
            sv.offset = offset;
            sv.track_number = track.map(|t| d.songs[song].tracks[t].number);
            sv.whole = whole;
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
                    // (the test host can't press Ja)
                    if let Some(c) = c {
                        if std::env::var_os("SIGMA_DS_TEST_YES").is_some() {
                            s.confirmed = Some((c.song, c.offset));
                            GENERATION.fetch_add(1, Ordering::Relaxed);
                        }
                    }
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
                    if h.manual().is_some() || by_id.contains(&h.id) {
                        continue;
                    }
                    let (what, touched) = which_track(&d.songs[song], l, offset, sets);
                    if let Some(t) = what {
                        let map = t.is_none().then(|| song_map(&d, song));
                        let mut edits = None;
                        if let Some(m) = &map {
                            let heard: Vec<(i64, u8)> = l.iter().map(|&(tick, k)| (tick + offset, k)).collect();
                            let e = edit_map(&d, song, m, &heard);
                            let prev = h.assigned.lock().as_ref().and_then(|a| a.edits.clone());
                            edits = match prev {
                                Some(p) if *p == e => Some(p),
                                _ => {
                                    let a = Arc::new(e);
                                    // the audio thread may still hold the old one: keep a few alive here so it never
                                    // frees one itself
                                    graveyard.push(a.clone());
                                    if graveyard.len() > 64 {
                                        graveyard.remove(0);
                                    }
                                    Some(a)
                                }
                            };
                        }
                        *h.assigned.lock() = Some(Assign { song, track: t, offset, map, edits });
                        h.tracks_played.store(if t.is_none() { touched.max(1) } else { 1 }, Ordering::Relaxed);
                        let mut sv = h.saved.write();
                        sv.song_seq = Some(d.songs[song].seq);
                        sv.offset = offset;
                        sv.track_number = t.map(|t| d.songs[song].tracks[t].number);
                        sv.whole = t.is_none();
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
    // one instrument per DAW track (a whole song on one track: FL's MIDI import without "Create one channel per track")
    let merged = active.iter().filter(|h| h.manual().is_none() && h.assigned.lock().as_ref().is_some_and(|a| a.track.is_none())).count();
    if merged > 0 {
        out.push(Check {
            ok: Some(false),
            text: "Hele sangen ligger på ett spor: importer på nytt med ett spor per instrument (se over)".into(),
        });
    }
    let tracks: usize = active.iter().map(|h| h.tracks_played.load(Ordering::Relaxed).max(1)).sum();
    out.push(Check {
        ok: Some(tracks <= 16),
        text: format!("Spor: {} av høyst 16", tracks),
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
