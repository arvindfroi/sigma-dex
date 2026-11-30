//! Tests without a DAW.
//!   cargo run --release --example check -- render SONG.mid SEQ_NAME SECONDS OUT.wav   (a MIDI through the plugin's engine)
//!   cargo run --release --example check -- recognise                                   (every song, as a DAW would play it)
use sigma_ds::{data, engine::Engine, shared};
use std::collections::HashSet;

#[path = "midi_read.rs"]
mod midi_read;
use midi_read::*;

fn render(args: &[String]) {
    let (midi, seq, secs, out) = (&args[0], &args[1], args[2].parse::<f64>().unwrap(), &args[3]);
    let d = data::get().expect("data file (set SIGMA_DS_DATA)");
    let song = d.songs.iter().find(|s| &s.name == seq).expect("song");
    let (evs, tempos, ppq) = read_midi(midi);
    let rate = 44100.0;
    let n = (secs * rate) as usize;
    let ntracks = evs.iter().map(|e| e.track).max().unwrap_or(0) + 1;
    let mut engines: Vec<Engine> = (0..ntracks).map(|_| Engine::new(d.clone(), rate)).collect();
    for e in engines.iter_mut() {
        e.seq_volume = song.volume;
    }
    let mut progs = vec![0u16; ntracks];
    let (mut l, mut r) = (vec![0f32; n], vec![0f32; n]);
    let mut at = 0usize;
    for ev in &evs {
        let s = (seconds_at(ev.tick, &tempos, ppq) * rate) as usize;
        let s = s.min(n);
        if s > at {
            for e in engines.iter_mut() {
                e.render(&mut l[at..s], &mut r[at..s]);
            }
            at = s;
        }
        if at >= n {
            break;
        }
        let e = &mut engines[ev.track];
        match ev.bytes[0] & 0xF0 {
            0x90 if ev.bytes[2] > 0 => e.note_on(ev.bytes[1], ev.bytes[2], song.bank, progs[ev.track]),
            0x80 | 0x90 => e.note_off(ev.bytes[1]),
            0xB0 => e.cc(ev.bytes[1], ev.bytes[2]),
            0xC0 => progs[ev.track] = ev.bytes[1] as u16,
            0xE0 => e.pitch_bend(((ev.bytes[2] as u32) << 7 | ev.bytes[1] as u32) as f32 / 16383.0),
            _ => {}
        }
    }
    if at < n {
        for e in engines.iter_mut() {
            e.render(&mut l[at..n], &mut r[at..n]);
        }
    }
    let mut w = Vec::with_capacity(44 + n * 4);
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + n as u32 * 4).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&44100u32.to_le_bytes());
    w.extend_from_slice(&(44100u32 * 4).to_le_bytes());
    w.extend_from_slice(&4u16.to_le_bytes());
    w.extend_from_slice(&16u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&(n as u32 * 4).to_le_bytes());
    for i in 0..n {
        for v in [l[i], r[i]] {
            w.extend_from_slice(&((v.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes());
        }
    }
    std::fs::write(out, w).unwrap();
    println!("wrote {out}");
}

/// Every song as a DAW would hear it: the notes of its first 16 bars, the clip moved by some bars, some notes changed.
fn recognise() {
    let d = data::get().expect("data file (set SIGMA_DS_DATA)");
    let ix = shared::build_index(&d);
    let mut rng = 12345u64;
    let mut rnd = || {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        rng
    };
    let (mut right, mut wrong, mut none, mut same_notes) = (0, 0, 0, 0);
    let mut track_right = (0, 0);
    let t0 = std::time::Instant::now();
    for (si, song) in d.songs.iter().enumerate() {
        let shift: i64 = 48 * 4 * (rnd() % 9) as i64; // the clip placed 0..8 bars into the DAW
        let mut heard: Vec<(i64, u8)> = Vec::new();
        let mut per_track: Vec<Vec<(i64, u8)>> = Vec::new();
        for tr in &song.tracks {
            let mut mine = Vec::new();
            for nt in tr.notes.iter().filter(|n| n.tick < 48 * 4 * 16) {
                let r = rnd() % 100;
                if r < 10 {
                    continue; // a producer deleted it
                }
                let key = if r < 15 { nt.key.saturating_add(2) } else { nt.key }; // or moved it
                mine.push((nt.tick as i64 + shift, key));
            }
            heard.extend(mine.iter().copied());
            per_track.push(mine);
        }
        heard.sort();
        heard.dedup();
        let tail = if heard.len() > 200 { heard[heard.len() - 200..].to_vec() } else { heard.clone() };
        match shared::recognise(&ix, &tail, &HashSet::new(), None) {
            Some(c) if c.song == si => {
                right += 1;
                let sets: Vec<HashSet<(i64, u8)>> =
                    song.tracks.iter().map(|t| t.notes.iter().map(|n| (n.tick as i64, n.key)).collect()).collect();
                for (ti, mine) in per_track.iter().enumerate() {
                    if mine.len() < 3 {
                        continue;
                    }
                    track_right.1 += 1;
                    if shared::which_track(&d, si, c.offset, mine, &sets) == Some(ti) {
                        track_right.0 += 1;
                    }
                }
            }
            Some(c) => {
                // another song with the very same notes (a copy in the game) counts apart
                let a: HashSet<(u32, u8)> = song.tracks.iter().flat_map(|t| t.notes.iter().map(|n| (n.tick, n.key))).collect();
                let b: HashSet<(u32, u8)> =
                    d.songs[c.song].tracks.iter().flat_map(|t| t.notes.iter().map(|n| (n.tick, n.key))).collect();
                if a == b {
                    same_notes += 1;
                } else {
                    wrong += 1;
                    if wrong <= 8 {
                        println!("  wrong: {} ({}) heard as {} ({}), {} of {} notes", song.title, song.name, d.songs[c.song].title, d.songs[c.song].name, c.votes, c.heard);
                    }
                }
            }
            None => {
                none += 1;
                if none <= 8 {
                    println!("  no answer: {} ({}), {} notes heard", song.title, song.name, heard.len());
                }
            }
        }
    }
    println!(
        "songs: {} right, {} a copy with the same notes, {} wrong, {} no answer, of {} ({:.2} s); tracks found: {} of {}",
        right, same_notes, wrong, none, d.songs.len(), t0.elapsed().as_secs_f64(), track_right.0, track_right.1
    );
}

/// New songs of one's own (random melodies, scales, chords, drum loops): how often does a game song get offered?
fn false_alarms() {
    let d = data::get().expect("data file (set SIGMA_DS_DATA)");
    let ix = shared::build_index(&d);
    let mut rng = 987654321u64;
    let mut rnd = |m: u64| {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        rng % m
    };
    let (mut alarms, n) = (0, 500);
    for i in 0..n {
        let mut heard: Vec<(i64, u8)> = Vec::new();
        let kind = i % 4;
        let mut t: i64 = 0;
        let scale = [0u8, 2, 4, 5, 7, 9, 11];
        let root = 48 + rnd(12) as u8;
        for k in 0..(32 + rnd(96)) {
            let key = match kind {
                0 => root + scale[rnd(7) as usize] + 12 * rnd(2) as u8,            // a melody in a key
                1 => root + scale[(k % 7) as usize] + 12 * ((k / 7) % 2) as u8,     // a scale up and up
                2 => root + [0u8, 4, 7][(k % 3) as usize],                           // a broken chord
                _ => [36u8, 38, 42, 42][(k % 4) as usize],                           // a drum loop
            };
            heard.push((t, key));
            t += [12i64, 24, 24, 48][rnd(4) as usize];
        }
        heard.sort();
        heard.dedup();
        if let Some(c) = shared::recognise(&ix, &heard, &HashSet::new(), None) {
            alarms += 1;
            if alarms <= 5 {
                println!("  kind {} ({} notes) taken for {} ({} of {})", kind, heard.len(), d.songs[c.song].title, c.votes, c.heard);
            }
        }
    }
    println!("own songs offered a game song: {} of {}", alarms, n);
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("render") => render(&args[2..]),
        Some("recognise") => recognise(),
        Some("falsealarm") => false_alarms(),
        _ => eprintln!("usage: check render MIDI SEQ SECONDS OUT.wav | check recognise"),
    }
}
