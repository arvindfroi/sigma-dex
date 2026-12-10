"""Sigma's own songs on the MUSIC tab (Arvind 2026-12-10: "når ting blir låst så finner du ut hvor og legger det inn på
nettsiden for meg").

data/music/sigma_songs.json is the hand-written list: one entry per LOCKED song. On the site each one sits on the game
song it takes over ("over": that song's seq), the way people's own versions do (Arvind: "det burde jo være over sangene
som de erstatter slik som emil har gjort"). What the site shows must give nothing away (Arvind: "det burde ikke vise hva
sanger som ble brukt i våres versjoner", and of "the champion battle against Blue ... and Gold at the Mt. Silver summit":
"slike ting er også en gigantisk spoiler!"):
  - "id" and "title" are plain (the id is the file name on the site), never the songs it is made from;
  - "where" says where it plays without naming who you fight or what happens there;
  - "replaces": seq -> the new "In Sigma" line for that game song, again without names;
  - "private" (what it is made from, exactly who hears it) and "src" (the locked MIDI and the render Arvind approved)
    live in PRIVATE, a file on Arvind's Mac outside git (the repo is public; Arvind 2026-12-10 "går fint" to taking
    the list of songs we used out of it). An entry may still be added with them; this script moves them there.

This script fills in the facts (length, loop, tempo, tracks, notes) from the MIDI, writes music/sigma/<id>.mp3 and a clean
copy of the MIDI (track names without their notes in brackets, only the loop markers, the song named by its title) as
music/sigma/<id>.mid into sigma_songs.zip and, with --upload, puts the zip in the music-v1 release (the renders use the
game's sounds, so like the game's own previews they are never committed). The Dex workflow unzips it into site/music.

Adding a song when it is locked: add its entry to sigma_songs.json, then
    python scripts/music/sigma_songs.py --upload
and commit sigma_songs.json.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import mido

ROOT = Path(__file__).resolve().parents[2]
LIST = ROOT / "data" / "music" / "sigma_songs.json"
PRIVATE = Path(os.environ.get("SIGMA_SONGS_PRIVATE",
                              "~/Sigma pokemon pc port attempt/musikk_kit/site_sigma/sigma_songs_private.json")).expanduser()
ZIP = ROOT / "music_sigma" / "sigma_songs.zip"


def facts(midi_path):
    m = mido.MidiFile(midi_path)
    now, loop_from, bpm, notes, tracks = 0.0, None, None, 0, 0
    for msg in m:                      # merged, .time in seconds
        now += msg.time
        if msg.type == "set_tempo" and bpm is None:
            bpm = round(mido.tempo2bpm(msg.tempo))
        if msg.is_meta and msg.type in ("marker", "text", "cue_marker") and msg.text.lower().startswith("loop start"):
            loop_from = round(now, 1)
    for t in m.tracks:
        n = sum(1 for x in t if x.type == "note_on" and x.velocity > 0)
        notes += n
        tracks += 1 if n else 0
    return {"seconds": round(m.length, 1), "loop_from": loop_from, "bpm": bpm or 120, "tracks": tracks, "notes": notes}


def clean_midi(src, dst, title):
    """The site's copy of the MIDI: nothing in it names the songs it is made from."""
    m = mido.MidiFile(src)
    for i, track in enumerate(m.tracks):
        keep = mido.MidiTrack()
        carry = 0
        for msg in track:
            if msg.is_meta and msg.type == "track_name":
                name = title if i == 0 else re.sub(r"\s*\(.*?\)\s*", " ", msg.name).strip() or "Track %d" % i
                msg = msg.copy(name=name)
            elif msg.is_meta and msg.type in ("instrument_name", "program_name", "device_name"):
                carry += msg.time
                continue
            elif msg.is_meta and msg.type in ("marker", "text", "cue_marker") and re.match(r"loop (start|end)", msg.text.lower().strip()):
                msg = msg.copy(text=re.match(r"loop (start|end)", msg.text.lower().strip()).group(0))
            elif msg.is_meta and hasattr(msg, "text"):
                carry += msg.time          # drop it, keep the timing of what follows
                continue
            keep.append(msg.copy(time=msg.time + carry))
            carry = 0
        track[:] = keep
        if i == 0 and not any(x.is_meta and x.type == "track_name" for x in track):
            track.insert(0, mido.MetaMessage("track_name", name=title, time=0))
    m.save(dst)


def seconds_of(audio):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(audio)],
                         capture_output=True, text=True, check=True).stdout
    return round(float(out.strip()), 1)


def main():
    songs = json.loads(LIST.read_text(encoding="utf-8"))
    private = json.loads(PRIVATE.read_text(encoding="utf-8")) if PRIVATE.exists() else {}
    for s in songs:                    # "private" and "src" never stay in the public list
        mine = private.setdefault(s["id"], {})
        for k in ("private", "src"):
            if k in s:
                mine[k] = s.pop(k)
        if "src" not in mine:
            sys.exit("%s: no src (audio + midi) in %s" % (s["id"], PRIVATE))
    PRIVATE.parent.mkdir(parents=True, exist_ok=True)
    PRIVATE.write_text(json.dumps(private, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    work = Path(tempfile.mkdtemp())
    (work / "sigma").mkdir()
    for s in songs:
        audio, midi = (Path(os.path.expanduser(private[s["id"]]["src"][k])) for k in ("audio", "midi"))
        for p in (audio, midi):
            if not p.exists():
                sys.exit("%s: missing %s" % (s["id"], p))
        s.update(facts(midi))
        if s.get("loop") is not None:  # a hand-set loop start (seconds), for a MIDI without a "loop start" marker
            s["loop_from"] = s["loop"]
        if s.get("tempo"):             # a hand-set main tempo (the Winter tribute's intro is slower than its loop)
            s["bpm"] = s["tempo"]
        mp3 = work / "sigma" / (s["id"] + ".mp3")
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(audio), "-map_metadata", "-1", "-ac", "2",
                        "-c:a", "libmp3lame", "-b:a", "160k", str(mp3)], check=True)
        clean_midi(midi, work / "sigma" / (s["id"] + ".mid"), s["title"])
        s["preview"], s["midi"] = "music/sigma/%s.mp3" % s["id"], "music/sigma/%s.mid" % s["id"]
        s["preview_seconds"] = seconds_of(mp3)
        print("%-18s %5.1f s  loop %-6s %3d BPM %2d tracks %5d notes  mp3 %.1f MB" % (
            s["id"], s["seconds"], s["loop_from"], s["bpm"], s["tracks"], s["notes"], mp3.stat().st_size / 1e6))
    LIST.write_text(json.dumps(songs, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    ZIP.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_STORED) as z:
        for f in sorted((work / "sigma").iterdir()):
            z.write(f, "sigma/" + f.name)
    shutil.rmtree(work)
    print("wrote %s (%.1f MB) and %s" % (ZIP, ZIP.stat().st_size / 1e6, LIST))
    if "--upload" in sys.argv:
        subprocess.run(["gh", "release", "upload", "music-v1", str(ZIP), "--clobber", "--repo", "arvindfroi/sigma-dex"],
                       check=True)
        print("uploaded sigma_songs.zip to the music-v1 release")


if __name__ == "__main__":
    main()
