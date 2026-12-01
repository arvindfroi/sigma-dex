//! The game's instruments and songs, from the data file scripts/music/make_plugin_data.py builds from the ROM.
//! Loaded once and shared by every instance of the plugin in the DAW.

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

pub struct Sample {
    pub pcm: Vec<i16>,
    pub looped: bool,
    pub loop_start: u32,
    pub timer: u16,
}

#[derive(Clone, Copy)]
pub struct Region {
    pub lo: u8,
    pub hi: u8,
    /// 0 sample, 1 PSG square, 2 PSG noise
    pub kind: u8,
    /// sample index, or the square's duty (0..7)
    pub refr: u16,
    pub base: u8,
    pub attack: u8,
    pub decay: u8,
    pub sustain: u8,
    pub release: u8,
    pub pan: u8,
}

pub struct Program {
    pub name: String,
    pub regions: Vec<Region>,
}

pub struct Bank {
    pub id: u16,
    pub programs: Vec<Program>,
}

#[derive(Clone, Copy)]
pub struct Note {
    pub tick: u32,
    pub key: u8,
    pub vel: u8,
    pub dur: u32,
}

pub struct Track {
    pub number: u8,
    /// (tick, program) in order
    pub programs: Vec<(u32, u16)>,
    pub notes: Vec<Note>,
    /// the MIDI channel this track has in the website's MIDI file (0..15)
    pub channel: u8,
    /// the song's own controls over time, one list per kind (see CONTROL_KINDS): (tick, value) in order
    pub controls: [Vec<(u32, u8)>; 6],
    /// the program that plays most of the track's notes (its name names the track)
    pub main_program: u16,
}

/// volume, pan, expression, modulation depth, pitch bend (signed byte), bend range: the data file's control kinds
pub const CONTROL_KINDS: [u8; 6] = [7, 10, 11, 1, 0xE0, 0x65];
pub const CONTROL_DEFAULTS: [u8; 6] = [127, 64, 127, 0, 0, 2];

pub struct Song {
    pub seq: u16,
    pub name: String,
    pub title: String,
    pub bank: u16,
    pub bytes: u32,
    pub heap: u32,
    pub volume: u8,
    pub tempos: Vec<(u32, u16)>,
    pub loop_tick: i32,
    pub end_tick: u32,
    pub tracks: Vec<Track>,
}

impl Track {
    /// The program the track plays at `tick`: the last change at or before it; before any change the sound driver's
    /// default, program 0 (as the game plays it: Lighthouse has a note before its track's first program change).
    pub fn program_at(&self, tick: i64) -> u16 {
        let mut p = 0;
        for &(t, prog) in &self.programs {
            if (t as i64) <= tick {
                p = prog;
            } else {
                break;
            }
        }
        p
    }

    /// The song's value of control `kind` (an index into CONTROL_KINDS) at `tick`: its last change at or before it,
    /// else the driver's default.
    pub fn control_at(&self, kind: usize, tick: i64) -> u8 {
        let list = &self.controls[kind];
        let tick = tick.clamp(0, u32::MAX as i64) as u32;
        let i = list.partition_point(|&(t, _)| t <= tick);
        if i == 0 { CONTROL_DEFAULTS[kind] } else { list[i - 1].1 }
    }
}

impl Song {
    /// the track a MIDI channel of the website's MIDI file belongs to
    pub fn track_of_channel(&self, ch: u8) -> Option<usize> {
        self.tracks.iter().position(|t| t.channel == ch)
    }
}

pub struct Data {
    pub samples: Vec<Sample>,
    pub banks: Vec<Bank>,
    pub songs: Vec<Song>,
    pub path: PathBuf,
}

impl Data {
    pub fn bank(&self, id: u16) -> Option<&Bank> {
        self.banks.iter().find(|b| b.id == id)
    }

    /// The program as a song bank plays it: its own, else the basic bank's (the song banks share BANK_BASIC).
    pub fn program(&self, bank: u16, prog: u16) -> Option<&Program> {
        let own = self
            .bank(bank)
            .and_then(|b| b.programs.get(prog as usize))
            .filter(|p| !p.regions.is_empty());
        own.or_else(|| {
            self.bank(700)
                .and_then(|b| b.programs.get(prog as usize))
                .filter(|p| !p.regions.is_empty())
        })
    }
}

struct Reader<'a> {
    b: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let s = self.b.get(self.at..self.at + n)?;
        self.at += n;
        Some(s)
    }
    fn u8(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }
    fn u16(&mut self) -> Option<u16> {
        let s = self.take(2)?;
        Some(u16::from_le_bytes([s[0], s[1]]))
    }
    fn u32(&mut self) -> Option<u32> {
        let s = self.take(4)?;
        Some(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
    }
    fn i32(&mut self) -> Option<i32> {
        Some(self.u32()? as i32)
    }
    fn str(&mut self) -> Option<String> {
        let n = self.u8()? as usize;
        Some(String::from_utf8_lossy(self.take(n)?).into_owned())
    }
}

pub fn parse(bytes: &[u8], path: PathBuf) -> Option<Data> {
    let mut r = Reader { b: bytes, at: 0 };
    if r.take(4)? != b"SGDS" {
        return None;
    }
    let version = r.u32()?;
    if version != 1 && version != 2 {
        return None;
    }
    let n = r.u32()? as usize;
    let mut samples = Vec::with_capacity(n);
    for _ in 0..n {
        let len = r.u32()? as usize;
        let looped = r.u8()? != 0;
        let loop_start = r.u32()?;
        let timer = r.u16()?;
        let raw = r.take(len * 2)?;
        let pcm = raw.chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect();
        samples.push(Sample { pcm, looped, loop_start, timer });
    }
    let nb = r.u32()? as usize;
    let mut banks = Vec::with_capacity(nb);
    for _ in 0..nb {
        let id = r.u16()?;
        let np = r.u16()? as usize;
        let mut programs = Vec::with_capacity(np);
        for _ in 0..np {
            let name = r.str()?;
            let nr = r.u8()? as usize;
            let mut regions = Vec::with_capacity(nr);
            for _ in 0..nr {
                regions.push(Region {
                    lo: r.u8()?,
                    hi: r.u8()?,
                    kind: r.u8()?,
                    refr: r.u16()?,
                    base: r.u8()?,
                    attack: r.u8()?,
                    decay: r.u8()?,
                    sustain: r.u8()?,
                    release: r.u8()?,
                    pan: r.u8()?,
                });
            }
            programs.push(Program { name, regions });
        }
        banks.push(Bank { id, programs });
    }
    let ns = r.u32()? as usize;
    let mut songs = Vec::with_capacity(ns);
    for _ in 0..ns {
        let seq = r.u16()?;
        let name = r.str()?;
        let title = r.str()?;
        let bank = r.u16()?;
        let bytes = r.u32()?;
        let heap = r.u32()?;
        let volume = r.u8()?;
        let nt = r.u16()? as usize;
        let mut tempos = Vec::with_capacity(nt);
        for _ in 0..nt {
            tempos.push((r.u32()?, r.u16()?));
        }
        let loop_tick = r.i32()?;
        let end_tick = r.u32()?;
        let ntr = r.u8()? as usize;
        let mut tracks = Vec::with_capacity(ntr);
        for _ in 0..ntr {
            let number = r.u8()?;
            let np = r.u16()? as usize;
            let mut programs = Vec::with_capacity(np);
            for _ in 0..np {
                programs.push((r.u32()?, r.u16()?));
            }
            let nn = r.u32()? as usize;
            let mut notes = Vec::with_capacity(nn);
            for _ in 0..nn {
                notes.push(Note { tick: r.u32()?, key: r.u8()?, vel: r.u8()?, dur: r.u32()? });
            }
            let mut channel = (tracks.len() as u8).min(15);
            let mut controls: [Vec<(u32, u8)>; 6] = Default::default();
            if version >= 2 {
                channel = r.u8()?.min(15);
                let nc = r.u32()? as usize;
                for _ in 0..nc {
                    let (t, kind, v) = (r.u32()?, r.u8()?, r.u8()?);
                    if let Some(k) = CONTROL_KINDS.iter().position(|&x| x == kind) {
                        controls[k].push((t, v));
                    }
                }
            }
            let mut track = Track { number, programs, notes, channel, controls, main_program: 0 };
            let mut count: Vec<(u16, usize)> = Vec::new();
            for n in &track.notes {
                let p = track.program_at(n.tick as i64);
                match count.iter_mut().find(|c| c.0 == p) {
                    Some(c) => c.1 += 1,
                    None => count.push((p, 1)),
                }
            }
            track.main_program = count.iter().max_by_key(|c| c.1).map(|c| c.0).unwrap_or(0);
            tracks.push(track);
        }
        songs.push(Song { seq, name, title, bank, bytes, heap, volume, tempos, loop_tick, end_tick, tracks });
    }
    Some(Data { samples, banks, songs, path })
}

/// Where the data file may be: next to the plugin (inside the .vst3 bundle's Resources folder), then
/// Documents/Sigma DS, then $SIGMA_DS_DATA.
fn candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(p) = std::env::var("SIGMA_DS_DATA") {
        out.push(PathBuf::from(p));
    }
    if let Some(me) = own_path() {
        // .../Sigma DS.vst3/Contents/MacOS/Sigma DS  or  .../Sigma DS.vst3/Contents/x86_64-win/Sigma DS.vst3
        if let Some(contents) = me.parent().and_then(Path::parent) {
            out.push(contents.join("Resources").join("sigma_ds.dat"));
        }
        if let Some(dir) = me.parent() {
            out.push(dir.join("sigma_ds.dat"));
        }
    }
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        out.push(PathBuf::from(home).join("Documents").join("Sigma DS").join("sigma_ds.dat"));
    }
    out
}

#[cfg(unix)]
fn own_path() -> Option<PathBuf> {
    unsafe {
        let mut info: libc::Dl_info = std::mem::zeroed();
        if libc::dladdr(own_path as *const libc::c_void, &mut info) == 0 || info.dli_fname.is_null() {
            return None;
        }
        let c = std::ffi::CStr::from_ptr(info.dli_fname);
        Some(PathBuf::from(c.to_string_lossy().into_owned()))
    }
}

#[cfg(not(any(unix, windows)))]
fn own_path() -> Option<PathBuf> {
    None
}

#[cfg(windows)]
fn own_path() -> Option<PathBuf> {
    // GetModuleHandleExW(FROM_ADDRESS | UNCHANGED_REFCOUNT) + GetModuleFileNameW, without a windows crate
    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleExW(flags: u32, addr: *const u16, module: *mut *mut core::ffi::c_void) -> i32;
        fn GetModuleFileNameW(module: *mut core::ffi::c_void, name: *mut u16, size: u32) -> u32;
    }
    unsafe {
        let mut module = std::ptr::null_mut();
        if GetModuleHandleExW(0x4 | 0x2, own_path as *const u16, &mut module) == 0 {
            return None;
        }
        let mut buf = vec![0u16; 1024];
        let n = GetModuleFileNameW(module, buf.as_mut_ptr(), buf.len() as u32) as usize;
        if n == 0 {
            return None;
        }
        use std::os::windows::ffi::OsStringExt;
        Some(PathBuf::from(std::ffi::OsString::from_wide(&buf[..n])))
    }
}

static DATA: OnceLock<Option<Arc<Data>>> = OnceLock::new();

/// The data, loaded on first use (None when no file was found: the window then says where to put it).
pub fn get() -> Option<Arc<Data>> {
    DATA.get_or_init(|| {
        for p in candidates() {
            if let Ok(bytes) = std::fs::read(&p) {
                if let Some(d) = parse(&bytes, p.clone()) {
                    return Some(Arc::new(d));
                }
            }
        }
        None
    })
    .clone()
}

pub fn searched() -> Vec<PathBuf> {
    candidates()
}
