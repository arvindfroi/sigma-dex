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

v0.4 (2026-12-01; Arvind watched an FL producer's stream: split tracks, "den oppdaget ingenting", then everything
Grand Piano on the website):
- Not trusting the DAW to say it all: position = the DAW's beats, else its samples at the tempo, else the plugin's own
  clock (shared start, then samples processed); playing = the DAW says so, or its position moves, or (no position)
  notes come. Notes of a block before the position is seen moving are kept and recorded once it moves; an ID being
  read is not reset when "playing" is seen a block late. All-off only when the DAW itself says it stopped.
- Found from the notes = taken at once (no Ja button no one sees in 16 windows), "Feil sang" undoes it, "Velg sangen
  selv" picks it by hand. A tick either way counts in recognise/which_track (FL's grid is 96, ours 48).
- A grey status line per instance (notes in, ID read, DAW playing, position from) and a log file,
  ~/Music/Sigma DS/logg.txt (Windows: %USERPROFILE%\Music\Sigma DS), written by the brain thread: a line per instance
  when anything changes. Testers send it when something does not work.
- "Lagre MIDI for nettsiden": every instance records what it played (note, beat, the sound each note had; play from
  bar 1 = new take; a part played again keeps its last take) and the button writes one MIDI (48 ticks per beat, the
  DAW's tempo, its loop region as "loop start"/"loop end" marks, the song's hidden ID on one-game-track tracks), one
  track per DAW track and sound, named "Trumpet [722:29]": the website plays that exact sound (`sound_tag` in
  sigma-web). FL's own MIDI export loses the sounds (Prepare for MIDI export = program 0 everywhere, names
  "Sigma DS #2"), and in Pattern mode exports one pattern (~2 s).
- Test host switches for FL-like hosts: SIGMA_DS_HOST_NOT_PLAYING, _NO_POS, _COARSE (event times at block start),
  _VEL128, _NO_IDS; SIGMA_DS_TEST_SAVE=file writes the recording when the first instance closes;
  every_note.py with EVERY_NOTE_TWO_PASS=1 (first play only listens).
- The ID is read by the times its notes came, else by their order alone (`decode_id_any`: four equal groups), for a
  host that gives every event in a block one time. (A first try that started a new moment after each ID note-off broke
  whole songs on one track: 1 %; fixed.)
- Results 2026-12-01 (every_note.py, all 213 songs): tracks 251207/251207, pc 251207/251207, merged 99.992 % (as
  v0.3.1); no "playing" flag 251207/251207; no IDs, second play 97.7 % (the rest: songs whose notes are another song's,
  which only the ID tells apart); no position + no playing flag + event times at block start + velocity /128, sound
  per track and key 98.8 % (merged with coarse times 99.3 %). Recognition 171 + 36 copies, 0/500 false alarms, tracks
  1589/1603. The saved MIDI of Champion: Windows byte-identical to Mac; the website plays every track with its tagged
  sound, finds the song by its ID, all game checks pass incl. the loop from the DAW's loop region.

v0.4.1 (2026-12-01; Arvind: "volum- og pan-automasjon og pitch bend ... gjør det"):
- Knobs a DAW can automate, the game's own controls for the track: Spor-volum (CC7), Panorering (CC10), Uttrykk
  (CC11), Vibrato (CC1), Pitch bend (±12 semitones, bend range 12 by RPN). Untouched, the song's own values play.
  FL's channel volume/pan act after the plugin and never reach the saved MIDI: automate these instead.
- The save records the controls each track played with: the song's own curves when the DAW sends notes only (FL),
  the DAW's CCs and bends (Logic, Ableton), and the knobs; only changes, the last value per tick wins, the first values
  at the song's start. Champion saved from notes only, played by the website engine vs the website's own MIDI:
  loudness 0.999, envelope 0.9995, same left/right balance, 88 % of samples identical (without controls: 1.108 / 0.979,
  pan off). Logic-style (the file's CCs sent) saves the file's own control lists.
- Test host: SIGMA_DS_HOST_KNOB="Panorering=24@8;Pitch bend=0.583@24" (CLAP values: an int knob's index from its
  minimum, a float knob's 0..1), and pitch bends sent in pc mode.

v0.4.2 (2026-12-01): first real DAW test. Waveform Free 14.1 on this Mac (VST3), Arceus imported as 9 tracks, Sigma DS
on each: every instance read its hidden ID at once (Arceus track 1..9, the right one per track), Waveform sends its
playing flag and beats; the recording held all 827 notes on 9 tracks; the saved MIDI (12 tracks, a sound tag each,
the IDs) is found as Arceus by the website and passes every game check but the loop (none set); website render vs the
game MIDI: loudness 1.04, envelope 0.998, balance 0.588/0.583. Fixes from it: the status line's tick was a glyph the
window's font lacks (now ✔); the save is named "<song> - min versjon.mid" (it had become "Arceus 2.mid" beside the
game song's own Arceus.mid). The first click into the plugin window only focuses it in Waveform.
