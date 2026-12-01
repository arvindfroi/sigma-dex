//! Sigma DS: an instrument for FL Studio / Ableton that plays the game's own DS music instruments, recognises which
//! game song the MIDI is ("Er dette National Park?"), gives every track its sound and keeps a DS checklist.

pub mod data;
pub mod engine;
pub mod shared;

use nih_plug::prelude::*;
use nih_plug_egui::{create_egui_editor, egui, widgets, EguiState};
use shared::{Handle, Saved};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

pub struct SigmaDs {
    params: Arc<SigmaParams>,
    handle: Arc<Handle>,
    engine: Option<engine::Engine>,
    data: Option<Arc<data::Data>>,
    rate: f32,
    /// program changes per MIDI channel (used when no game song is known)
    midi_program: [Option<u16>; 16],
    was_playing: bool,
    /// the last assignment seen (the audio thread only try-locks it; a busy lock must not drop a note to the piano)
    last_assigned: Option<shared::Assign>,
    /// MIDI channels heard (more than one: the DAW keeps the MIDI file's channels, which name the song's tracks)
    channels: u16,
    /// per part: the controls the DAW sent in this playback (bit = index in data::CONTROL_KINDS); the others follow the song
    daw_controls: [u8; engine::PARTS],
    recent: shared::Recent,
    last_track: usize,
    /// the hidden ID's notes heard since play started: (sample count, key), and the DAW tick of the first one
    id_buf: [(i64, u8); 64],
    id_len: usize,
    id_start: i64,
    /// samples processed so far (orders the ID's notes, whatever the tempo does)
    samples: i64,
    /// notes held back for a few milliseconds while a track's ID is read: (key, velocity, channel, already ended, beat)
    held: [(u8, u8, u8, bool, f64, f64); 32],
    held_len: usize,
    held_since: Option<f64>,
    /// the song position at the end of the last block (a jump back = a loop or a restart)
    last_pos: Option<f64>,
    /// the DAW's sample position at the last block, and until when (samples) its moving counts as playing
    last_pos_samples: Option<i64>,
    adv_until: i64,
    /// until when notes that came without any position from the DAW count as playing (the plugin's own clock)
    notes_until: i64,
    /// samples of notes coming while the DAW's position stood still (half a second of that = no position from the DAW)
    still_notes: i64,
    was_daw_playing: bool,
    /// the knobs' last values (volume, pan + 64, expression, vibrato, bend 0..16383); i32::MIN = not looked at yet
    knob_last: [i32; 5],
    /// the last value recorded per controller (by CC number; 128 = pitch bend), so only changes are recorded
    ctl_rec: [i32; 129],
    /// the plugin's own clock: the shared clock (in samples) when this instance first needed it
    clock_base: Option<i64>,
    /// when the last ID note came (samples), and when notes were first held back
    id_last: i64,
    held_at: i64,
    /// notes of a block before the DAW's position was seen moving (a DAW without a "playing" flag): recorded if the
    /// next block moves, dropped if not (notes tried on a stopped DAW): (beat, key, velocity (0 = off), sound)
    pend: [(f64, u8, u8, u32); 64],
    pend_len: usize,
}

/// Starts a note with what this instance plays (the event loop and the notes held back while the ID is read).
/// Returns the sound it played, and whether this instance plays a whole song (the window shows no one sound then).
#[allow(clippy::too_many_arguments)]
fn start_note(
    engine: &mut engine::Engine,
    d: &data::Data,
    route: Route,
    assigned: Option<&shared::Assign>,
    by_channel: bool,
    recent: &mut shared::Recent,
    last_track: &mut usize,
    midi_program: &[Option<u16>; 16],
    beat: Option<f64>,
    note: u8,
    vel: u8,
    channel: u8,
) -> (u16, u16, bool) {
    let song_tick = |off: i64| beat.map(|b| (b * shared::TICKS_PER_BEAT).round() as i64 + off).unwrap_or(0);
    let mut until = -1i64;
    // the MIDI file's own program change for this channel, when the DAW sends it (Logic does): it says the sound exactly
    let file_prog = midi_program[channel as usize & 15];
    let (part, bank, prog) = match route {
        Route::Manual(b, p) => (0, b, p),
        // else the program the game's track plays at this point of the song (a host without a song position: its first)
        Route::Track(si, ti, off) => (0, d.songs[si].bank, file_prog.unwrap_or_else(|| d.songs[si].tracks[ti].program_at(song_tick(off)))),
        Route::Whole(si, off) => {
            let tick = song_tick(off);
            let by_ch = if by_channel { d.songs[si].track_of_channel(channel).filter(|&t| t < engine::PARTS) } else { None };
            let (ti, end) = match by_ch {
                Some(t) => (t, -1),
                None => shared::route_note(d, si, assigned.and_then(|a| a.edits.as_deref()), tick, note, recent, *last_track),
            };
            let ti = ti.min(d.songs[si].tracks.len() - 1);
            until = end;
            *last_track = ti;
            // (a channel's program change names its track's sound only when the channels name the tracks)
            let p = if by_ch.is_some() { file_prog } else { None };
            (ti, d.songs[si].bank, p.unwrap_or_else(|| d.songs[si].tracks[ti].program_at(tick)))
        }
        Route::Free => (channel as usize, 700, file_prog.unwrap_or(0)),
    };
    engine.note_on_until(part, note, vel, bank, prog, until);
    test_log(route, part, note, bank, prog, song_tick(match route {
        Route::Track(_, _, off) | Route::Whole(_, off) => off,
        _ => 0,
    }));
    (bank, prog, matches!(route, Route::Whole(..)))
}

/// Tests only (SIGMA_DS_TEST_LOG=file): every note's track and sound, to check them against the MIDI file.
fn test_log(route: Route, part: usize, note: u8, bank: u16, prog: u16, song_tick: i64) {
    use std::io::Write;
    static LOG: std::sync::OnceLock<Option<parking_lot::Mutex<std::fs::File>>> = std::sync::OnceLock::new();
    let log = LOG.get_or_init(|| {
        std::env::var_os("SIGMA_DS_TEST_LOG").and_then(|p| std::fs::OpenOptions::new().create(true).append(true).open(p).ok()).map(parking_lot::Mutex::new)
    });
    if let Some(f) = log {
        let track = match route {
            Route::Track(_, t, _) => t as i64,
            Route::Whole(..) => part as i64,
            _ => -1,
        };
        let _ = writeln!(f.lock(), "{} {} {} {} {}", track, song_tick, note, bank, prog);
    }
}

/// Ends a note the way this instance plays it.
fn release(engine: &mut engine::Engine, route: Route, note: u8, channel: u8, song_tick_now: i64) {
    match route {
        Route::Whole(_, off) => engine.note_off_any(note, song_tick_now + off),
        Route::Free => engine.note_off(channel as usize, note),
        _ => engine.note_off(0, note),
    }
}

/// Records a controller (0-127 = its CC number) or the pitch bend (128) when its value changed. The bend range's RPN
/// parts (101, 100) are always recorded: they only mean something in order with the data entry (6) after them.
fn record_control(h: &Handle, last: &mut [i32; 129], beat: f64, cc: u8, value: u32) {
    let slot = cc.min(128) as usize;
    if last[slot] == value as i32 && cc != 101 && cc != 100 {
        return;
    }
    last[slot] = value as i32;
    if cc == 128 {
        shared::record_ctl(h, beat, 2, 0, value);
    } else {
        shared::record_ctl(h, beat, 1, cc, value);
    }
}

/// What this instance plays for a note.
#[derive(Clone, Copy)]
enum Route {
    /// a sound picked by hand
    Manual(u16, u16),
    /// one track of the song
    Track(usize, usize, i64),
    /// the whole song: each note gets its track's sound
    Whole(usize, i64),
    /// nothing known yet: the MIDI program change, else the piano
    Free,
}

/// The data file's control kind for a MIDI CC (index into data::CONTROL_KINDS)
fn control_kind(cc: u8) -> Option<usize> {
    match cc {
        7 => Some(0),
        10 => Some(1),
        11 => Some(2),
        1 => Some(3),
        6 | 38 | 100 | 101 => Some(5),
        _ => None,
    }
}

/// Sets a part's controls to the song's own at `tick`, except those the DAW sent itself.
fn song_controls(engine: &mut engine::Engine, part: usize, tr: &data::Track, tick: i64, daw: u8) {
    let p = &mut engine.parts[part.min(engine::PARTS - 1)];
    for k in 0..6 {
        if daw & (1 << k) != 0 {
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

#[derive(Params)]
struct SigmaParams {
    #[persist = "editor-state"]
    editor_state: Arc<EguiState>,
    #[persist = "sigma"]
    saved: Arc<parking_lot::RwLock<Saved>>,
    #[id = "gain"]
    gain: FloatParam,
    /// The game's own controls for this track, as knobs a DAW can automate (FL's channel volume/pan act after the
    /// plugin and never reach the saved MIDI; Arvind 1 Dec: "volum- og pan-automasjon og pitch bend ... gjør det").
    /// Untouched, the song's own values play.
    #[id = "vol"]
    vol: IntParam,
    #[id = "pan"]
    pan: IntParam,
    #[id = "expr"]
    expr: IntParam,
    #[id = "vib"]
    vib: IntParam,
    #[id = "bend"]
    bend: FloatParam,
}

impl Default for SigmaDs {
    fn default() -> Self {
        let saved = Arc::new(parking_lot::RwLock::new(Saved::default()));
        let params = Arc::new(SigmaParams {
            editor_state: EguiState::from_size(460, 520),
            saved: saved.clone(),
            gain: FloatParam::new(
                "Volum",
                util::db_to_gain(0.0),
                FloatRange::Skewed {
                    min: util::db_to_gain(-30.0),
                    max: util::db_to_gain(12.0),
                    factor: FloatRange::gain_skew_factor(-30.0, 12.0),
                },
            )
            .with_smoother(SmoothingStyle::Logarithmic(30.0))
            .with_unit(" dB")
            .with_value_to_string(formatters::v2s_f32_gain_to_db(1))
            .with_string_to_value(formatters::s2v_f32_gain_to_db()),
            vol: IntParam::new("Spor-volum", 127, IntRange::Linear { min: 0, max: 127 }),
            pan: IntParam::new("Panorering", 0, IntRange::Linear { min: -64, max: 63 }),
            expr: IntParam::new("Uttrykk", 127, IntRange::Linear { min: 0, max: 127 }),
            vib: IntParam::new("Vibrato", 0, IntRange::Linear { min: 0, max: 127 }),
            bend: FloatParam::new("Pitch bend", 0.0, FloatRange::Linear { min: -12.0, max: 12.0 }).with_step_size(0.01).with_unit(" halvtoner"),
        });
        SigmaDs {
            handle: shared::register(saved),
            params,
            engine: None,
            data: None,
            rate: 44100.0,
            midi_program: [None; 16],
            was_playing: false,
            last_assigned: None,
            channels: 0,
            daw_controls: [0; engine::PARTS],
            recent: shared::Recent::default(),
            last_track: 0,
            id_buf: [(0, 0); 64],
            id_len: 0,
            id_start: 0,
            samples: 0,
            held: [(0, 0, 0, false, 0.0, 0.0); 32],
            held_len: 0,
            held_since: None,
            last_pos: None,
            last_pos_samples: None,
            adv_until: 0,
            notes_until: 0,
            still_notes: 0,
            was_daw_playing: false,
            knob_last: [i32::MIN; 5],
            ctl_rec: [i32::MIN; 129],
            clock_base: None,
            id_last: i64::MIN / 2,
            held_at: 0,
            pend: [(0.0, 0, 0, 0); 64],
            pend_len: 0,
        }
    }
}

impl Drop for SigmaDs {
    fn drop(&mut self) {
        shared::unregister(self.handle.id);
    }
}

fn program_label(d: &data::Data, bank: u16, prog: u16) -> String {
    let name = d.program(bank, prog).map(|p| p.name.clone()).unwrap_or_default();
    if bank == 700 { format!("{prog:02} {name}") } else { format!("{prog:02} {name} (sangens egen)") }
}

impl Plugin for SigmaDs {
    const NAME: &'static str = "Sigma DS";
    const VENDOR: &'static str = "Sigma";
    const URL: &'static str = "";
    const EMAIL: &'static str = "";
    const VERSION: &'static str = env!("CARGO_PKG_VERSION");

    const AUDIO_IO_LAYOUTS: &'static [AudioIOLayout] = &[AudioIOLayout {
        main_input_channels: None,
        main_output_channels: NonZeroU32::new(2),
        ..AudioIOLayout::const_default()
    }];

    const MIDI_INPUT: MidiConfig = MidiConfig::MidiCCs;
    const SAMPLE_ACCURATE_AUTOMATION: bool = false;

    type SysExMessage = ();
    type BackgroundTask = ();

    fn params(&self) -> Arc<dyn Params> {
        self.params.clone()
    }

    fn initialize(&mut self, _layout: &AudioIOLayout, config: &BufferConfig, _ctx: &mut impl InitContext<Self>) -> bool {
        self.rate = config.sample_rate;
        self.data = data::get();
        if let Some(d) = &self.data {
            match self.engine.as_mut() {
                Some(e) => e.set_rate(config.sample_rate as f64),
                None => self.engine = Some(engine::Engine::new(d.clone(), config.sample_rate as f64)),
            }
            // a reopened project: its song and this track's sound at once
            let sv = self.params.saved.read().clone();
            let manual = sv.manual.map(|m| ((m.0 as u32) << 16) | m.1 as u32).unwrap_or(u32::MAX);
            self.handle.manual.store(manual, Ordering::Relaxed);
            if let Some(si) = sv.song_seq.and_then(|seq| d.songs.iter().position(|s| s.seq == seq)) {
                let what = if sv.whole {
                    Some(None)
                } else {
                    sv.track_number.and_then(|tn| d.songs[si].tracks.iter().position(|t| t.number == tn)).map(Some)
                };
                if let Some(track) = what {
                    let map = track.is_none().then(|| shared::song_map(d, si));
                    *self.handle.assigned.lock() = Some(shared::Assign { song: si, track, offset: sv.offset, map, edits: None });
                    let mut s = shared::shared().lock();
                    if s.confirmed.is_none() {
                        s.confirmed = Some((si, sv.offset));
                    }
                }
            }
        }
        true
    }

    fn reset(&mut self) {
        if let Some(e) = self.engine.as_mut() {
            e.reset();
        }
    }

    fn process(&mut self, buffer: &mut Buffer, _aux: &mut AuxiliaryBuffers, context: &mut impl ProcessContext<Self>) -> ProcessStatus {
        let n = buffer.samples();
        let out = buffer.as_slice();
        for ch in out.iter_mut() {
            ch.fill(0.0);
        }
        let (Some(engine), Some(d)) = (self.engine.as_mut(), self.data.as_ref()) else {
            while context.next_event().is_some() {}
            return ProcessStatus::Normal;
        };
        let t = context.transport();
        let tempo = t.tempo.unwrap_or(120.0);
        let rate = self.rate as f64;
        // Where the song is, and whether it plays, without trusting the DAW to say it all (FL on a stream: nothing was
        // found, 1 Dec 2026): the DAW's beats; else its sample position at the tempo (or 120); else the plugin's own
        // clock. Playing = the DAW says so, or its position moves, or (no position at all) notes are coming.
        let daw_playing = t.playing;
        let pos_samples = t.pos_samples();
        let (mut pos, mut pos_kind) = match (t.pos_beats(), pos_samples) {
            (Some(b), _) => (Some(b), 1u8),
            (None, Some(sm)) => (Some(sm as f64 / rate * tempo / 60.0), 2),
            (None, None) => (None, 3),
        };
        let moving = match (self.last_pos_samples, pos_samples) {
            (Some(a), Some(b)) => b > a && b - a <= 4 * n as i64,
            _ => false,
        };
        self.last_pos_samples = pos_samples;
        if moving {
            self.adv_until = self.samples + (rate * 0.3) as i64;
        }
        // a DAW that sends notes but no moving position (or none): the plugin's own clock keeps the notes in order
        if moving || daw_playing {
            self.still_notes = 0;
        } else if self.notes_until > self.samples {
            self.still_notes += n as i64;
        }
        let no_position = pos_kind == 3 || (!daw_playing && self.samples >= self.adv_until && self.still_notes > (rate * 0.5) as i64);
        if no_position || pos.is_none() {
            // samples processed since the shared clock's start: the same for every instance of the DAW
            let base = *self.clock_base.get_or_insert_with(|| shared::clock_samples(rate) - self.samples);
            pos = Some((base + self.samples) as f64 / rate * tempo / 60.0);
            pos_kind = 3;
        }
        let playing = daw_playing || self.samples < self.adv_until || (no_position && self.notes_until > self.samples);
        let loop_beats = t.loop_range_beats();
        {
            let g = &self.handle.diag;
            g.daw_playing.store(daw_playing, Ordering::Relaxed);
            g.playing.store(playing, Ordering::Relaxed);
            g.pos_kind.store(pos_kind, Ordering::Relaxed);
            g.beat_milli.store(pos.map(|b| (b * 1000.0) as i64).unwrap_or(0), Ordering::Relaxed);
            g.tempo_x100.store((tempo * 100.0) as u32, Ordering::Relaxed);
            g.blocks.fetch_add(1, Ordering::Relaxed);
        }
        if let Some(a) = self.handle.assigned.try_lock() {
            let same = match (a.as_ref(), self.last_assigned.as_ref()) {
                (Some(x), Some(y)) => x.same(y),
                (None, None) => true,
                _ => false,
            };
            if !same {
                self.last_assigned = a.clone();
            }
        }
        let manual = self.handle.manual();
        let mut route = match (&manual, &self.last_assigned) {
            (Some((b, p)), _) => Route::Manual(*b, *p),
            (None, Some(a)) if a.song < d.songs.len() => match a.track {
                Some(t) if t < d.songs[a.song].tracks.len() => Route::Track(a.song, t, a.offset),
                None => Route::Whole(a.song, a.offset),
                _ => Route::Free,
            },
            _ => Route::Free,
        };
        // (not on the own clock: there "playing" starts with the first notes, and the ID read with them must stay)
        if playing && !self.was_playing && !no_position {
            let from = (0..self.pend_len).map(|i| self.pend[i].0).fold(pos.unwrap_or(0.0), f64::min);
            if from < 0.05 {
                shared::clear_recording(&self.handle);
            }
            self.daw_controls = [0; engine::PARTS];
            self.midi_program = [None; 16];
            self.knob_last = [i32::MIN; 5];
            self.ctl_rec = [i32::MIN; 129];
            // (an ID still being read: a DAW without a "playing" flag is seen playing a block late)
            if self.samples - self.id_last > (rate * 0.1) as i64 {
                self.id_len = 0;
                self.held_len = 0;
                self.held_since = None;
            }
        }
        // the notes of the block before: played after all (the position moves now), or tried on a stopped DAW
        if self.pend_len > 0 {
            if playing {
                for i in 0..self.pend_len {
                    let (b, k, v, snd) = self.pend[i];
                    if v > 0 {
                        shared::log_note(&self.handle, b, k);
                    }
                    shared::record(&self.handle, b, k, v, snd);
                }
            }
            self.pend_len = 0;
        }
        // (only when the DAW itself says it stopped: a guessed stop must not cut a long note)
        if !daw_playing && self.was_daw_playing {
            engine.all_off();
        }
        // the song position jumped back while playing (the DAW's loop, or play from the start again): what still
        // sounds is let go, as when the game's tracks jump back together
        if let (true, Some(p), Some(last)) = (playing && self.was_playing, pos, self.last_pos) {
            // (half a beat: a tempo change inside a block shifts the estimate a little, a real jump goes back further)
            if p < last - 0.5 {
                if p < 0.05 {
                    shared::clear_recording(&self.handle);
                }
                engine.all_off();
                self.midi_program = [None; 16];
                self.id_len = 0;
                self.held_len = 0;
                self.held_since = None;
            }
        }
        // the song's own volume, pan and bends where the DAW sends none (FL imports a MIDI file's notes only)
        let tick_now = pos.map(|p| (p * shared::TICKS_PER_BEAT).round() as i64);
        match route {
            Route::Track(si, ti, off) => {
                engine.seq_volume = d.songs[si].volume;
                if let Some(t) = tick_now {
                    song_controls(engine, 0, &d.songs[si].tracks[ti], t + off, self.daw_controls[0]);
                }
            }
            Route::Whole(si, off) => {
                engine.seq_volume = d.songs[si].volume;
                if let Some(t) = tick_now {
                    for (i, tr) in d.songs[si].tracks.iter().enumerate().take(engine::PARTS) {
                        song_controls(engine, i, tr, t + off, self.daw_controls[i]);
                    }
                }
            }
            _ => engine.seq_volume = 127,
        }
        // the knobs: a knob moved (or set in a saved project) is this track's control from then on, and is recorded
        {
            let bend14 = (8192.0 + self.params.bend.value() as f64 / 12.0 * 8192.0).round().clamp(0.0, 16383.0) as i32;
            let now = [self.params.vol.value(), self.params.pan.value() + 64, self.params.expr.value(), self.params.vib.value(), bend14];
            const DEFAULT: [i32; 5] = [127, 64, 127, 0, 8192];
            const CC: [u8; 4] = [7, 10, 11, 1];
            let all_parts = matches!(route, Route::Whole(..) | Route::Free);
            let beat0 = pos;
            for k in 0..5 {
                let v = now[k];
                if v == self.knob_last[k] {
                    continue;
                }
                let first = self.knob_last[k] == i32::MIN;
                self.knob_last[k] = v;
                if first && v == DEFAULT[k] {
                    continue;
                }
                let parts = if all_parts { engine::PARTS } else { 1 };
                for part in 0..parts {
                    if k < 4 {
                        engine.cc(part, CC[k], v as u8);
                        self.daw_controls[part] |= 1 << control_kind(CC[k]).unwrap_or(0);
                    } else {
                        // the knob's bends are in semitones over a range of 12 (set once)
                        engine.cc(part, 101, 0);
                        engine.cc(part, 100, 0);
                        engine.cc(part, 6, 12);
                        engine.pitch_bend(part, v as f32 / 16383.0);
                        self.daw_controls[part] |= (1 << 4) | (1 << 5);
                    }
                }
                if let (true, Some(b)) = (playing, beat0) {
                    if k < 4 {
                        record_control(&self.handle, &mut self.ctl_rec, b, CC[k], v as u32);
                    } else {
                        record_control(&self.handle, &mut self.ctl_rec, b, 101, 0);
                        record_control(&self.handle, &mut self.ctl_rec, b, 100, 0);
                        record_control(&self.handle, &mut self.ctl_rec, b, 6, 12);
                        record_control(&self.handle, &mut self.ctl_rec, b, 128, v as u32);
                    }
                }
            }
        }
        // what this track plays with now (the song's own volume/pan/expression curves when the DAW sends none, the
        // DAW's, or the knobs): recorded when it changes, so the saved MIDI sounds on the website as it does here
        if let (true, Some(b), Route::Track(..) | Route::Manual(..)) = (playing, pos, route) {
            // (the first values, found while the ID was read at the very start, belong to the song's start)
            let b = if self.ctl_rec[7] == i32::MIN && b < 0.25 { 0.0 } else { b };
            let p = &engine.parts[0];
            let (vol, pan, expr, depth, bend, range) = (p.volume, p.pan, p.expression, p.mod_depth, p.bend, p.bend_range);
            record_control(&self.handle, &mut self.ctl_rec, b, 7, vol as u32);
            record_control(&self.handle, &mut self.ctl_rec, b, 10, pan as u32);
            record_control(&self.handle, &mut self.ctl_rec, b, 11, expr as u32);
            record_control(&self.handle, &mut self.ctl_rec, b, 1, depth.clamp(0, 127) as u32);
            if self.ctl_rec[6] != range {
                record_control(&self.handle, &mut self.ctl_rec, b, 101, 0);
                record_control(&self.handle, &mut self.ctl_rec, b, 100, 0);
                record_control(&self.handle, &mut self.ctl_rec, b, 6, range.clamp(0, 127) as u32);
            }
            record_control(&self.handle, &mut self.ctl_rec, b, 128, (8192 + bend * 64).clamp(0, 16383) as u32);
        }
        // more than one MIDI channel: the channels name the song's tracks (the website's MIDI files keep them)
        let by_channel = self.channels.count_ones() >= 2;
        let whole_part = |ch: u8, d: &data::Data, si: usize| -> Option<usize> {
            if by_channel { d.songs[si].track_of_channel(ch).filter(|&t| t < engine::PARTS) } else { None }
        };

        let off_tick = |time: usize, off: i64| {
            pos.map(|p| ((p + (time as f64 / rate) * tempo / 60.0) * shared::TICKS_PER_BEAT).round() as i64 + off).unwrap_or(-1)
        };
        let (left, right) = out.split_at_mut(1);
        let (left, right) = (&mut left[0][..], &mut right[0][..]);
        let mut at = 0usize;
        while let Some(ev) = context.next_event() {
            let time = (ev.timing() as usize).min(n);
            if time > at {
                engine.render(&mut left[at..time], &mut right[at..time]);
                at = time;
            }
            if let Some(ch) = ev.channel() {
                self.channels |= 1 << (ch & 15);
            }
            if let NoteEvent::NoteOn { note, velocity, .. } = ev {
                if velocity > 0.0 {
                    let g = &self.handle.diag;
                    g.notes.fetch_add(1, Ordering::Relaxed);
                    if note < shared::ID_KEYS {
                        g.low_vel.fetch_min((velocity * 1000.0) as u32, Ordering::Relaxed);
                        if velocity <= 10.5 / 127.0 {
                            g.id_notes.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                    // no position from the DAW: notes coming = playing, on the plugin's own clock
                    self.notes_until = self.samples + time as i64 + (rate * 2.0) as i64;
                }
            }
            match ev {
                NoteEvent::NoteOn { note, velocity, .. } if note < shared::ID_KEYS && velocity <= 10.5 / 127.0 => {
                    // the hidden ID at the start of a track (never played): which song and which track this is
                    let Some(b) = pos.map(|p| p + (time as f64 / rate) * tempo / 60.0) else { continue };
                    if self.id_len == 0 {
                        self.id_start = (b * shared::TICKS_PER_BEAT).round() as i64;
                    }
                    let t_now = self.samples + time as i64;
                    if self.id_len < self.id_buf.len() {
                        self.id_buf[self.id_len] = (t_now, note);
                        self.id_len += 1;
                    }
                    self.id_last = t_now;
                    if manual.is_some() {
                        continue;
                    }
                    match shared::decode_id_any(d, &self.id_buf[..self.id_len]) {
                        Some((si, mask)) => {
                            let offset = -self.id_start;
                            let packed = shared::pack_id(si, mask, offset);
                            if self.handle.id_assign.load(Ordering::Relaxed) != packed || self.held_len > 0 || self.last_assigned.is_none() {
                                self.handle.id_assign.store(packed, Ordering::Relaxed);
                                let track = (mask.count_ones() == 1).then(|| mask.trailing_zeros() as usize);
                                let a = shared::Assign { song: si, track, offset, map: None, edits: None };
                                if let Some(mut g) = self.handle.assigned.try_lock() {
                                    if g.as_ref().map(|x| (x.song, x.track, x.offset)) != Some((si, track, offset)) {
                                        *g = Some(a.clone());
                                    }
                                }
                                if self.last_assigned.as_ref().map(|x| (x.song, x.track, x.offset)) != Some((si, track, offset)) {
                                    self.last_assigned = Some(a);
                                }
                                route = match track {
                                    Some(t) => Route::Track(si, t, offset),
                                    None => Route::Whole(si, offset),
                                };
                                engine.seq_volume = d.songs[si].volume;
                                // the notes held back while the ID was read start now, with their own sound
                                let by_channel = self.channels.count_ones() >= 2;
                                for i in 0..self.held_len {
                                    let (k, v, c, ended, hb, eb) = self.held[i];
                                    // (its own place in the song: the sound it has there)
                                    let (bk, pg, whole) = start_note(engine, d, route, self.last_assigned.as_ref(), by_channel, &mut self.recent,
                                        &mut self.last_track, &self.midi_program, Some(hb), k, v, c);
                                    if !whole {
                                        self.handle.sounding.store(((bk as u32) << 16) | pg as u32, Ordering::Relaxed);
                                    }
                                    shared::record(&self.handle, hb, k, v, ((bk as u32) << 16) | pg as u32);
                                    if ended {
                                        release(engine, route, k, c, (b * shared::TICKS_PER_BEAT).round() as i64);
                                        shared::record(&self.handle, eb, k, 0, 0);
                                    }
                                }
                                self.held_len = 0;
                                self.held_since = None;
                            }
                        }
                        None => {
                            if self.held_since.is_none() {
                                self.held_since = Some(b);
                                self.held_at = self.samples + time as i64;
                            }
                        }
                    }
                }
                NoteEvent::NoteOn { note, velocity, channel, .. } if velocity <= 0.0 => match route {
                    _ if note < shared::ID_KEYS => {}
                    Route::Whole(_, off) => engine.note_off_any(note, off_tick(time, off)),
                    Route::Free => engine.note_off(channel as usize, note),
                    _ => engine.note_off(0, note),
                },
                NoteEvent::NoteOn { note, velocity, channel, .. } => {
                    let vel = ((velocity * 127.0).round() as u8).clamp(1, 127);
                    let beat = pos.map(|p| p + (time as f64 / rate) * tempo / 60.0);
                    if playing {
                        if let Some(b) = beat {
                            shared::log_note(&self.handle, b, note);
                        }
                    }
                    let keep_for_later = !playing && self.pend_len < self.pend.len();
                    // a track's ID is being read: hold the note back a few milliseconds, then it gets its own sound
                    if let (Some(since), Some(b)) = (self.held_since, beat) {
                        if b - since < 0.25 && self.held_len < self.held.len() {
                            self.held[self.held_len] = (note, vel, channel, false, b, b);
                            self.held_len += 1;
                            continue;
                        }
                    }
                    let by_channel = self.channels.count_ones() >= 2;
                    let (bk, pg, whole) = start_note(engine, d, route, self.last_assigned.as_ref(), by_channel, &mut self.recent,
                        &mut self.last_track, &self.midi_program, beat, note, vel, channel);
                    if !whole {
                        self.handle.sounding.store(((bk as u32) << 16) | pg as u32, Ordering::Relaxed);
                    }
                    if let Some(b) = beat {
                        let snd = ((bk as u32) << 16) | pg as u32;
                        if playing {
                            shared::record(&self.handle, b, note, vel, snd);
                        } else if keep_for_later {
                            self.pend[self.pend_len] = (b, note, vel, snd);
                            self.pend_len += 1;
                        }
                    }
                }
                NoteEvent::NoteOff { note, channel, .. } | NoteEvent::Choke { note, channel, .. } => {
                    if note < shared::ID_KEYS {
                        continue;
                    }
                    let beat_now = pos.map(|p| p + (time as f64 / rate) * tempo / 60.0);
                    // a note held back that already ended: it starts and ends when the hold is over
                    if let Some(i) = self.held[..self.held_len].iter().position(|h| h.0 == note && !h.3) {
                        self.held[i].3 = true;
                        self.held[i].5 = beat_now.unwrap_or(self.held[i].4);
                        continue;
                    }
                    if let Some(b) = beat_now {
                        if playing {
                            shared::record(&self.handle, b, note, 0, 0);
                        } else if self.pend_len < self.pend.len() {
                            self.pend[self.pend_len] = (b, note, 0, 0);
                            self.pend_len += 1;
                        }
                    }
                    match route {
                        Route::Whole(_, off) => engine.note_off_any(note, off_tick(time, off)),
                        Route::Free => engine.note_off(channel as usize, note),
                        _ => engine.note_off(0, note),
                    }
                }
                NoteEvent::MidiCC { cc, value, channel, .. } => {
                    let v = (value * 127.0).round() as u8;
                    if cc == 120 || cc == 123 {
                        engine.cc(0, cc, v);
                        continue;
                    }
                    // a whole song merged on one channel: its CCs can't be told apart, the song's own are used
                    let part = match route {
                        Route::Whole(si, _) => whole_part(channel, d, si),
                        Route::Free => Some(channel as usize),
                        _ => Some(0),
                    };
                    if let Some(part) = part {
                        if let Some(k) = control_kind(cc) {
                            self.daw_controls[part] |= 1 << k;
                        }
                        engine.cc(part, cc, v);
                    }
                    if let (true, Some(p), true) = (playing, pos, matches!(cc, 1 | 6 | 7 | 10 | 11 | 38 | 100 | 101)) {
                        record_control(&self.handle, &mut self.ctl_rec, p + (time as f64 / rate) * tempo / 60.0, cc, v as u32);
                    }
                }
                NoteEvent::MidiPitchBend { value, channel, .. } => {
                    let part = match route {
                        Route::Whole(si, _) => whole_part(channel, d, si),
                        Route::Free => Some(channel as usize),
                        _ => Some(0),
                    };
                    if let Some(part) = part {
                        self.daw_controls[part] |= 1 << 4;
                        engine.pitch_bend(part, value);
                    }
                    if let (true, Some(p)) = (playing, pos) {
                        let v = (value as f64 * 16383.0).round().clamp(0.0, 16383.0) as u32;
                        record_control(&self.handle, &mut self.ctl_rec, p + (time as f64 / rate) * tempo / 60.0, 128, v);
                    }
                }
                NoteEvent::MidiProgramChange { program, channel, .. } => self.midi_program[channel as usize & 15] = Some(program as u16),
                _ => {}
            }
        }
        if let Some(since) = self.held_since {
            let now = pos.map(|p| p + (n as f64 / rate) * tempo / 60.0);
            let waited = self.samples + n as i64 - self.held_at > (rate * 0.2) as i64;
            if (!daw_playing && self.was_daw_playing) || waited || now.is_none_or(|b| b - since >= 0.25 || b < since) {
                // no full ID came: the held notes start with what is known
                let by_channel = self.channels.count_ones() >= 2;
                for i in 0..self.held_len {
                    let (k, v, c, ended, hb, eb) = self.held[i];
                    let (bk, pg, _) = start_note(engine, d, route, self.last_assigned.as_ref(), by_channel, &mut self.recent, &mut self.last_track,
                        &self.midi_program, Some(hb), k, v, c);
                    shared::record(&self.handle, hb, k, v, ((bk as u32) << 16) | pg as u32);
                    if ended {
                        release(engine, route, k, c, now.map(|b| (b * shared::TICKS_PER_BEAT).round() as i64).unwrap_or(-1));
                        shared::record(&self.handle, eb, k, 0, 0);
                    }
                }
                self.held_len = 0;
                self.held_since = None;
            }
        }
        if at < n {
            engine.render(&mut left[at..n], &mut right[at..n]);
        }
        for i in 0..n {
            let g = self.params.gain.smoothed.next();
            left[i] *= g;
            right[i] *= g;
        }

        let voices = engine.active();
        self.handle.voices.store(voices, Ordering::Relaxed);
        if let Some(mut s) = shared::shared().try_lock() {
            if playing && !self.was_playing {
                s.peak_voices = 0;
            }
            s.transport.playing = playing;
            s.transport.tempo = tempo;
            s.transport.loop_beats = loop_beats;
            s.transport.pos_beats = pos.unwrap_or(0.0);
            if playing {
                let total: usize = s.handles.iter().map(|h| h.voices.load(Ordering::Relaxed)).sum();
                s.peak_voices = s.peak_voices.max(total);
            }
        }
        if let (true, Some(p)) = (playing, pos) {
            shared::record_tempo(&self.handle, p, tempo);
        }
        self.was_playing = playing;
        self.was_daw_playing = daw_playing;
        self.samples += n as i64;
        self.last_pos = pos.map(|p| p + (n as f64 / rate) * tempo / 60.0);
        ProcessStatus::Normal
    }

    fn editor(&mut self, _executor: AsyncExecutor<Self>) -> Option<Box<dyn Editor>> {
        let params = self.params.clone();
        let handle = self.handle.clone();
        create_egui_editor(
            self.params.editor_state.clone(),
            (),
            |_, _| {},
            move |ctx, setter, _| {
                ctx.request_repaint_after(Duration::from_millis(250));
                egui::CentralPanel::default().show(ctx, |ui| {
                  egui::ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| {
                    ui.heading("Sigma DS");
                    let Some(d) = data::get() else {
                        ui.colored_label(egui::Color32::LIGHT_RED, "Fant ikke lydfila sigma_ds.dat. Legg den ett av disse stedene:");
                        for p in data::searched() {
                            ui.monospace(p.display().to_string());
                        }
                        return;
                    };
                    let (conf, auto) = {
                        let s = shared::shared().lock();
                        (s.confirmed, s.auto)
                    };
                    match conf {
                        Some((si, _)) => {
                            ui.horizontal_wrapped(|ui| {
                                ui.label(egui::RichText::new(format!("Sang: {}", d.songs[si].title)).strong());
                                if auto {
                                    ui.small("(funnet fra tonene)");
                                    if ui.small_button("Feil sang").clicked() {
                                        shared::reject_song();
                                    }
                                }
                                if ui.small_button("Annen sang").clicked() {
                                    shared::forget_song();
                                }
                            });
                        }
                        None => {
                            ui.label("Trykk play fra takt 1: MIDI-fila fra nettsiden har en ID, og hvert spor får lyden sin med en gang. Spiller du fra et annet sted, finner den sangen etter noen toner.");
                            song_picker(ui, &d);
                        }
                    }
                    status(ui, &handle);
                    save_row(ui, &d);
                    ui.separator();

                    // this track
                    let assigned = handle.assigned.lock().as_ref().map(|a| (a.song, a.track));
                    let sounding = handle.sounding.load(Ordering::Relaxed);
                    ui.label(egui::RichText::new("Dette sporet").strong());
                    let whole = matches!(assigned, Some((_, None))) && handle.manual().is_none();
                    match assigned {
                        Some((si, Some(ti))) => {
                            let sg = &d.songs[si];
                            ui.label(format!("Spor {} av {}: {}", ti + 1, sg.tracks.len(), program_label(&d, sg.bank, sg.tracks[ti].main_program)));
                        }
                        Some((si, None)) => {
                            // the DAW put the whole song on this one track: say so, and how to get one track per instrument
                            let n = handle.tracks_played.load(Ordering::Relaxed).max(2);
                            egui::Frame::group(ui.style())
                                .fill(egui::Color32::from_rgb(90, 30, 30))
                                .stroke(egui::Stroke::new(2.0_f32, egui::Color32::from_rgb(230, 90, 80)))
                                .show(ui, |ui| {
                                    ui.label(
                                        egui::RichText::new(format!("⚠ Hele sangen ligger på ett spor ({} instrumenter)", n))
                                            .strong()
                                            .color(egui::Color32::WHITE),
                                    );
                                    ui.label("Få ett spor per instrument: slett sporet og importer MIDI-fila på nytt.");
                                    ui.label(
                                        egui::RichText::new("FL: File → Import → MIDI file → huk av «Create one channel per track»")
                                            .strong()
                                            .color(egui::Color32::WHITE),
                                    );
                                    ui.label("(ikke dra fila inn i Channel rack eller piano roll)");
                                    ui.label(egui::RichText::new("Ableton: dra fila inn i Arrangement, ikke inn på et spor").strong().color(egui::Color32::WHITE));
                                    ui.small(format!("Til da får hver tone lyden til sitt spor i «{}».", d.songs[si].title));
                                });
                        }
                        None if conf.is_some() && handle.manual().is_none() => {
                            ui.label("Finner sporet når det spiller ...");
                        }
                        _ => {}
                    }
                    if sounding != u32::MAX && !whole {
                        ui.label(format!("Lyd nå: {}", program_label(&d, (sounding >> 16) as u16, (sounding & 0xFFFF) as u16)));
                    }
                    let song_bank = conf.map(|(si, _)| d.songs[si].bank);
                    let current = handle.manual();
                    let text = match current {
                        Some((b, p)) => program_label(&d, b, p),
                        None => "Automatisk (fra sangen)".to_string(),
                    };
                    egui::ComboBox::from_id_salt("sound")
                        .selected_text(text)
                        .width(300.0)
                        .show_ui(ui, |ui| {
                            let mut pick: Option<Option<(u16, u16)>> = None;
                            if ui.selectable_label(current.is_none(), "Automatisk (fra sangen)").clicked() {
                                pick = Some(None);
                            }
                            let mut banks = vec![700u16];
                            if let Some(b) = song_bank {
                                if b != 700 {
                                    banks.push(b);
                                }
                            }
                            for b in banks {
                                if let Some(bank) = d.bank(b) {
                                    for (p, prog) in bank.programs.iter().enumerate() {
                                        if prog.regions.is_empty() || (b != 700 && p < 60 && prog.name.is_empty()) {
                                            continue;
                                        }
                                        let id = (b, p as u16);
                                        if ui.selectable_label(current == Some(id), program_label(&d, b, p as u16)).clicked() {
                                            pick = Some(Some(id));
                                        }
                                    }
                                }
                            }
                            if let Some(choice) = pick {
                                let v = choice.map(|(b, p)| ((b as u32) << 16) | p as u32).unwrap_or(u32::MAX);
                                handle.manual.store(v, Ordering::Relaxed);
                                params.saved.write().manual = choice;
                            }
                        });
                    ui.separator();

                    // the checklist
                    ui.label(egui::RichText::new("Huskeliste for DS-en").strong());
                    for c in shared::checklist(&d) {
                        ui.horizontal(|ui| {
                            let (sym, col) = match c.ok {
                                Some(true) => ("✔", egui::Color32::from_rgb(90, 200, 110)),
                                Some(false) => ("✖", egui::Color32::from_rgb(230, 90, 80)),
                                None => ("•", egui::Color32::GRAY),
                            };
                            ui.colored_label(col, sym);
                            ui.label(c.text);
                        });
                    }
                    let mut fx = shared::shared().lock().no_effects;
                    if ui.checkbox(&mut fx, "Jeg har ikke lagt effekter etter Sigma DS").changed() {
                        shared::shared().lock().no_effects = fx;
                    }
                    ui.separator();
                    ui.horizontal(|ui| {
                        ui.label("Volum");
                        ui.add(widgets::ParamSlider::for_param(&params.gain, setter));
                    });
                    // the game's own controls for this track: automate these (FL: right-click > Create automation clip),
                    // not FL's channel volume/pan, which never reach the saved MIDI
                    egui::CollapsingHeader::new("Spillets kontroller (kan automatiseres, lagres med)").default_open(false).show(ui, |ui| {
                        for (label, p) in [("Spor-volum", &params.vol), ("Panorering", &params.pan), ("Uttrykk", &params.expr), ("Vibrato", &params.vib)] {
                            ui.horizontal(|ui| {
                                ui.label(label);
                                ui.add(widgets::ParamSlider::for_param(p, setter));
                            });
                        }
                        ui.horizontal(|ui| {
                            ui.label("Pitch bend");
                            ui.add(widgets::ParamSlider::for_param(&params.bend, setter));
                        });
                        ui.small("Urørt spiller sangens egne verdier. Bruk disse i stedet for DAW-ens volum/pan-knapper: de kommer med i «Lagre MIDI for nettsiden» og i spillet.");
                    });
                    ui.separator();
                    tutorial(ui, conf.is_none());
                  });
                });
            },
        )
    }
}

/// Pick the game song by hand (when it is not found by itself): a search box and the songs that match.
fn song_picker(ui: &mut egui::Ui, d: &data::Data) {
    egui::CollapsingHeader::new("Velg sangen selv").default_open(false).show(ui, |ui| {
        let id = egui::Id::new("sigma-song-filter");
        let mut q: String = ui.memory_mut(|m| m.data.get_temp::<String>(id).unwrap_or_default());
        ui.add(egui::TextEdit::singleline(&mut q).hint_text("Søk, f.eks. Champion").desired_width(260.0));
        ui.memory_mut(|m| m.data.insert_temp(id, q.clone()));
        let ql = q.to_lowercase();
        let mut list: Vec<(usize, &data::Song)> =
            d.songs.iter().enumerate().filter(|(_, s)| ql.is_empty() || s.title.to_lowercase().contains(&ql) || s.name.to_lowercase().contains(&ql)).collect();
        list.sort_by(|a, b| a.1.title.cmp(&b.1.title));
        egui::ScrollArea::vertical().id_salt("songs").max_height(160.0).show(ui, |ui| {
            for (si, sg) in list.into_iter().take(80) {
                if ui.selectable_label(false, format!("{}  ({})", sg.title, sg.name)).clicked() {
                    shared::pick_song(si);
                }
            }
        });
    });
}

/// "Save MIDI for the website": what was played, each track named after the sound it had (FL's MIDI export loses the
/// sounds; Arvind 1 Dec 2026: "slik at når vi eksporterer det så blir det bra i nettsiden med en gang").
fn save_row(ui: &mut egui::Ui, d: &data::Data) {
    let id = egui::Id::new("sigma-saved");
    let (tracks, notes) = shared::recorded();
    ui.horizontal_wrapped(|ui| {
        if ui.button("Lagre MIDI for nettsiden").clicked() {
            let msg = match shared::save_midi(d) {
                Ok((p, t, n)) => format!("ok|{}|{} spor, {} toner", p.display(), t, n),
                Err(e) => format!("err|{e}"),
            };
            ui.memory_mut(|m| m.data.insert_temp(id, msg));
        }
        ui.small(if notes == 0 {
            "Spill sangen fra takt 1 til slutt, så lagre. Hvert spor får navnet til lyden sin.".to_string()
        } else {
            format!("Tatt opp: {notes} toner på {tracks} spor")
        });
    });
    if let Some(msg) = ui.memory(|m| m.data.get_temp::<String>(id)) {
        let parts: Vec<&str> = msg.splitn(3, '|').collect();
        if parts[0] == "ok" && parts.len() == 3 {
            ui.horizontal_wrapped(|ui| {
                ui.colored_label(egui::Color32::from_rgb(90, 200, 110), format!("Lagret ({}): last den opp på MUSIC-siden.", parts[2]));
                if ui.small_button("Vis fila").clicked() {
                    show_file(parts[1]);
                }
            });
            ui.small(parts[1]);
        } else if parts.len() >= 2 {
            ui.colored_label(egui::Color32::from_rgb(230, 90, 80), parts[1]);
        }
    }
}

/// Shows a file in Finder / Explorer.
fn show_file(path: &str) {
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg("-R").arg(path).spawn();
    #[cfg(target_os = "windows")]
    let _ = std::process::Command::new("explorer").arg(format!("/select,{path}")).spawn();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let _ = path;
}

/// What this track gets from the DAW, in one grey line (a screenshot of it tells us what went wrong).
fn status(ui: &mut egui::Ui, h: &Handle) {
    let g = &h.diag;
    let notes = g.notes.load(Ordering::Relaxed);
    let ids = g.id_notes.load(Ordering::Relaxed);
    let read = h.id_assign.load(Ordering::Relaxed) != u64::MAX;
    let pos = ["ingen", "takt fra DAW", "samples fra DAW", "egen klokke"][g.pos_kind.load(Ordering::Relaxed).min(3) as usize];
    let text = if notes == 0 {
        "Får ingen toner ennå: trykk play.".to_string()
    } else {
        format!(
            "Toner inn: {} · ID: {} · DAW spiller: {} · posisjon: {}",
            notes,
            if read { "lest ✓".to_string() } else if ids > 0 { format!("{} av 4 toner", ids.min(4)) } else { "ingen (spill fra takt 1)".to_string() },
            if g.daw_playing.load(Ordering::Relaxed) { "ja" } else if g.playing.load(Ordering::Relaxed) { "nei (ser at den spiller)" } else { "nei" },
            pos
        )
    };
    ui.small(text);
}

/// The short guide in the window: open until a song is chosen.
fn tutorial(ui: &mut egui::Ui, open: bool) {
    egui::CollapsingHeader::new(egui::RichText::new("Slik bruker du Sigma DS").strong())
        .default_open(open)
        .show(ui, |ui| {
            for (n, text) in [
                "Last ned sangens MIDI fra MUSIC på nettsiden.",
                "FL: File → Import → MIDI file, huk av «Create one channel per track». Ableton: dra fila inn i Arrangement. Da får hvert instrument sitt eget spor.",
                "Sett Sigma DS på hvert spor.",
                "Trykk play fra takt 1: hvert spor får riktig lyd med en gang (ID-en er fire bittesmå toner helt nederst i starten av hvert spor: ikke slett dem). Huskelista haker av selv. Løkka = loop-området.",
                "Ferdig? Spill fra takt 1 til slutt og trykk «Lagre MIDI for nettsiden». Fila havner i Musikk → Sigma DS, med riktig lyd på hvert spor. (FLs egen MIDI-eksport mister lydene.)",
                "Virker noe ikke? Send oss fila Musikk → Sigma DS → logg.txt: den viser hva DAW-en sender pluginen.",
            ]
            .iter()
            .enumerate()
            {
                ui.horizontal_wrapped(|ui| {
                    ui.label(egui::RichText::new(format!("{}.", n + 1)).strong());
                    ui.label(*text);
                });
            }
        });
}

impl ClapPlugin for SigmaDs {
    const CLAP_ID: &'static str = "no.sigma.sigma-ds";
    const CLAP_DESCRIPTION: Option<&'static str> = Some("The game's DS instruments, song recognition and a DS checklist");
    const CLAP_MANUAL_URL: Option<&'static str> = None;
    const CLAP_SUPPORT_URL: Option<&'static str> = None;
    const CLAP_FEATURES: &'static [ClapFeature] = &[ClapFeature::Instrument, ClapFeature::Synthesizer, ClapFeature::Stereo];
}

impl Vst3Plugin for SigmaDs {
    const VST3_CLASS_ID: [u8; 16] = *b"SigmaDsGameSynth";
    const VST3_SUBCATEGORIES: &'static [Vst3SubCategory] = &[Vst3SubCategory::Instrument, Vst3SubCategory::Synth];
}

nih_export_clap!(SigmaDs);
nih_export_vst3!(SigmaDs);
