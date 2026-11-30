"""Pull an official cry out of the ROM's own sound archive (local, nothing downloaded; Nintendo audio stays out of the repo).
HeartGold/Origin: files/data/sound/gs_sound_data.sdat has one wave archive per species, WAVE_ARC_PV### (### = species number, forms
from 778 up); its first wave is the cry (PCM8, PCM16 or IMA-ADPCM, at its own sample rate).
python3 sdat_cry.py SDAT SPECIES OUT.wav        (e.g. gs_sound_data.sdat 245 suicune.wav)
python3 sdat_cry.py ROM.nds SPECIES OUT.wav     (the same, reading the SDAT out of the ROM)"""
import struct, sys, wave
import numpy as np

STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
        157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411,
        1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442,
        11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767]
IDX = [-1, -1, -1, -1, 2, 4, 6, 8]


def load_sdat(path):
    d = open(path, 'rb').read()
    if d[:4] != b'SDAT':                                   # a ROM: take the sdat out of it
        import ndspy.rom
        rom = ndspy.rom.NintendoDSRom.fromFile(path)
        d = bytes(rom.getFileByName('data/sound/gs_sound_data.sdat'))
    return d


def symbols(d):
    symb, = struct.unpack_from('<I', d, 0x10)
    recs = struct.unpack_from('<8I', d, symb + 8)
    out = {}
    for nm, r in zip(['SEQ', 'SEQARC', 'BANK', 'WAVARC', 'PLAYER', 'GROUP', 'STRMPLAYER', 'STRM'], recs):
        n, = struct.unpack_from('<I', d, symb + r)
        offs = struct.unpack_from('<%dI' % n, d, symb + r + 4)
        out[nm] = [None if o == 0 else d[symb + o:d.index(b'\0', symb + o)].decode() for o in offs]
    return out


def swar_of(d, name):
    symb, symbs, info, infos, fat, fats, file_, files = struct.unpack_from('<8I', d, 0x10)
    idx = symbols(d)['WAVARC'].index(name)
    rec, = struct.unpack_from('<I', d, info + 8 + 3 * 4)
    n, = struct.unpack_from('<I', d, info + rec)
    offs = struct.unpack_from('<%dI' % n, d, info + rec + 4)
    fid, = struct.unpack_from('<I', d, info + offs[idx])
    off, sz = struct.unpack_from('<2I', d, fat + 12 + 16 * fid)
    return d[off:off + sz]


def waves(swar):
    assert swar[:4] == b'SWAR'
    n, = struct.unpack_from('<I', swar, 0x38)
    offs = list(struct.unpack_from('<%dI' % n, swar, 0x3c)) + [len(swar)]
    res = []
    for i in range(n):
        of, e = offs[i], offs[i + 1]
        wt, lp, rate, tm, ls, ll = struct.unpack_from('<BBHHHI', swar, of)
        raw = swar[of + 12:e]
        if wt == 0: pcm = np.frombuffer(raw, dtype=np.int8).astype(np.int32) * 256
        elif wt == 1: pcm = np.frombuffer(raw[:len(raw) // 2 * 2], dtype='<i2').astype(np.int32)
        else:
            pred, index = struct.unpack_from('<hH', raw, 0); index = min(index & 0x7F, 88)
            out = []
            for b in raw[4:]:
                for nib in (b & 15, b >> 4):
                    step = STEP[index]; diff = step >> 3
                    if nib & 1: diff += step >> 2
                    if nib & 2: diff += step >> 1
                    if nib & 4: diff += step
                    pred = max(-32768, min(32767, pred - diff if nib & 8 else pred + diff))
                    index = max(0, min(88, index + IDX[nib & 7])); out.append(pred)
            pcm = np.array(out, dtype=np.int32)
        res.append(dict(type=wt, loop=lp, rate=rate, loop_start=ls, loop_len=ll, pcm=pcm.astype(np.int16)))
    return res


def cry(d, species):
    return waves(swar_of(d, 'WAVE_ARC_PV%03d' % species))


def write_wav(path, pcm, rate):
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm.astype('<i2').tobytes())


if __name__ == '__main__':
    d = load_sdat(sys.argv[1]); sp = int(sys.argv[2])
    ws = cry(d, sp)
    for i, w in enumerate(ws):
        print('wave', i, 'type', w['type'], 'rate', w['rate'], 'samples', len(w['pcm']), '%.2f s' % (len(w['pcm']) / w['rate']),
              'loop', w['loop'], 'peak', int(np.abs(w['pcm']).max()))
    write_wav(sys.argv[3], ws[0]['pcm'], ws[0]['rate'])
    print('wrote', sys.argv[3])
