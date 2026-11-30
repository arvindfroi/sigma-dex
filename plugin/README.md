# Sigma DS (plugin)

An instrument plugin (VST3 + CLAP, Rust, [nih-plug](https://github.com/robbert-vdh/nih-plug) at a pinned commit)
that plays the game's own DS music instruments, recognises which game song a MIDI is ("Er dette National Park?"),
gives every track its sound and keeps a DS checklist. One instance per DAW track; instances share state in-process.

- `sigma-ds/src/data.rs` reads `sigma_ds.dat` (built by `scripts/music/make_plugin_data.py` from the ROM): samples,
  the 39 music banks, 213 songs' notes. Looked for in the bundle's `Contents/Resources`, then `Documents/Sigma DS`,
  then `$SIGMA_DS_DATA`.
- `engine.rs` = Creature Maker's DS player (`cm/song/dsplay.lua`) per track: no sample smoothing, PSG squares/noise,
  envelope per driver frame, the driver's decibel sums and pan.
- `shared.rs` = instance registry, a background thread that votes (song, offset) from the notes heard, assigns each
  instance its track, and the checklist.
- `lib.rs` = the plugin and its egui window.

Build (Mac):

    cargo xtask bundle sigma_ds --release
    # then put the data file in the bundle and re-sign (ad-hoc):
    mkdir -p "target/bundled/Sigma DS.vst3/Contents/Resources"
    cp ../musikk_kit/sigma_ds.dat "target/bundled/Sigma DS.vst3/Contents/Resources/"
    codesign --force --deep --sign - "target/bundled/Sigma DS.vst3"

Checks without a DAW (`SIGMA_DS_DATA=../musikk_kit/sigma_ds.dat`):

    cargo run --release --example check -- recognise            # every song, clip moved, 15 % notes changed
    cargo run --release --example check -- falsealarm           # 500 made-up songs must not be offered a game song
    cargo run --release --example check -- render SONG.mid SEQ_NAME SECONDS OUT.wav
    cargo run --release --offline --example host -- "target/bundled/Sigma DS.clap/Contents/MacOS/Sigma DS" SONG.mid 20

Windows: `build_windows.ps1` on the Legion (Rust + llvm-mingw on D:, target x86_64-pc-windows-gnullvm, static
unwind; the VST3 needs only Windows' own DLLs). The same test host passed there (9/9 instances, state, clean close).

Recognition guards: at least 16 notes heard, 60 % of them fitting one (song, offset), and at least 8 different keys
among the fitting notes (a kick/snare/hi-hat loop fit half the battle songs; 500 made-up songs: 0 offered a game song).
The background thread stops and is joined when the last instance closes (a DAW may unload the DLL right after).

Results 2026-11-30: 171/213 songs right + 36 onto an identical-note copy, 3 onto a near copy (Nei -> next), 3 short jingles no
answer; 1584/1603 tracks assigned right; engine vs the DS player: notes 0.99, spectrum 0.85-0.92, level 0.99-1.03.
The data file holds Nintendo's sounds and songs: never in git. Arvind chose (30 Nov) to share the plugin zips and the
song previews/MIDI openly, as files of the `music-v1` release on arvindfroi/sigma-dex.
