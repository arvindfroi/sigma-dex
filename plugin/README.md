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
- `sigma-web/` = the same engine and matching for the website (wasm, no nih-plug): plays a producer's uploaded MIDI
  with the game's sounds on the MUSIC page. Build: `cargo build --release -p sigma_web --target wasm32-unknown-unknown`;
  `scripts/music/make_music_site.py` puts it and the data file into `music_site.zip` (`engine/`).

The website's player (`sigma-web`, v0.2.1) also does the "game check" of an uploaded version: tracks <= 16, notes at
once <= 16, whole-number tempo 1-1023, the 48-steps-per-beat grid, a game sound for every track (picked on the site,
else by the song's notes, the name's number, a soundfont preset - the fan HGSS soundfont's numbers mapped through
`data/music/hg_sound_names_sf2.tsv` - the track's name, the MIDI channel), sounds in the song's own bank, effects the
game has, size against the song it replaces, and the loop (picked on the site in bars; suggested from loop marks in the
file, CC111, or the game song's own loop). With a loop it plays to the loop's end and the loop once more (the seam).

The hidden ID (v0.3, Arvind 1 Dec: "hver midi track har en identifier i starten ... så skal pluginen plukke opp på det"):
every track of the website's MIDI files starts with four tiny notes (velocity 1, one tick, ticks 0-3, keys 0-15, which no
game song plays): the track's place in the song, then the song's sequence number in three 4-bit pieces
(`sseq_to_midi.py id_notes`, `shared::decode_id`). Playing from bar 1, each instance knows its song and track from them
at once (a whole song on one track brings all IDs: the whole song); real notes that arrive in the few milliseconds before
the ID is complete are held back and then start with their own sound. The plugin never plays ID notes, nor logs them for
recognition; the website's player reads them too (all 2092 tracks of the 213 songs found by their ID). Without them
(playing from the middle, or IDs deleted) the plugin falls back to listening. First play of Champion battle from bar 1,
notes only: 0.97-0.98 like the full MIDI through the engine (tracks / one merged track), with no question.

Every note, end to end (v0.3.1, Arvind 1 Dec: "det viktigste er at den velger den riktige lyden 100 % ved å vite
sangen og bruke dataen i MIDI-filen"): `python3 every_note.py tracks|pc|merged` plays every note of all 213 songs'
website MIDI through the built plugin (the CLAP test host, one pass from bar 1, SIGMA_DS_TEST_LOG) and compares each
note's track and program with the MIDI file's own program changes. 2026-12-01: tracks (one instance per track, notes
only, as FL imports) 251207 of 251207 notes; pc (the file's program changes sent, as Logic does) 251207 of 251207;
merged (the whole song on one track) 251186 of 251207 (the rest are notes doubled in two tracks at the same tick and
key: both still sound, each with one of the two sounds). Fixed on the way: the ID read by the order its notes come in
(Title screen changes tempo inside its first ticks), a jump back only from half a beat (a tempo change inside a block
looked like one), and program 0 before a track's first program change (the driver's default; Lighthouse).

What one instance plays (v0.2, Arvind 1 Dec: "alt kommer på samme track ... lydene blir feil", "pass på at lydene ikke
kan gå feil nesten"): FL's MIDI import without "Create one channel per track" puts a whole song on one piano roll.
- One track: the song track with the most fitting notes, if it has (nearly) all of them and no other track is heard
  almost in full over the same stretch; a tie (a small track doubled inside a bigger one) goes to the one heard most fully.
- Whole song: each note is looked up at (song tick, key) and gets its own track's sound and part (volume, pan, bend);
  a note doubled in two tracks goes to both, one each; a changed note is paired with the game note near it that was not
  heard (after one play-through), a new one with the nearest note. Note-offs end the note whose game note ends then.
- More than one MIDI channel heard: the channels name the tracks (the website's MIDI files: data file v2 stores them).
- The song's own volume/pan/expression/modulation/bend per track (data file v2) wherever the DAW sends none (FL imports
  notes only); a CC the DAW sends wins for that part.

Build (Mac):

    cargo xtask bundle sigma_ds --release
    # then put the data file in the bundle and re-sign (ad-hoc):
    mkdir -p "target/bundled/Sigma DS.vst3/Contents/Resources"
    cp ../musikk_kit/sigma_ds.dat "target/bundled/Sigma DS.vst3/Contents/Resources/"
    codesign --force --deep --sign - "target/bundled/Sigma DS.vst3"

Checks without a DAW (`SIGMA_DS_DATA=../musikk_kit/sigma_ds.dat`):

    cargo run --release --example check -- recognise            # every song, clip moved, 15 % notes changed
    cargo run --release --example check -- falsealarm           # 500 made-up songs must not be offered a game song
    cargo run --release --example check -- merged               # whole songs on one track, tracks rewritten by half
    cargo run --release --example check -- render SONG.mid SEQ_NAME SECONDS OUT.wav
    cargo run --release --offline --example host -- "target/bundled/Sigma DS.clap/Contents/MacOS/Sigma DS" SONG.mid 20 [tracks|merged|channels] [OUT.wav]
    # (SIGMA_DS_TEST_YES=1 answers Ja by itself; the host plays twice and records the second pass)

Mac (all in one): `./build_mac.sh` builds the VST3, the AU for Logic and `musikk_kit/Sigma_DS_Mac.zip`, universal
(Apple chips + Intel; the Intel half is not run here: no Rosetta on this Mac). Users install with one Terminal line,
`curl -fsSL https://arvindfroi.github.io/sigma-dex/music/install_mac.sh | sh` (`scripts/music/install_mac.sh`, in
music_site.zip; the MUSIC page's MAC button copies it): it fetches the zip from the release with curl (so no
quarantine), copies the VST3 and the AU into ~/Library/Audio/Plug-Ins, the sample songs to ~/Music/Sigma DS, refreshes
the AU registry and runs `auval` (Arvind 1 Dec: Logic users did not get "run the same line again with that path"). The AU is
`au/CMakeLists.txt`: clap-wrapper (free-audio, MIT) turns the CLAP build into `Sigma DS.component` with the CLAP and its
data file inside (`Contents/PlugIns`); SDKs are plain clones in `~/sigma-toolchain/src` (clap, clap-wrapper,
AudioUnitSDK; the newest AudioUnitSDK needs C++23 and clap-wrapper's -Werror off). Checked 2026-12-01 with Apple's
`auval -v aumu Sgds Sigm` ("AU VALIDATION SUCCEEDED") and an AVAudioEngine offline render (notes sound).

Windows: `build_windows.ps1` on the Legion (Rust + llvm-mingw on D:, target x86_64-pc-windows-gnullvm, static
unwind; the VST3 needs only Windows' own DLLs). The same test host passed there (9/9 instances, state, clean close).

Recognition guards: at least 16 notes heard, 60 % of them fitting one (song, offset), and at least 8 different keys
among the fitting notes (a kick/snare/hi-hat loop fit half the battle songs; 500 made-up songs: 0 offered a game song).
The background thread stops and is joined when the last instance closes (a DAW may unload the DLL right after).

Results 2026-11-30: 171/213 songs right + 36 onto an identical-note copy, 3 onto a near copy (Nei -> next), 3 short jingles no
answer; 1584/1603 tracks assigned right; engine vs the DS player: notes 0.99, spectrum 0.85-0.92, level 0.99-1.03.
The data file holds Nintendo's sounds and songs: never in git. Arvind chose (30 Nov) to share the plugin zips and the
song previews/MIDI openly, as files of the `music-v1` release on arvindfroi/sigma-dex.

Results 2026-12-01 (v0.2): whole songs on one track: 210/210 taken as the whole song, 99.98 % of the notes with their own
track's sound (99.63 % when 5 % of the notes are changed; the changed ones 88 %); single tracks 2059/2070 their own sound
(the rest: tiny jingle tracks doubled inside another), tracks rewritten by half still one track 2006/2026; recognition
unchanged (171 + 36 copies, 0/500 false alarms). Champion battle through the built plugin, notes only (as FL imports):
one merged instance vs the full MIDI through the engine: spectrum 0.96, loudness 0.997; Windows build = Mac build (1.000).
