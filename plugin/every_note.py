"""Every note of every game song through the built Sigma DS (the CLAP test host), as a DAW plays the website's MIDI:
does each note get the track and the sound the MIDI file says? The plugin logs its choice per note (SIGMA_DS_TEST_LOG).
    python3 every_note.py MODE   (tracks = one instance per track, notes only, like FL; merged = all on one track;
                                  pc = one per track with the file's program changes sent, like Logic)"""
import json, os, struct, subprocess, sys, tempfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
R = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
HOST = R + '/plugin/target/release/examples/host'
PLUG = os.environ.get('EVERY_NOTE_PLUG') or R + '/plugin/target/bundled/Sigma DS.clap/Contents/MacOS/Sigma DS'
MID = R + '/musikk_kit/site_music/midi'
mode = sys.argv[1]
# EVERY_NOTE_LOOSE=1: the sound per track and key only, not the tick (a host with coarse event times and no position
# puts notes a tick or two off; the sound is what counts there)
LOOSE = bool(os.environ.get('EVERY_NOTE_LOOSE'))
songs = json.load(open(R + '/data/music/songs.json'))
banks = {}
def vlq(b, i):
    v = 0
    while True:
        c = b[i]; i += 1; v = (v << 7) | (c & 127)
        if not c & 128: return v, i
def expected(path):
    """(track among note tracks, tick, key) -> program, from the file's own program changes"""
    d = open(path, 'rb').read(); ntr = struct.unpack('>H', d[10:12])[0]; o = 14; out = Counter(); ti = -1
    for _ in range(ntr):
        n = struct.unpack('>I', d[o + 4:o + 8])[0]; b = d[o + 8:o + 8 + n]; o += 8 + n
        i = t = st = 0; prog = None; notes = []
        while i < len(b):
            dt, i = vlq(b, i); t += dt; c = b[i]
            if c & 0x80: i += 1; st = c
            if st == 0xFF:
                k = b[i]; ln, j = vlq(b, i + 1); i = j + ln
                if k == 0x2F: break
                continue
            nb = 1 if st & 0xF0 in (0xC0, 0xD0) else 2; a = b[i:i + nb]; i += nb
            if st & 0xF0 == 0xC0: prog = a[0]
            elif st & 0xF0 == 0x90 and a[1] > 0 and not (a[0] < 16 and a[1] <= 10): notes.append((t, a[0], prog))
        if notes:
            ti += 1
            for t, k, p in notes: out[(ti, 0 if LOOSE else t, k, p if p is not None else 0)] += 1
    return out
def run(s):
    path = '%s/%s.mid' % (MID, s['name'])
    with tempfile.NamedTemporaryFile(suffix='.log', delete=False) as f: log = f.name
    env = dict(os.environ, SIGMA_DS_TEST_LOG=log)
    # (EVERY_NOTE_TWO_PASS: the first play only listens, as a producer playing a song without its IDs; the second counts)
    if not os.environ.get('EVERY_NOTE_TWO_PASS'): env['SIGMA_DS_ONE_PASS'] = '1'
    if mode == 'pc': env['SIGMA_DS_SEND_PC'] = '1'
    subprocess.run([HOST, PLUG, path, '%.1f' % (s['seconds'] + 1), 'merged' if mode == 'merged' else 'tracks'], env=env,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=600)
    got = Counter()
    for line in open(log):
        tr, tick, key, bank, prog = map(int, line.split())
        got[(tr, 0 if LOOSE else tick, key, prog)] += 1
    os.remove(log)
    exp = expected(path)
    right = sum(min(n, got[k]) for k, n in exp.items())
    return s['title'], right, sum(exp.values()), sum(got.values())
with ThreadPoolExecutor(6) as ex:
    res = list(ex.map(run, songs))
right = sum(r[1] for r in res); total = sum(r[2] for r in res)
print('%s: %d of %d notes (%.3f %%) got the track and the sound the MIDI file says; songs all right: %d of %d'
      % (mode, right, total, 100 * right / total, sum(1 for r in res if r[1] == r[2]), len(res)))
for r in sorted(res, key=lambda r: r[1] / max(1, r[2]))[:6]:
    if r[1] < r[2]: print('   %s: %d of %d (played %d)' % r)
