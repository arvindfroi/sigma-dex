//! A tiny test host: loads the built plugin bundle the way a DAW does (through its CLAP entry), runs a few instances
//! on a song's tracks with a playing transport, checks they make sound, and saves + loads their state.
//!   cargo run --release --offline --example host -- "target/bundled/Sigma DS.clap/Contents/MacOS/Sigma DS" SONG.mid SECONDS
#[path = "midi_read.rs"]
mod midi_read;
use clap_sys::audio_buffer::clap_audio_buffer;
use clap_sys::entry::clap_plugin_entry;
use clap_sys::events::*;
use clap_sys::ext::params::{clap_param_info, clap_plugin_params, CLAP_EXT_PARAMS};
use clap_sys::ext::state::{clap_plugin_state, CLAP_EXT_STATE};
use clap_sys::factory::plugin_factory::{clap_plugin_factory, CLAP_PLUGIN_FACTORY_ID};
use clap_sys::fixedpoint::CLAP_BEATTIME_FACTOR;
use clap_sys::host::clap_host;
use clap_sys::plugin::clap_plugin;
use clap_sys::process::clap_process;
use clap_sys::stream::{clap_istream, clap_ostream};
use clap_sys::version::CLAP_VERSION;
use midi_read::*;
use std::ffi::{c_char, c_void, CString};
use std::ptr::null;

unsafe extern "C" fn host_ext(_: *const clap_host, _: *const c_char) -> *const c_void {
    null()
}
unsafe extern "C" fn host_nop(_: *const clap_host) {}

enum HostEv {
    Note(clap_event_note),
    Midi(clap_event_midi),
    Param(clap_event_param_value),
}
struct Events(Vec<HostEv>);
unsafe extern "C" fn ev_size(l: *const clap_input_events) -> u32 {
    let ev: &Events = &*((*l).ctx as *const Events);
    ev.0.len() as u32
}
unsafe extern "C" fn ev_get(l: *const clap_input_events, i: u32) -> *const clap_event_header {
    let ev: &Events = &*((*l).ctx as *const Events);
    match &ev.0[i as usize] {
        HostEv::Note(n) => &n.header,
        HostEv::Midi(m) => &m.header,
        HostEv::Param(p) => &p.header,
    }
}
unsafe extern "C" fn out_push(_: *const clap_output_events, _: *const clap_event_header) -> bool {
    true
}
unsafe extern "C" fn os_write(s: *const clap_ostream, buf: *const c_void, n: u64) -> i64 {
    let v = &mut *((*s).ctx as *mut Vec<u8>);
    v.extend_from_slice(std::slice::from_raw_parts(buf as *const u8, n as usize));
    n as i64
}
unsafe extern "C" fn is_read(s: *const clap_istream, buf: *mut c_void, n: u64) -> i64 {
    let (v, at) = &mut *((*s).ctx as *mut (Vec<u8>, usize));
    let k = (n as usize).min(v.len() - *at);
    std::ptr::copy_nonoverlapping(v[*at..].as_ptr(), buf as *mut u8, k);
    *at += k;
    k as i64
}

/// The plugin library opened and its CLAP entry found, as a DAW does it.
#[cfg(unix)]
unsafe fn open_entry(lib: &str) -> *const clap_plugin_entry {
    let path = CString::new(lib).unwrap();
    let h = libc::dlopen(path.as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL);
    assert!(!h.is_null(), "dlopen failed");
    libc::dlsym(h, b"clap_entry\0".as_ptr() as *const c_char) as *const clap_plugin_entry
}
#[cfg(windows)]
unsafe fn open_entry(lib: &str) -> *const clap_plugin_entry {
    #[link(name = "kernel32")]
    extern "system" {
        fn LoadLibraryW(name: *const u16) -> *mut c_void;
        fn GetProcAddress(module: *mut c_void, name: *const c_char) -> *const c_void;
    }
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = std::ffi::OsStr::new(lib).encode_wide().chain(std::iter::once(0)).collect();
    let h = LoadLibraryW(wide.as_ptr());
    assert!(!h.is_null(), "LoadLibraryW failed");
    GetProcAddress(h, b"clap_entry\0".as_ptr() as *const c_char) as *const clap_plugin_entry
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (lib, midi, secs) = (&args[1], &args[2], args[3].parse::<f64>().unwrap());
    // tracks: one instance per MIDI track (default); merged: ONE instance gets every note on channel 1 (FL's import
    // without "one channel per track"); channels: one instance, the MIDI file's channels kept
    let mode = args.get(4).map(String::as_str).unwrap_or("tracks").to_string();
    let wav_out = args.get(5).cloned();
    unsafe {
        let path = CString::new(lib.as_str()).unwrap();
        eprintln!("[1] loading {lib}");
        let entry = open_entry(lib);
        eprintln!("[2] entry {:?}", entry);
        assert!(!entry.is_null(), "no clap_entry");
        assert!(((*entry).init.unwrap())(path.as_ptr()), "entry init failed");
        eprintln!("[3] entry init ok");
        let factory = ((*entry).get_factory.unwrap())(CLAP_PLUGIN_FACTORY_ID.as_ptr()) as *const clap_plugin_factory;
        eprintln!("[4] factory {:?}", factory);
        let desc = ((*factory).get_plugin_descriptor.unwrap())(factory, 0);
        eprintln!("[5] descriptor {:?}", desc);
        let id = (*desc).id;
        println!("plugin: {:?}", std::ffi::CStr::from_ptr((*desc).name));
        let name = CString::new("test host").unwrap();
        let host = Box::leak(Box::new(clap_host {
            clap_version: CLAP_VERSION,
            host_data: std::ptr::null_mut(),
            name: name.as_ptr(),
            vendor: name.as_ptr(),
            url: name.as_ptr(),
            version: name.as_ptr(),
            get_extension: Some(host_ext),
            request_restart: Some(host_nop),
            request_process: Some(host_nop),
            request_callback: Some(host_nop),
        }));

        let (evs, tempos, ppq) = read_midi(midi);
        let ntracks = evs.iter().map(|e| e.track).max().unwrap_or(0) + 1;
        // the tracks with notes: one plugin instance each
        let tracks: Vec<usize> =
            (0..ntracks).filter(|t| evs.iter().any(|e| e.track == *t && e.bytes[0] & 0xF0 == 0x90)).collect();
        let rate = 44100.0f64;
        let block = 512usize;
        let mut plugs: Vec<*const clap_plugin> = Vec::new();
        let n_inst = if mode == "tracks" { tracks.len() } else { 1 };
        for _ in 0..n_inst {
            eprintln!("[6] create");
            let p = ((*factory).create_plugin.unwrap())(factory, host, id);
            assert!(!p.is_null(), "create_plugin failed");
            eprintln!("[7] created, init");
            assert!(((*p).init.unwrap())(p), "plugin init failed");
            eprintln!("[8] activate");
            assert!(((*p).activate.unwrap())(p, rate, 1, block as u32), "activate failed");
            assert!(((*p).start_processing.unwrap())(p), "start_processing failed");
            plugs.push(p);
        }
        println!("{} instance(s), mode {mode}, {} tracks with notes", plugs.len(), tracks.len());
        let total = (secs * rate) as usize;
        let mut energy = vec![0f64; plugs.len()];
        let ev_sec: Vec<f64> = evs.iter().map(|e| seconds_at(e.tick, &tempos, ppq)).collect();
        let mut l = vec![0f32; block];
        let mut r = vec![0f32; block];
        let mut mix: Vec<f32> = Vec::new();
        // two passes, as a producer presses play twice: the first lets the plugin hear the song (and, with
        // SIGMA_DS_TEST_YES, answer Ja), the second is recorded
        let passes = if std::env::var_os("SIGMA_DS_ONE_PASS").is_some() { 1 } else { 2 };
        let send_pc = std::env::var_os("SIGMA_DS_SEND_PC").is_some();
        // FL-like quirks (1 Dec 2026, FL found nothing on a stream): no "playing" flag, no position at all, event
        // times at the block start, velocity out of 128, the hidden IDs gone
        let q = |k: &str| std::env::var_os(k).is_some();
        let (not_playing, no_pos, coarse, vel128, no_ids) =
            (q("SIGMA_DS_HOST_NOT_PLAYING"), q("SIGMA_DS_HOST_NO_POS"), q("SIGMA_DS_HOST_COARSE"), q("SIGMA_DS_HOST_VEL128"), q("SIGMA_DS_HOST_NO_IDS"));
        // SIGMA_DS_HOST_KNOB="Panorering=-40@4;Pitch bend=2@8": a knob set (automated) at a beat, on every instance
        let mut knobs: Vec<(String, f64, f64)> = std::env::var("SIGMA_DS_HOST_KNOB")
            .ok()
            .map(|v| {
                v.split(';')
                    .filter_map(|k| {
                        let (name, rest) = k.split_once('=')?;
                        let (val, at) = rest.split_once('@')?;
                        Some((name.to_string(), val.parse().ok()?, at.parse().ok()?))
                    })
                    .collect()
            })
            .unwrap_or_default();
        knobs.sort_by(|a, b| a.2.partial_cmp(&b.2).unwrap());
        // the knobs' param ids, by name
        let mut knob_ids: Vec<(u32, f64, f64)> = Vec::new();
        if !knobs.is_empty() {
            let ext = ((*plugs[0]).get_extension.unwrap())(plugs[0], CLAP_EXT_PARAMS.as_ptr()) as *const clap_plugin_params;
            assert!(!ext.is_null(), "no params extension");
            let n = ((*ext).count.unwrap())(plugs[0]);
            for (name, val, at) in &knobs {
                for i in 0..n {
                    let mut info: clap_param_info = std::mem::zeroed();
                    if ((*ext).get_info.unwrap())(plugs[0], i, &mut info) {
                        let nm = std::ffi::CStr::from_ptr(info.name.as_ptr()).to_string_lossy().to_string();
                        if &nm == name {
                            knob_ids.push((info.id, *val, *at));
                        }
                    }
                }
            }
            println!("knobs: {:?}", knob_ids);
        }
        // SIGMA_DS_HOST_LOOP=a,z: the DAW's loop region in beats
        let lp: Option<(f64, f64)> = std::env::var("SIGMA_DS_HOST_LOOP").ok().and_then(|v| {
            let (a, z) = v.split_once(',')?;
            Some((a.parse().ok()?, z.parse().ok()?))
        });
        for pass in 0..passes {
        if pass == 1 {
            std::thread::sleep(std::time::Duration::from_millis(2500));
            energy.iter_mut().for_each(|e| *e = 0.0);
        }
        let mut ev_i = 0usize;
        let mut pos = 0usize;
        while pos < total {
            let t0 = pos as f64 / rate;
            let t1 = (pos + block) as f64 / rate;
            // the transport at the block start: beats from the MIDI's tempo map
            let tick_now = {
                let (mut s, mut pt, mut us, mut tick) = (0.0, 0u64, 500000u32, 0f64);
                let mut done = false;
                for &(tt, u) in &tempos {
                    let seg = (tt - pt) as f64 / ppq as f64 * us as f64 / 1e6;
                    if s + seg > t0 {
                        tick = pt as f64 + (t0 - s) / (us as f64 / 1e6) * ppq as f64;
                        done = true;
                        break;
                    }
                    s += seg;
                    pt = tt;
                    us = u;
                }
                if !done {
                    tick = pt as f64 + (t0 - s) / (us as f64 / 1e6) * ppq as f64;
                }
                (tick, 60e6 / us as f64)
            };
            let transport = clap_event_transport {
                header: clap_event_header { size: std::mem::size_of::<clap_event_transport>() as u32, time: 0, space_id: CLAP_CORE_EVENT_SPACE_ID, type_: CLAP_EVENT_TRANSPORT, flags: 0 },
                flags: CLAP_TRANSPORT_HAS_TEMPO
                    | if no_pos { 0 } else { CLAP_TRANSPORT_HAS_BEATS_TIMELINE }
                    | if not_playing { 0 } else { CLAP_TRANSPORT_IS_PLAYING }
                    | if lp.is_some() { CLAP_TRANSPORT_IS_LOOP_ACTIVE } else { 0 },
                song_pos_beats: (tick_now.0 / ppq as f64 * CLAP_BEATTIME_FACTOR as f64) as i64,
                song_pos_seconds: 0,
                tempo: tick_now.1,
                tempo_inc: 0.0,
                loop_start_beats: lp.map(|l| (l.0 * CLAP_BEATTIME_FACTOR as f64) as i64).unwrap_or(0),
                loop_end_beats: lp.map(|l| (l.1 * CLAP_BEATTIME_FACTOR as f64) as i64).unwrap_or(0),
                loop_start_seconds: 0,
                loop_end_seconds: 0,
                bar_start: 0,
                bar_number: 0,
                tsig_num: 4,
                tsig_denom: 4,
            };
            let mut lists: Vec<Events> = plugs.iter().map(|_| Events(Vec::new())).collect();
            let beat_now = tick_now.0 / ppq as f64;
            for &(id, val, at) in &knob_ids {
                let beat_end = beat_now + block as f64 / rate * tick_now.1 / 60.0;
                if at >= beat_now && at < beat_end {
                    for l in lists.iter_mut() {
                        l.0.push(HostEv::Param(clap_event_param_value {
                            header: clap_event_header { size: std::mem::size_of::<clap_event_param_value>() as u32, time: 0, space_id: CLAP_CORE_EVENT_SPACE_ID, type_: CLAP_EVENT_PARAM_VALUE, flags: 0 },
                            param_id: id,
                            cookie: std::ptr::null_mut(),
                            note_id: -1,
                            port_index: -1,
                            channel: -1,
                            key: -1,
                            value: val,
                        }));
                    }
                }
            }
            while ev_i < evs.len() && ev_sec[ev_i] < t1 {
                let e = &evs[ev_i];
                let target = if mode == "tracks" { tracks.iter().position(|&t| t == e.track) } else { tracks.contains(&e.track).then_some(0) };
                if let Some(pi) = target {
                    let st = e.bytes[0] & 0xF0;
                    if send_pc && (st == 0xC0 || st == 0xB0 || st == 0xE0) {
                        // the file's program changes and controllers, as Logic sends them
                        let time = (((ev_sec[ev_i] - t0) * rate) as u32).min(block as u32 - 1);
                        let ch = if mode == "merged" { 0 } else { e.bytes[0] & 15 };
                        lists[pi].0.push(HostEv::Midi(clap_event_midi {
                            header: clap_event_header { size: std::mem::size_of::<clap_event_midi>() as u32, time, space_id: CLAP_CORE_EVENT_SPACE_ID, type_: CLAP_EVENT_MIDI, flags: 0 },
                            port_index: 0,
                            data: [st | ch, e.bytes[1], if st == 0xC0 { 0 } else { e.bytes[2] }],
                            // (0xE0: the pitch bend's two bytes as they are)
                        }));
                    }
                    let is_id = e.bytes[1] < 16 && (st == 0x80 || (st == 0x90 && e.bytes[2] <= 10));
                    if (st == 0x90 || st == 0x80) && !(no_ids && is_id) {
                        let on = st == 0x90 && e.bytes[2] > 0;
                        let time = if coarse { 0 } else { (((ev_sec[ev_i] - t0) * rate) as u32).min(block as u32 - 1) };
                        lists[pi].0.push(HostEv::Note(clap_event_note {
                            header: clap_event_header { size: std::mem::size_of::<clap_event_note>() as u32, time, space_id: CLAP_CORE_EVENT_SPACE_ID, type_: if on { CLAP_EVENT_NOTE_ON } else { CLAP_EVENT_NOTE_OFF }, flags: 0 },
                            note_id: -1,
                            port_index: 0,
                            channel: if mode == "merged" { 0 } else { (e.bytes[0] & 15) as i16 },
                            key: e.bytes[1] as i16,
                            velocity: e.bytes[2] as f64 / if vel128 { 128.0 } else { 127.0 },
                        }));
                    }
                }
                ev_i += 1;
            }
            let mut bl = vec![0f32; block * 2];
            for (pi, &p) in plugs.iter().enumerate() {
                l.fill(0.0);
                r.fill(0.0);
                let mut chans = [l.as_mut_ptr(), r.as_mut_ptr()];
                let mut out = clap_audio_buffer { data32: chans.as_mut_ptr(), data64: std::ptr::null_mut(), channel_count: 2, latency: 0, constant_mask: 0 };
                let inl = clap_input_events { ctx: &lists[pi] as *const Events as *mut c_void, size: Some(ev_size), get: Some(ev_get) };
                let outl = clap_output_events { ctx: std::ptr::null_mut(), try_push: Some(out_push) };
                let pr = clap_process {
                    steady_time: pos as i64,
                    frames_count: block as u32,
                    transport: &transport,
                    audio_inputs: null(),
                    audio_outputs: &mut out,
                    audio_inputs_count: 0,
                    audio_outputs_count: 1,
                    in_events: &inl,
                    out_events: &outl,
                };
                ((*p).process.unwrap())(p, &pr);
                energy[pi] += l.iter().chain(r.iter()).map(|x| (*x as f64) * (*x as f64)).sum::<f64>();
                for i in 0..block {
                    bl[2 * i] += l[i];
                    bl[2 * i + 1] += r[i];
                }
            }
            // (SIGMA_DS_RECORD_FIRST=1: record the very first play instead: is every track right from its first note?)
            if pass == if std::env::var_os("SIGMA_DS_RECORD_FIRST").is_some() || passes == 1 { 0 } else { 1 } {
                mix.extend_from_slice(&bl);
            }
            pos += block;
        }
        }
        if let Some(w) = &wav_out {
            let n = mix.len() / 2;
            let mut b = Vec::with_capacity(44 + n * 4);
            b.extend_from_slice(b"RIFF");
            b.extend_from_slice(&(36 + n as u32 * 4).to_le_bytes());
            b.extend_from_slice(b"WAVEfmt ");
            b.extend_from_slice(&16u32.to_le_bytes());
            b.extend_from_slice(&1u16.to_le_bytes());
            b.extend_from_slice(&2u16.to_le_bytes());
            b.extend_from_slice(&44100u32.to_le_bytes());
            b.extend_from_slice(&(44100u32 * 4).to_le_bytes());
            b.extend_from_slice(&4u16.to_le_bytes());
            b.extend_from_slice(&16u16.to_le_bytes());
            b.extend_from_slice(b"data");
            b.extend_from_slice(&(n as u32 * 4).to_le_bytes());
            for v in &mix {
                b.extend_from_slice(&((v.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes());
            }
            std::fs::write(w, b).unwrap();
            println!("recorded the second pass: {w}");
        }
        let sounding = energy.iter().filter(|e| **e > 1e-3).count();
        println!("{} s played; instances that made sound: {} of {}", secs, sounding, plugs.len());
        // the plugin's background thread had the notes; give it a moment
        std::thread::sleep(std::time::Duration::from_millis(1500));

        // state: save from the first instance, load into a new one
        let st = ((*plugs[0]).get_extension.unwrap())(plugs[0], CLAP_EXT_STATE.as_ptr()) as *const clap_plugin_state;
        assert!(!st.is_null(), "no state extension");
        let mut saved: Vec<u8> = Vec::new();
        let os = clap_ostream { ctx: &mut saved as *mut Vec<u8> as *mut c_void, write: Some(os_write) };
        assert!(((*st).save.unwrap())(plugs[0], &os), "state save failed");
        let p2 = ((*factory).create_plugin.unwrap())(factory, host, id);
        assert!(((*p2).init.unwrap())(p2));
        let st2 = ((*p2).get_extension.unwrap())(p2, CLAP_EXT_STATE.as_ptr()) as *const clap_plugin_state;
        let mut src = (saved.clone(), 0usize);
        let is = clap_istream { ctx: &mut src as *mut (Vec<u8>, usize) as *mut c_void, read: Some(is_read) };
        assert!(((*st2).load.unwrap())(p2, &is), "state load failed");
        println!("state: saved {} bytes and loaded them into a new instance: {}", saved.len(), String::from_utf8_lossy(&saved).chars().filter(|c| !c.is_control()).take(160).collect::<String>());
        for &p in plugs.iter().chain(std::iter::once(&(p2 as *const clap_plugin))) {
            if p != p2 {
                ((*p).stop_processing.unwrap())(p);
                ((*p).deactivate.unwrap())(p);
            }
            ((*p).destroy.unwrap())(p);
        }
        ((*entry).deinit.unwrap())();
        println!("all instances closed cleanly");
    }
}
