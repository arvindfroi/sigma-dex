"""The game's music instruments as one SoundFont (.sf2), straight from the ROM, for FL Studio / any SF2 player.

    python3 make_soundfont.py ROM.nds OUT.sf2 [--names data/music/hg_sound_names_sf2.tsv]

Every music bank (BANK_BASIC 700, BANK_GAMEBOY 701, the 37 BANK_BGM_* 702-738) becomes SoundFont bank (game bank - 700),
preset = the game's program number, so a MIDI file from sseq_to_midi.py picks the right sound by itself:
  bank 0      BANK_BASIC, programs 0-59 (39 = the drum kit, one sample per key)
  bank 1      BANK_GAMEBOY (the PSG squares and noise)
  bank 2..38  each song bank's OWN programs (60 and up, and any lower one that differs from BANK_BASIC)
  bank 128/0  the drum kit again, where General MIDI players look for drums
Each zone is the game's: the key range, base key, sample (PCM8/PCM16/ADPCM decoded), loop, pan, and the envelope
(attack/decay/sustain/release converted from the sound driver's per-frame rules, cm/song/sbnk.lua in Creature Maker).
PSG programs (no sample in the game: the DS makes the square/noise itself) get generated one-cycle squares at the
duty the bank names, and a 15-bit LFSR noise loop, both at the pitch the driver plays them (C4 at the base key).

Names: the fan soundfont "Pokemon HGSS Soundfont" names (data/music/hg_sound_names_sf2.tsv, checked 2026-11-30: its
181 samples are the game's bit for bit), else the verified ones (hg_instruments.tsv), else MuScriptor/CLAP guesses
with '?' (hg_sound_names.tsv), else just the program number.

The sounds are Nintendo's: the output is for our own group, not for the public repo (keep it out of git).
"""
import argparse, math, os, struct, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, '../origin_intro'))
import ndspy.rom, ndspy.soundArchive as sa, ndspy.soundBank as sb
import sdat_cry as S

DATA = os.path.join(HERE, '../../data/music')
CLOCK = 33513982 / 2
HZ = 33513982 / (2728 * 64)                 # the sound driver's frames per second (envelopes move once a frame)
FLOOR = -723 * 128                          # silence, in the driver's 1/128 of 0.1 dB
PSG_TIMER = 8006                            # the driver's timer for PSG channels: an 8-step cycle at C4 on the base key
STEEP = [0, 1, 5, 14, 26, 38, 51, 63, 73, 84, 92, 100, 109, 116, 123, 127, 132, 137, 143]


# ---------- the driver's envelope, as SoundFont generators ----------
def attack_factor(v):
    v = min(v, 127)
    return STEEP[127 - v] if v >= 109 else 255 - v


def fall_rate(v):
    v = min(v, 127)
    if v == 127: return 0xFFFF
    if v == 126: return 0x3C00
    if v < 50: return v * 2 + 1
    return 0x1E00 // (126 - v)


def sustain_cb(v):
    """attenuation of the sustain level in centibels (the driver's units are 0.1 dB, the same)"""
    if v >= 127: return 0
    if v <= 0: return 723
    return -max(-723, int(math.floor(400 * math.log10(v / 127) + 0.5)))


def timecents(seconds):
    if seconds <= 0.001: return -12000
    return max(-12000, min(8000, int(round(1200 * math.log2(seconds)))))


def envelope(nd):
    f = attack_factor(nd.attack)
    att = 0 if f == 0 else math.log(128 / -FLOOR) / math.log(f / 256) / HZ if f < 256 else 0
    # a SoundFont decay/release time is for a 100 % (1000 cB) change at a constant dB rate, as the driver falls
    dec = 1000 * 128 / (fall_rate(nd.decay) * HZ)
    rel = 1000 * 128 / (fall_rate(nd.release) * HZ)
    return {34: timecents(att), 36: timecents(dec), 37: sustain_cb(nd.sustain), 38: timecents(rel)}


# ---------- the game's banks ----------
def swar_timers(swar):
    n, = struct.unpack_from('<I', swar, 0x38)
    offs = struct.unpack_from('<%dI' % n, swar, 0x3c)
    return [struct.unpack_from('<H', swar, o + 4)[0] for o in offs]


def regions(ins):
    """[(lo, hi, NoteDefinition)] for a bank instrument"""
    if isinstance(ins, sb.SingleNoteInstrument): return [(0, 127, ins.noteDefinition)]
    if isinstance(ins, sb.RangeInstrument):
        return [(ins.firstPitch + i, ins.firstPitch + i, nd) for i, nd in enumerate(ins.noteDefinitions) if nd is not None]
    out, lo = [], 0
    for r in ins.regions:
        out.append((lo, r.lastPitch, r.noteDefinition)); lo = r.lastPitch + 1
    return out


def nd_key(bank, nd, wavarc):
    t = int(nd.type)
    if t in (2, 3): src = ('psg', t, nd.waveID if t == 2 else 0)
    else: src = (wavarc(bank, nd.waveArchiveIDID), nd.waveID)
    return (src, nd.pitch, nd.attack, nd.decay, nd.sustain, nd.release, nd.pan)


def load_names(path):
    names = {}
    for fn, kind in ((os.path.join(DATA, 'hg_sound_names.tsv'), 'guess'), (os.path.join(DATA, 'hg_instruments.tsv'), 'verified'),
                     (path, 'sf2')):
        if not fn or not os.path.exists(fn): continue
        for line in open(fn):
            if line.startswith('#') or line.startswith('bank\t') or not line.strip(): continue
            f = line.rstrip('\n').split('\t')
            if kind == 'sf2':
                if f[0].isdigit() and f[1].isdigit(): names.setdefault((int(f[0]), int(f[1]), 'sf2'), f[2])
            else:
                if not f[0].startswith('b') or f[0].count('.') != 1: continue
                b, p = f[0][1:].split('.')
                nm = f[3] if kind == 'guess' else (f[2].split('(')[-1].split(';')[0].rstrip(')') if '(' in f[2] else f[1])
                names[(int(b), int(p), kind)] = nm.replace('_', ' ')
    def name(bank, prog):
        for k, mark in (('sf2', ''), ('verified', ''), ('guess', '?')):
            if (bank, prog, k) in names: return names[(bank, prog, k)] + mark
        if (700, prog, 'sf2') in names and bank == 700: return names[(700, prog, 'sf2')]
        return ''
    return name


# ---------- samples ----------
def pulse_cycle(duty, n=32):
    high = -1 if duty == 7 else duty + 1               # the driver: steps 0..duty of 8 are high (duty 7 = low)
    return np.array([12000 if (i * 8 // n) < high else -12000 for i in range(n)], dtype=np.int16)


def noise_loop():
    lfsr, out = 0x7FFF, []
    for _ in range(32767):
        if lfsr & 1: lfsr, v = (lfsr >> 1) ^ 0x6000, -12000
        else: lfsr, v = lfsr >> 1, 12000
        out.append(v)
    return np.array(out, dtype=np.int16)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('rom'); ap.add_argument('out')
    ap.add_argument('--names', default=os.path.join(DATA, 'hg_sound_names_sf2.tsv'))
    a = ap.parse_args()
    rom = ndspy.rom.NintendoDSRom.fromFile(a.rom)
    raw = bytes(rom.getFileByName('data/sound/gs_sound_data.sdat'))
    sd = sa.SDAT(raw); sym = S.symbols(raw)
    name_of = load_names(a.names)
    wavarc = lambda bank, idx: sym['WAVARC'][bank.waveArchiveIDs[idx]] if idx < len(bank.waveArchiveIDs) else '?'

    # which programs go in: everything in BASIC and GAMEBOY, a song bank's own programs (>= 60 or unlike BASIC)
    basic = sd.banks[700][1]
    basic_keys = {p: [(lo, hi, nd_key(basic, nd, wavarc)) for lo, hi, nd in regions(i)]
                  for p, i in enumerate(basic.instruments) if i is not None}
    programs = []      # (sf2 bank, preset, game bank, program, bank short name, [(lo, hi, nd, bank)])
    for bid in range(700, 739):
        bname, bank = sd.banks[bid]
        short = bname.replace('BANK_BGM_', '').replace('BANK_', '')
        for p, ins in enumerate(bank.instruments):
            if ins is None: continue
            regs = regions(ins)
            if bid > 701 and p < 60 and p in basic_keys and [(lo, hi, nd_key(bank, nd, wavarc)) for lo, hi, nd in regs] == basic_keys[p]:
                continue
            programs.append((bid - 700, p, bid, p, short, [(lo, hi, nd, bank) for lo, hi, nd in regs]))

    # samples: each game wave once, PSG cycles per duty, one noise loop
    timers, decoded = {}, {}
    def wave(arc, wid):
        if arc not in decoded:
            sw = S.swar_of(raw, arc); decoded[arc] = S.waves(sw); timers[arc] = swar_timers(sw)
        return decoded[arc][wid], timers[arc][wid]
    pool, shdr, sample_id, sample_loops = [], [], {}, {}
    pos = 0
    def add_sample(key, name, pcm, rate_exact, loop, root):
        nonlocal pos
        if key in sample_id: return sample_id[key]
        pcm = np.asarray(pcm, dtype=np.int16)
        rate = max(400, int(round(rate_exact)))
        corr = int(round(1200 * math.log2(rate_exact / rate))) if rate_exact > 0 else 0
        start = pos
        body = [pcm]
        if loop:                                             # unroll a few loop points past the end for smooth playback
            ls, le = loop
            body.append(np.resize(pcm[ls:le], 16))
        body.append(np.zeros(46, dtype=np.int16))
        data = np.concatenate(body)
        pool.append(data); pos += len(data)
        ls, le = (start + loop[0], start + loop[1]) if loop else (start, start + len(pcm))
        shdr.append(struct.pack('<20sIIIIIBbHH', name[:20].encode('latin1', 'replace'), start, start + len(pcm), ls, le, rate,
                                root, max(-50, min(50, corr)), 0, 1))
        sample_id[key] = len(shdr) - 1
        sample_loops[sample_id[key]] = bool(loop)
        return sample_id[key]

    insts = []        # (name, [zone generator lists])
    presets = []      # (name, preset, bank, inst index)
    def zone_for(lo, hi, nd, bank):
        t = int(nd.type)
        if t == 2:
            sid = add_sample(('psg', nd.waveID), 'PSG square %d/8' % (nd.waveID + 1), np.tile(pulse_cycle(nd.waveID), 64),
                             32 * 261.6256 * 1.0, (0, 32 * 64), 60)
        elif t == 3:
            sid = add_sample(('noise',), 'PSG noise', noise_loop(), CLOCK / PSG_TIMER, (0, 32767), 60)
        else:
            arc = wavarc(bank, nd.waveArchiveIDID)
            w, tm = wave(arc, nd.waveID)
            pcm = w['pcm']
            loop = None
            if w['loop']:
                pw = {0: 4, 1: 2, 2: 8}.get(w['type'], 4)
                ls = max(0, w['loop_start'] * pw - (8 if w['type'] == 2 else 0))
                loop = (ls, min(len(pcm), ls + w['loop_len'] * pw))
                if loop[1] - loop[0] < 8: loop = None
            sid = add_sample((arc, nd.waveID), '%s_%03d' % (arc.replace('WAVE_ARC_', '').replace('BGM_', ''), nd.waveID), pcm,
                             CLOCK / tm if tm else w['rate'], loop, 60)
        # the sample header's root is a default; each zone says the game's base key itself
        g = [(43, lo | (hi << 8))]
        env = envelope(nd)
        for op in (34, 36, 37, 38): g.append((op, env[op] & 0xFFFF))
        pan = int(round((nd.pan - 64) / 64 * 500))
        if pan: g.append((17, pan & 0xFFFF))
        looped = sample_loops[sid]
        if looped: g.append((54, 1))
        g.append((58, nd.pitch))
        g.append((53, sid))
        return g

    report = []
    for sfbank, preset, bid, p, short, regs in programs:
        zones = [zone_for(lo, hi, nd, bank) for lo, hi, nd, bank in regs]
        kit = len(regs) > 10
        kinds = {int(nd.type) for lo, hi, nd, bank in regs}
        if kinds == {2}:                                   # the DS's own square wave: name it by its duty
            duties = sorted({nd.waveID for lo, hi, nd, bank in regs})
            nm = 'Square ' + '/'.join('%d' % (d + 1) for d in duties) + '/8'
        elif kinds == {3}: nm = 'Noise'
        elif kit: nm = 'Drum kit'
        else: nm = name_of(bid, p)
        if bid == 700:
            label = '%02d %s' % (p, nm or ('drum kit' if kit else 'program %d' % p))
        else:
            label = '%s %d %s' % (short, p, nm or ('kit' if kit else ''))
        insts.append(('%s %d' % (short, p), zones))
        presets.append((label.strip()[:20], preset, sfbank, len(insts) - 1))
        report.append((sfbank, preset, short, p, nm, len(regs), kit))
        if bid == 700 and kit:
            presets.append(('Drum kit (game 39)', 0, 128, len(insts) - 1))

    # ---------- write the RIFF ----------
    def chunk(cid, data): return cid.encode() + struct.pack('<I', len(data)) + data + (b'\0' if len(data) & 1 else b'')
    def lst(kind, parts): body = kind.encode() + b''.join(parts); return chunk('LIST', body)
    def zstr(s): b = s.encode('latin1', 'replace') + b'\0'; return b + (b'\0' if len(b) & 1 else b'')
    info = lst('INFO', [chunk('ifil', struct.pack('<HH', 2, 1)), chunk('isng', zstr('EMU8000')),
                        chunk('INAM', zstr('Sigma HGSS - all music banks')),
                        chunk('ICMT', zstr('Built from the ROM by scripts/music/make_soundfont.py. Bank = game bank - 700, '
                                           'preset = the game program. Bank 0 = BASIC, 1 = GAMEBOY, 2-38 = song banks. '
                                           'Names from the fan soundfont "Pokemon HGSS Soundfont" where it had them.')),
                        chunk('ISFT', zstr('Sigma make_soundfont.py'))])
    smpl = np.concatenate(pool).astype('<i2').tobytes()
    sdta = lst('sdta', [chunk('smpl', smpl)])
    # instruments
    inst_b, ibag_b, igen_b = b'', b'', b''
    bag = gen = 0
    for nm, zones in insts:
        inst_b += struct.pack('<20sH', nm[:20].encode('latin1', 'replace'), bag)
        for z in zones:
            ibag_b += struct.pack('<HH', gen, 0); bag += 1
            for op, amt in z:
                igen_b += struct.pack('<HH', op, amt & 0xFFFF); gen += 1
    inst_b += struct.pack('<20sH', b'EOI', bag); ibag_b += struct.pack('<HH', gen, 0); igen_b += struct.pack('<HH', 0, 0)
    # presets, sorted by bank then preset (players list them so)
    presets.sort(key=lambda x: (x[2], x[1]))
    phdr_b, pbag_b, pgen_b = b'', b'', b''
    bag = gen = 0
    for nm, pr, bk, ii in presets:
        phdr_b += struct.pack('<20sHHHIII', nm.encode('latin1', 'replace'), pr, bk, bag, 0, 0, 0)
        pbag_b += struct.pack('<HH', gen, 0); bag += 1
        pgen_b += struct.pack('<HH', 41, ii); gen += 1
    phdr_b += struct.pack('<20sHHHIII', b'EOP', 0, 0, bag, 0, 0, 0)
    pbag_b += struct.pack('<HH', gen, 0); pgen_b += struct.pack('<HH', 0, 0)
    shdr_b = b''.join(shdr) + struct.pack('<20sIIIIIBbHH', b'EOS', 0, 0, 0, 0, 0, 0, 0, 0, 0)
    zero_mod = b'\0' * 10
    pdta = lst('pdta', [chunk('phdr', phdr_b), chunk('pbag', pbag_b), chunk('pmod', zero_mod), chunk('pgen', pgen_b),
                        chunk('inst', inst_b), chunk('ibag', ibag_b), chunk('imod', zero_mod), chunk('igen', igen_b),
                        chunk('shdr', shdr_b)])
    body = b'sfbk' + info + sdta + pdta
    open(a.out, 'wb').write(b'RIFF' + struct.pack('<I', len(body)) + body)
    named = sum(1 for r in report if r[4])
    print('%s: %d presets (%d programs, %d named), %d samples, %.1f MB' % (a.out, len(presets), len(report), named, len(shdr),
                                                                             os.path.getsize(a.out) / 1e6))
    tsv = os.path.splitext(a.out)[0] + '.presets.tsv'
    with open(tsv, 'w') as f:
        f.write('sf2_bank\tpreset\tgame_bank\tprogram\tname\tregions\tdrum_kit\n')
        for sfbank, preset, short, p, nm, n, kit in report:
            f.write('%d\t%d\t%s\t%d\t%s\t%d\t%s\n' % (sfbank, preset, short, p, nm, n, 'yes' if kit else ''))
    print('preset list:', tsv)


if __name__ == '__main__':
    main()
