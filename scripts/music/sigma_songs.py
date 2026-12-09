"""Sigma's own songs on the MUSIC tab (Arvind 2026-12-10: "når ting blir låst så finner du ut hvor og legger det inn på
nettsiden for meg").

data/music/sigma_songs.json is the hand-written list: one entry per LOCKED song, with where it plays in the game
("where", and "where_nospoil" when that names a story secret), what it is made from, its instruments, and the game
songs it takes over ("replaces": seq -> the new "In Sigma" lines for that game song). "src" points at the locked MIDI
and at the render Arvind approved.

This script fills in the facts (length, loop, tempo, tracks, notes) from the MIDI, writes music/sigma/<id>.mp3 and
<id>.mid into sigma_songs.zip and, with --upload, puts the zip in the music-v1 release (the renders use the game's
sounds, so like the game's own previews they are never committed). The Dex workflow unzips it into site/music, and
build_site.py puts the songs at the top of the MUSIC list.

Adding a song when it is locked: add its entry to sigma_songs.json, then
    python scripts/music/sigma_songs.py --upload
and commit sigma_songs.json.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import mido

ROOT = Path(__file__).resolve().parents[2]
LIST = ROOT / "data" / "music" / "sigma_songs.json"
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


def seconds_of(audio):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(audio)],
                         capture_output=True, text=True, check=True).stdout
    return round(float(out.strip()), 1)


def main():
    songs = json.loads(LIST.read_text(encoding="utf-8"))
    work = Path(tempfile.mkdtemp())
    (work / "sigma").mkdir()
    for s in songs:
        audio, midi = (Path(os.path.expanduser(s["src"][k])) for k in ("audio", "midi"))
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
        shutil.copyfile(midi, work / "sigma" / (s["id"] + ".mid"))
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
