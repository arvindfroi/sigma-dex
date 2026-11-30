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
    midi_program: Option<u16>,
    was_playing: bool,
    /// the last assignment seen (the audio thread only try-locks it; a busy lock must not drop a note to the piano)
    last_assigned: Option<(usize, usize, i64)>,
}

#[derive(Params)]
struct SigmaParams {
    #[persist = "editor-state"]
    editor_state: Arc<EguiState>,
    #[persist = "sigma"]
    saved: Arc<parking_lot::RwLock<Saved>>,
    #[id = "gain"]
    gain: FloatParam,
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
        });
        SigmaDs {
            handle: shared::register(saved),
            params,
            engine: None,
            data: None,
            rate: 44100.0,
            midi_program: None,
            was_playing: false,
            last_assigned: None,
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
            if let (Some(seq), Some(tn)) = (sv.song_seq, sv.track_number) {
                if let Some(si) = d.songs.iter().position(|s| s.seq == seq) {
                    if let Some(ti) = d.songs[si].tracks.iter().position(|t| t.number == tn) {
                        *self.handle.assigned.lock() = Some((si, ti, sv.offset));
                        let mut s = shared::shared().lock();
                        if s.confirmed.is_none() {
                            s.confirmed = Some((si, sv.offset));
                        }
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
        let playing = t.playing;
        let tempo = t.tempo.unwrap_or(120.0);
        let pos = t.pos_beats();
        let loop_beats = t.loop_range_beats();
        if let Some(a) = self.handle.assigned.try_lock() {
            self.last_assigned = *a;
        }
        let assigned = self.last_assigned;
        let manual = self.handle.manual();
        let rate = self.rate as f64;

        let (left, right) = out.split_at_mut(1);
        let (left, right) = (&mut left[0][..], &mut right[0][..]);
        let mut at = 0usize;
        while let Some(ev) = context.next_event() {
            let time = (ev.timing() as usize).min(n);
            if time > at {
                engine.render(&mut left[at..time], &mut right[at..time]);
                at = time;
            }
            match ev {
                NoteEvent::NoteOn { note, velocity, .. } if velocity <= 0.0 => engine.note_off(note),
                NoteEvent::NoteOn { note, velocity, .. } => {
                    let vel = ((velocity * 127.0).round() as u8).clamp(1, 127);
                    let beat = pos.map(|p| p + (time as f64 / rate) * tempo / 60.0);
                    if playing {
                        if let Some(b) = beat {
                            shared::log_note(&self.handle, b, note);
                        }
                    }
                    let (bank, prog) = if let Some(m) = manual {
                        m
                    } else if let Some((si, ti, off)) = assigned {
                        let sg = &d.songs[si];
                        engine.seq_volume = sg.volume;
                        // (a host without a song position: the track's first sound)
                        let tick = beat.map(|b| (b * shared::TICKS_PER_BEAT).round() as i64 + off).unwrap_or(0);
                        (sg.bank, sg.tracks[ti].program_at(tick))
                    } else {
                        (700, self.midi_program.unwrap_or(0))
                    };
                    if manual.is_some() || assigned.is_none() {
                        engine.seq_volume = 127;
                    }
                    self.handle.sounding.store(((bank as u32) << 16) | prog as u32, Ordering::Relaxed);
                    engine.note_on(note, vel, bank, prog);
                }
                NoteEvent::NoteOff { note, .. } | NoteEvent::Choke { note, .. } => engine.note_off(note),
                NoteEvent::MidiCC { cc, value, .. } => engine.cc(cc, (value * 127.0).round() as u8),
                NoteEvent::MidiPitchBend { value, .. } => engine.pitch_bend(value),
                NoteEvent::MidiProgramChange { program, .. } => self.midi_program = Some(program as u16),
                _ => {}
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
        self.was_playing = playing;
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
                    let (cand, conf) = {
                        let s = shared::shared().lock();
                        (s.candidate, s.confirmed)
                    };
                    match (conf, cand) {
                        (Some((si, _)), _) => {
                            ui.horizontal(|ui| {
                                ui.label(egui::RichText::new(format!("Sang: {}", d.songs[si].title)).strong());
                                if ui.small_button("Annen sang").clicked() {
                                    shared::forget_song();
                                }
                            });
                        }
                        (None, Some(c)) => {
                            egui::Frame::group(ui.style()).show(ui, |ui| {
                                ui.label(egui::RichText::new(format!("Er dette «{}»?", d.songs[c.song].title)).size(20.0).strong());
                                ui.label(format!("{} av {} toner passer ({})", c.votes, c.heard, d.songs[c.song].name));
                                ui.horizontal(|ui| {
                                    if ui.button(egui::RichText::new("  Ja  ").size(16.0)).clicked() {
                                        shared::confirm(true);
                                    }
                                    if ui.button(egui::RichText::new("  Nei  ").size(16.0)).clicked() {
                                        shared::confirm(false);
                                    }
                                });
                            });
                        }
                        (None, None) => {
                            ui.label("Trykk play, så finner jeg ut hvilken sang det er.");
                            ui.label("Lager du en ny sang, velg lyd for sporet under.");
                        }
                    }
                    ui.separator();

                    // this track
                    let assigned = *handle.assigned.lock();
                    let sounding = handle.sounding.load(Ordering::Relaxed);
                    ui.label(egui::RichText::new("Dette sporet").strong());
                    match assigned {
                        Some((si, ti, _)) => {
                            ui.label(format!("Spor {} i sangen", d.songs[si].tracks[ti].number));
                        }
                        None if conf.is_some() && handle.manual().is_none() => {
                            ui.label("Finner sporet når det spiller ...");
                        }
                        _ => {}
                    }
                    if sounding != u32::MAX {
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
                    ui.separator();
                    tutorial(ui, conf.is_none());
                  });
                });
            },
        )
    }
}

/// The short guide in the window: open until a song is chosen.
fn tutorial(ui: &mut egui::Ui, open: bool) {
    egui::CollapsingHeader::new(egui::RichText::new("Slik bruker du Sigma DS").strong())
        .default_open(open)
        .show(ui, |ui| {
            for (n, text) in [
                "Importer sangens MIDI (fra MUSIC på nettsiden).",
                "Legg Sigma DS på hvert spor med noter.",
                "Trykk play → «Er dette …?» → Ja.",
                "Huskelista haker av selv. Løkka = loop-området i DAW-en.",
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
