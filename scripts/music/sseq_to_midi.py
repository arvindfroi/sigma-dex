"""SSEQ (the DS sound-sequence format in HeartGold/Origin's gs_sound_data.sdat) -> standard MIDI, with every track labelled by the sound
(instrument, wave archive, wave file) it plays, plus the waves themselves as WAV files.
Arvind 2026-11-27: "can you turn the intro music into MIDI, and mark which sound belongs to which file? I will edit it".

python3 sseq_to_midi.py ROM.nds OUT_DIR [SEQ_NAME_OR_ID ...]      (default: SEQ_GS_TITLE and SEQ_GS_TITLE01)

Per sequence it writes
  <name>.mid          type 1, 48 ticks per quarter note (= the SSEQ's own ticks, so nothing is rounded); one MIDI track per SSEQ track
  <name>.tracks.tsv   track -> MIDI channel -> bank/program -> instrument type -> wave archive + wave number -> wav file
  <name>.txt          the same in words, with loop points and the limits of the format
  waves/<archive>_<n>.wav   every wave the sequence's bank points at (16-bit mono, loop points in an smpl chunk)
SSEQ semantics handled: note wait on/off, tempo (global), transpose, track volume (CC7), expression (CC11), pan (CC10), pitch bend and
bend range, modulation depth (CC1), program changes (bank = CC0), jump (loop marker, played once), call/return, loops.
Not handled (written to the .txt when present): random/variable/if commands, portamento, sweep pitch, ADSR overrides, vibrato speed/range.
Nintendo's audio stays local: do not commit the output."""
import os, struct, sys, wave
import numpy as np
import ndspy.rom, ndspy.soundArchive as sa, ndspy.soundSequence as ss, ndspy.soundBank as sb
sys.path.insert(0, os.path.dirname(__file__) + '/../origin_intro')
import sdat_cry as S

PPQ = 48                      # SSEQ: a quarter note is 48 ticks
NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


def sound_names():
    """program -> name for the basic bank (bank 700; BANK_BGM_OPEND copies it): verified by-ear names first, MuScriptor guesses (marked ?) after."""
    d = {}
    base = os.path.join(os.path.dirname(__file__), '../../data/music')
    for fn, mark in (('hg_sound_names.tsv', '?'), ('hg_instruments.tsv', '')):
        try:
            for line in open(os.path.join(base, fn)):
                if line.startswith('#') or not line.strip(): continue
                f = line.rstrip('\n').split('\t')
                if f[0].startswith('b700.') and f[0].count('.') == 1:
                    nm = (f[3] if fn == 'hg_sound_names.tsv' else f[1]).replace('_', ' ')
                    d[int(f[0].split('.')[1])] = nm + mark
                    if fn == 'hg_instruments.tsv':
                        d[int(f[0].split('.')[1])] = (f[2].split('(')[-1].split(';')[0].rstrip(')') if '(' in f[2] else nm)
        except FileNotFoundError: pass
    return d


def varlen(d, o):
    v = 0
    while True:
        c = d[o]; o += 1; v = (v << 7) | (c & 0x7F)
        if not c & 0x80: return v, o


# The SSEQ commands and their arguments, as the DS sound driver reads them ('v' = variable length, 'b' = u8, 'h' = 16 bit,
# 't' = 24 bit). Read from the bytes ourselves: ndspy reads 0xE0 (modulation delay) as one byte instead of two, so every
# song with a vibrato delay was read out of step after it (commands swallowed, fake "C-1" notes, e.g. SEQ_GS_C_ENJU lost
# its real tempo).
ARGS = {0x80: 'v', 0x81: 'v', 0x93: 'bt', 0x94: 't', 0x95: 't', 0xE0: 'h', 0xE1: 'h', 0xE3: 'h', 0xFE: 'h',
        0xFC: '', 0xFD: '', 0xFF: ''}
for _c in range(0xB0, 0xBE): ARGS[_c] = 'bh'
for _c in range(0xC0, 0xD7): ARGS[_c] = 'b'
NAMES = {0xC0: 'pan', 0xC1: 'volume', 0xC2: 'master volume', 0xC3: 'transpose', 0xC4: 'bend', 0xC5: 'bend range',
         0xC6: 'priority', 0xC7: 'note wait', 0xC8: 'tie', 0xC9: 'portamento key', 0xCA: 'mod depth', 0xCB: 'mod speed',
         0xCC: 'mod type', 0xCD: 'mod range', 0xCE: 'portamento', 0xCF: 'portamento time', 0xD0: 'attack', 0xD1: 'decay',
         0xD2: 'sustain', 0xD3: 'release', 0xD4: 'loop start', 0xD5: 'expression', 0xD6: 'print', 0xE0: 'mod delay',
         0xE1: 'tempo', 0xE3: 'sweep pitch', 0xFC: 'loop end', 0xFD: 'return', 0xFE: 'tracks', 0xFF: 'end',
         0x80: 'rest', 0x81: 'program', 0x93: 'begin track', 0x94: 'jump', 0x95: 'call'}


def read_cmd(d, o):
    """(command byte, [args], prefix, next offset). prefix: None, 'random' (last argument = the lower of a range),
    'var' (last argument comes from a variable: 0 here) or 'if' (runs only when the last comparison held)."""
    prefix = None
    if d[o] == 0xA0: prefix, o = 'random', o + 1
    elif d[o] == 0xA1: prefix, o = 'var', o + 1
    elif d[o] == 0xA2: prefix, o = 'if', o + 1
    if prefix == 'if' and d[o] in (0xA0, 0xA1):                 # an if around a random/variable command
        inner = read_cmd(d, o); return inner[0], inner[1], 'if+' + inner[2], inner[3]
    c = d[o]; o += 1
    spec = 'bv' if c < 0x80 else ARGS.get(c)
    if spec is None: raise ValueError('unknown SSEQ command 0x%02X at %d' % (c, o - 1))
    args = []
    for i, k in enumerate(spec):
        last = i == len(spec) - 1
        if last and prefix == 'random':
            lo = int.from_bytes(d[o:o + 2], 'little', signed=True); o += 4; args.append(lo); continue
        if last and prefix == 'var': o += 1; args.append(0); continue
        if k == 'b': args.append(d[o]); o += 1
        elif k == 'h': args.append(int.from_bytes(d[o:o + 2], 'little', signed=(c == 0xE3))); o += 2
        elif k == 't': args.append(int.from_bytes(d[o:o + 3], 'little')); o += 3
        elif k == 'v': v, o = varlen(d, o); args.append(v)
    return c, args, prefix, o


def interpret(q):
    """Run every track of an SSEQ. Returns (tracks, tempo_map).
    tracks[n] = dict(items=[(tick, kind, a, b, c)], end=tick, loop=tick or None, unsupported=set())
    kinds: note(pitch, vel, dur) prog(bank, prog) cc(num, val) bend(val, range) """
    d = q._eventsData
    first, o = {}, 0
    if d[0] == 0xFE: o = 3                                    # the "tracks in use" mask
    while d[o] == 0x93:
        first[d[o + 1]] = int.from_bytes(d[o + 2:o + 5], 'little'); o += 5
    first[0] = o
    tempo = {}
    tracks = {}
    for tn, start in sorted(first.items()):
        tr = dict(items=[], end=0, loop=None, unsupported=set())
        t = 0; pc = start; notewait = True; transpose = 0; bend_range = 2
        loops = []; calls = []; visited = {}; steps = 0; cond = True
        while pc < len(d) and steps < 200000:
            steps += 1
            visited.setdefault(pc, t)
            c, args, prefix, nxt = read_cmd(d, pc); pc = nxt
            if prefix and prefix.startswith('if'):
                if not cond: continue                         # (no comparison ran: the driver's flag starts true)
                prefix = prefix[3:] or None
            if prefix in ('random', 'var'): tr['unsupported'].add({'random': 'Random', 'var': 'Variable'}[prefix])
            if c < 0x80:
                vel, dur = args
                key = c + transpose
                if vel == 0: tr['silent'] = tr.get('silent', 0) + 1            # a velocity-0 note makes no sound on the DS
                else: tr['items'].append((t, 'note', key, vel, dur))
                if notewait: t += dur
            elif c == 0x80: t += args[0]
            elif c == 0x81: tr['items'].append((t, 'prog', args[0] >> 7, args[0] & 0x7F, 0))
            elif c == 0xE1: tempo[t] = args[0]
            elif c == 0xC1: tr['items'].append((t, 'cc', 7, args[0], 0))
            elif c == 0xD5: tr['items'].append((t, 'cc', 11, args[0], 0))
            elif c == 0xC0: tr['items'].append((t, 'cc', 10, args[0], 0))
            elif c == 0xCA: tr['items'].append((t, 'cc', 1, min(127, args[0]), 0))
            elif c == 0xC4: tr['items'].append((t, 'bend', args[0] - 256 if args[0] > 127 else args[0], bend_range, 0))
            elif c == 0xC5: bend_range = args[0]
            elif c == 0xC3: transpose = args[0] - 256 if args[0] > 127 else args[0]
            elif c == 0xC7: notewait = (args[0] != 0)
            elif c == 0x94:
                dest = args[0]
                if dest in visited:                             # back to where this track has been = the song loops: mark it, stop
                    tr['loop'] = tr['loop_tick'] = visited[dest]; tr['end'] = t; break
                pc = dest                                       # any other jump just goes there
            elif c == 0x95: calls.append(pc); pc = args[0]
            elif c == 0xFD:
                if calls: pc = calls.pop()
            elif c == 0xD4: loops.append([pc, args[0]])
            elif c == 0xFC:
                if loops:
                    loops[-1][1] -= 1
                    if loops[-1][1] > 0: pc = loops[-1][0]
                    else: loops.pop()
            elif c == 0xFF: break
            elif 0xB0 <= c <= 0xBD:
                tr['unsupported'].add('VariableAssignment' if c == 0xB0 else 'Variable')
                if 0xB8 <= c <= 0xBD: cond = True               # comparisons: taken as true (the song's first branch)
            elif c in (0xC6, 0xC8, 0xD6, 0xFE, 0x93, 0xC2): pass
            else:
                tr['unsupported'].add(NAMES.get(c, hex(c)).title().replace(' ', ''))
        tr['end'] = max(tr['end'], t)
        tracks[tn] = tr
    return tracks, tempo


def vlq(n):
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.append((n & 0x7F) | 0x80); n >>= 7
    return bytes(reversed(out))


def midi_track(events, name):
    """events: list of (tick, order, bytes); returns an MTrk chunk with a track-name meta event first."""
    body = bytearray()
    nm = name.encode('latin-1', 'replace')
    body += b'\x00\xff\x03' + vlq(len(nm)) + nm
    t0 = 0
    for tick, _, data in sorted(events, key=lambda x: (x[0], x[1])):
        body += vlq(tick - t0) + data; t0 = tick
    body += b'\x00\xff\x2f\x00'
    return b'MTrk' + struct.pack('>I', len(body)) + bytes(body)


def meta(kind, text):
    b = text.encode('latin-1', 'replace')
    return bytes([0xFF, kind]) + vlq(len(b)) + b


def note_tracks(tracks):
    """the SSEQ track numbers that play notes, in order (the MIDI file and the plugin's data list only these)"""
    return [tn for tn in sorted(tracks) if any(x[1] == 'note' for x in tracks[tn]['items'])]


def drum_tracks_of(tracks, bank):
    """tracks whose every program is a key-per-sample kit (basic bank program 39 and the like), not a multisample"""
    out = set()
    for tn, tr in tracks.items():
        progs = {b for t, k, a, b, c in tr['items'] if k == 'prog'}
        if progs and all(len(instr_info(bank, pg)[1]) > 10 for pg in progs): out.add(tn)
    return out


def midi_channels(tracks, drum_tracks):
    """MIDI channel per note track: the first drum kit takes channel 10 (index 9); the others fill the rest in order.
    The plugin's data file stores the same channels (make_plugin_data.py calls this), so a DAW that keeps channels
    lets one Sigma DS play every track with its own sound."""
    chan = {}
    tns = note_tracks(tracks)
    free = [c for c in range(16) if c != 9] + [9]
    for tn in tns:
        if tn in drum_tracks and 9 not in chan.values(): chan[tn] = 9
    for tn in tns:
        if tn not in chan:
            c = next((c for c in free if c not in chan.values()), 15); chan[tn] = c
    return chan


_NAMES = None
def program_name(bank, bank_id, prog):
    """the sound's name as the plugin's sound list shows it"""
    global _NAMES
    if _NAMES is None:
        from make_soundfont import load_names, DATA
        _NAMES = load_names(os.path.join(DATA, 'hg_sound_names_sf2.tsv'))
    kind, regs = instr_info(bank, prog)
    types = {int(r[5]) for r in regs}
    if not regs: return 'Sound %d' % prog
    if types == {2}: return 'Square ' + '/'.join(sorted({'%d' % (r[3] % 8 + 1) for r in regs})) + '/8'
    if types == {3}: return 'Noise'
    if len(regs) > 10: return 'Drum kit'
    return tidy(_NAMES(bank_id, prog) or (_NAMES(700, prog) if prog < 60 else '')) or 'Sound %d' % prog


def tidy(name):
    """'clean electric guitar?' -> 'Clean electric guitar' (the by-ear names keep their doubt in the TSV, not in a DAW)"""
    name = (name or '').strip().rstrip('?').strip()
    return name[:1].upper() + name[1:]


def main_program(tr):
    """the program that plays the most notes of a track (its first if none)"""
    count, cur = {}, None
    for t, k, a, b, c in sorted(tr['items'], key=lambda x: (x[0], x[1] != 'prog')):
        if k == 'prog': cur = b; count.setdefault(cur, 0)
        elif k == 'note' and cur is not None: count[cur] += 1
    return max(count, key=count.get) if count else None


def track_names(tracks, bank, bank_id):
    """'1 Strings', '2 Drum kit', ...: the number is the track's place among the note tracks (as in Sigma DS)"""
    out = {}
    for i, tn in enumerate(note_tracks(tracks)):
        pg = main_program(tracks[tn])
        out[tn] = '%d %s' % (i + 1, program_name(bank, bank_id, pg) if pg is not None else 'Sound 0')
    return out


ID_KEY_LIMIT = 16          # keys 0..15 (C-1..D#0): no game song plays them (key 8 once in the whole game), so the ID uses them


def id_notes(track_index, song_id):
    """Sigma DS's hidden ID at the start of a track: four tiny notes (velocity 1, one tick long) on ticks 0-3, keys
    0-15: the track's place among the note tracks, then the song's sequence number in three 4-bit pieces. The plugin
    reads them when play starts at bar 1 and gives every track its sound at once (Arvind 1 Dec: "hver midi track har en
    identifier i starten av sangen ... så skal pluginen plukke opp på det"); it never plays them."""
    keys = [track_index & 15, (song_id >> 8) & 15, (song_id >> 4) & 15, song_id & 15]
    return [(t, k) for t, k in enumerate(keys)]


def build_midi(tracks, tempo, drum_tracks, labels, title, loop_note, names=None, song_id=None):
    chan = midi_channels(tracks, drum_tracks)
    names = names or {}
    chunks = []
    # conductor track: tempo + title + loop
    cond = [(0, 0, meta(0x01, title))]
    for tick, bpm in sorted(tempo.items()):
        us = int(round(60_000_000 / bpm))
        cond.append((tick, 1, b'\xff\x51\x03' + us.to_bytes(3, 'big')))
    cond.append((0, 0, b'\xff\x58\x04\x04\x02\x18\x08'))
    if loop_note:
        for tick, text in loop_note: cond.append((tick, 2, meta(0x06, text)))
    chunks.append(midi_track(cond, 'conductor'))
    for ti, tn in enumerate(note_tracks(tracks)):
        tr = tracks[tn]; ch = chan[tn]; ev = []
        ev.append((0, 0, meta(0x01, labels.get(tn, ''))))
        if song_id is not None:
            for t, k in id_notes(ti, song_id):
                ev.append((t, 4, bytes([0x90 | ch, k, 1])))
                ev.append((t + 1, 3, bytes([0x80 | ch, k, 0])))
        # bend range RPN 0 = the SSEQ's bend range, set once at the start
        rng = next((b[3] for b in tr['items'] if b[1] == 'bend'), 2)
        ev += [(0, 1, bytes([0xB0 | ch, 101, 0])), (0, 1, bytes([0xB0 | ch, 100, 0])), (0, 1, bytes([0xB0 | ch, 6, min(rng, 24)])), (0, 1, bytes([0xB0 | ch, 38, 0]))]
        for tick, kind, a, b, c in tr['items']:
            if kind == 'note':
                p = max(0, min(127, a)); v = max(1, min(127, b))
                ev.append((tick, 4, bytes([0x90 | ch, p, v])))
                ev.append((tick + max(1, c), 3, bytes([0x80 | ch, p, 0])))
            elif kind == 'prog':
                ev.append((tick, 2, bytes([0xB0 | ch, 0, a & 0x7F])))
                ev.append((tick, 2, bytes([0xC0 | ch, b & 0x7F])))
            elif kind == 'cc': ev.append((tick, 2, bytes([0xB0 | ch, a, max(0, min(127, b))])))
            elif kind == 'bend':
                val = a if a < 128 else a - 256                  # signed byte
                pb = max(0, min(16383, 8192 + int(round(val * 64))))
                ev.append((tick, 2, bytes([0xE0 | ch, pb & 0x7F, pb >> 7])))
        chunks.append(midi_track(ev, names.get(tn) or labels.get(tn, 'track %d' % tn).split(' | ')[0]))
    header = b'MThd' + struct.pack('>IHHH', 6, 1, len(chunks), PPQ)
    return header + b''.join(chunks), chan


def instr_info(bank, prog):
    """(type name, [(first_key, last_key, wave_archive_index_in_bank, wave_id, base_pitch)]) for a bank program."""
    if prog >= len(bank.instruments) or bank.instruments[prog] is None:
        return 'none', []
    ins = bank.instruments[prog]
    regs = []
    kind = type(ins).__name__
    if isinstance(ins, sb.SingleNoteInstrument):
        nd = ins.noteDefinition
        regs.append((0, 127, nd.waveArchiveIDID, nd.waveID, nd.pitch, nd.type))
    elif isinstance(ins, sb.RangeInstrument):
        for i, nd in enumerate(ins.noteDefinitions):
            regs.append((ins.firstPitch + i, ins.firstPitch + i, nd.waveArchiveIDID, nd.waveID, nd.pitch, nd.type))
    elif isinstance(ins, sb.RegionalInstrument):
        lo = 0
        for r in ins.regions:
            nd = r.noteDefinition
            regs.append((lo, r.lastPitch, nd.waveArchiveIDID, nd.waveID, nd.pitch, nd.type)); lo = r.lastPitch + 1
    return kind, regs


def loop_of(w):
    if not w['loop']: return None
    per_word = {0: 4, 1: 2, 2: 8}.get(w['type'], 4)            # samples in one 32-bit word: PCM8 4, PCM16 2, IMA-ADPCM 8
    a = w['loop_start'] * per_word - (8 if w['type'] == 2 else 0)   # (ADPCM: the 4-byte header is not in our decoded samples)
    b = a + w['loop_len'] * per_word
    return max(0, a), min(len(w['pcm']) - 1, b - 1)


def save_wav(path, pcm, rate, loop):
    pcm = np.asarray(pcm, dtype=np.int32)
    pcm = np.clip(pcm, -32768, 32767).astype('<i2')
    w = wave.open(path, 'wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm.tobytes()); w.close()
    if loop is not None:                      # append an smpl chunk with the loop points
        a, b = loop
        smpl = struct.pack('<9I', 0, 0, int(1e9 / rate), 60, 0, 0, 0, 1, 0) + struct.pack('<6I', 0, 0, a, b, 0, 0)
        with open(path, 'r+b') as f:
            d = f.read(); f.seek(0)
            f.write(d + b'smpl' + struct.pack('<I', len(smpl)) + smpl)
            f.seek(4); f.write(struct.pack('<I', len(d) + 8 + len(smpl) - 8))


def main():
    args = [a for a in sys.argv[1:] if a != '--no-waves']
    with_waves = '--no-waves' not in sys.argv[1:]          # --no-waves: only the MIDI (+ .txt/.tsv), not the samples
    rom_path, out = args[0], args[1]
    want = args[2:] or ['SEQ_GS_TITLE', 'SEQ_GS_TITLE01']
    os.makedirs(out, exist_ok=True)
    if with_waves: os.makedirs(out + '/waves', exist_ok=True)
    rom = ndspy.rom.NintendoDSRom.fromFile(rom_path)
    raw = bytes(rom.getFileByName('data/sound/gs_sound_data.sdat'))
    sd = sa.SDAT(raw)
    sym = S.symbols(raw)
    wavarc_names = sym['WAVARC']
    names = sound_names()
    sound_name = lambda pg: names.get(pg, '')
    exported = {}
    for w in want:
        sid = int(w) if w.isdigit() else sym['SEQ'].index(w)
        name, q = sd.sequences[sid]; q.parse()
        bankname, bank = sd.banks[q.bankID]
        tracks, tempo = interpret(q)
        # sounds per track
        labels, rows, drum_tracks = {}, [], set()
        for tn, tr in sorted(tracks.items()):
            progs = []
            for tick, kind, a, b, c in tr['items']:
                if kind == 'prog' and (a, b) not in progs: progs.append((a, b))
            notes = [x for x in tr['items'] if x[1] == 'note']
            lo = min((x[2] for x in notes), default=None); hi = max((x[2] for x in notes), default=None)
            descs = []; drums_here = []
            for (bk, pg) in progs:
                kind, regs = instr_info(bank, pg)
                is_drum = len(regs) > 10                      # a key-per-sample kit (basic bank program 39), not a multisample
                drums_here.append(is_drum)
                nm = sound_name(pg)
                files = []
                for (k0, k1, arcidx, wid, base, nt) in regs:
                    arcid = bank.waveArchiveIDs[arcidx] if arcidx < len(bank.waveArchiveIDs) else None
                    arcname = wavarc_names[arcid] if arcid is not None and arcid < len(wavarc_names) else '?'
                    if int(nt) in (2, 3):
                        wf = 'PSG %s' % ('noise' if int(nt) == 3 else 'pulse, duty cycle %d' % wid)
                    else:
                        wf = 'waves/%s_%03d.wav' % (arcname, wid)
                        exported.setdefault((arcid, arcname), set()).add(wid)
                    files.append(wf)
                    rows.append((tn, bk, pg, nm, kind, k0, k1, arcname, wid, base, wf, lo, hi, len(notes)))
                uniq = list(dict.fromkeys(files))
                short = (uniq[0].replace('waves/', '') + ('..%s' % uniq[-1].split('_')[-1] if len(uniq) > 1 and not is_drum else '')) if uniq else ''
                descs.append('prog %d%s = %s' % (pg, ' "%s"' % nm if nm else '', 'drum kit, %d waves (see tsv)' % len(uniq) if is_drum else short))
            labels[tn] = 'track %d | %s | notes %s-%s' % (tn, '; '.join(descs) or 'no instrument', NOTE_NAMES[lo % 12] + str(lo // 12 - 1) if lo is not None else '-', NOTE_NAMES[hi % 12] + str(hi // 12 - 1) if hi is not None else '-')
        loops = [(tr['loop'], 'loop start (SSEQ jumps back here)') for tr in tracks.values() if tr.get('loop') is not None]
        loops = sorted(set(loops))[:3]
        drum_tracks = drum_tracks_of(tracks, bank)
        mid, chan = build_midi(tracks, tempo, drum_tracks, labels, '%s (%s) from %s' % (name, bankname, os.path.basename(rom_path)), loops,
                               track_names(tracks, bank, q.bankID), song_id=sid)
        open('%s/%s.mid' % (out, name), 'wb').write(mid)
        with open('%s/%s.tracks.tsv' % (out, name), 'w') as f:
            f.write('sseq_track\tmidi_channel\tbank\tprogram\tsound_name\tinstrument_type\tkey_from\tkey_to\twave_archive\twave_no\tbase_key\twave_file\tlowest_note\thighest_note\tnote_count\n')
            for r in rows:
                f.write('\t'.join(str(x) for x in (r[0], chan.get(r[0], -1) + 1) + r[1:]) + '\n')
        total = max(tr['end'] for tr in tracks.values())
        # seconds from the tempo map
        tm = sorted(tempo.items()); sec = 0.0; prev_t, prev_b = 0, 120
        for tick, bpm in tm + [(total, None)]:
            sec += (tick - prev_t) / PPQ * 60.0 / prev_b; prev_t = tick
            if bpm: prev_b = bpm
        uns = sorted(set().union(*[tr['unsupported'] for tr in tracks.values()]))
        txt = ['%s: bank %s, %d tracks, %d notes, %d ticks = %.1f s at the written tempo' % (name, bankname, len(tracks), sum(1 for tr in tracks.values() for x in tr['items'] if x[1] == 'note'), total, sec)]
        txt += [labels[tn] + '   -> MIDI channel %d' % (chan.get(tn, -1) + 1) for tn in sorted(tracks)]
        si = sum(t_.get('silent', 0) for t_ in tracks.values())
        txt.append('left out: %d velocity-0 notes (no sound on the DS)' % si)
        txt.append('loop points: %s' % (loops or 'none (plays once)'))
        txt.append('commands not converted: %s' % (', '.join(uns) or 'none'))
        open('%s/%s.txt' % (out, name), 'w').write('\n'.join(txt) + '\n')
        print('\n'.join(txt))
    for (arcid, arcname), ids in (sorted(exported.items()) if with_waves else []):
        ws = S.waves(S.swar_of(raw, arcname))
        for wid in sorted(ids):
            if wid < len(ws):
                w = ws[wid]
                save_wav('%s/waves/%s_%03d.wav' % (out, arcname, wid), w['pcm'], w['rate'], loop_of(w))
    print('waves written:', sum(len(v) for v in exported.values()))


if __name__ == '__main__':
    main()
