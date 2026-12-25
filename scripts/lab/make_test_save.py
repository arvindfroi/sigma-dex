"""Invented test saves for Claude's lab: a journey in the middle of the game and a finished one. They are made up, nobody played them.

    ~/sigma-toolchain/venv312/bin/python scripts/lab/make_test_save.py OUT_DIR [BASE.dsv]      -> OUT_DIR/mid.sav, OUT_DIR/done.sav, OUT_DIR/new.sav

BASE is a test save at the start of the game (~/sigma-origin/saves/pallet_start_rc8.dsv, only read). Never put a save in this repository."""
import json, random, struct, sys
from pathlib import Path

HOME, ROOT = Path.home(), Path(__file__).resolve().parents[2]
sys.path[:0] = [str(HOME / 'origin-en/work/tools'), str(HOME / 'origin-en/work/advanced-ai/testbench/lib')]
from savetool import Save, Mon, image, crc16_ccitt, _crypt, BLOCK_ORDERS       # noqa: E402
from text import text_to_codes                                                    # noqa: E402

D = json.loads((ROOT / 'site/lab/data.json').read_text()); SLOT = {v[0]: int(k) for k, v in D['mons'].items()}
STORAGE, STORAGE_SIZE, STATS = 0xF800, 0x18408, 0x4C74
PLACE = {v: int(k) for k, v in D['places'].items()}


def exp_at(level, g):
    n = level
    return {0: n**3, 1: n**3 * (100 - n) // 50 if n <= 50 else n**3 * (150 - n) // 100 if n <= 68 else n**3 * ((1911 - 10 * n) // 3) // 500 if n <= 98 else n**3 * (160 - n) // 100,
            2: n**3 * ((n + 1) // 3 + 24) // 50 if n <= 15 else n**3 * (n + 14) // 50 if n <= 36 else n**3 * (n // 2 + 32) // 50, 3: 6 * n**3 // 5 - 15 * n * n + 100 * n - 140,
            4: 4 * n**3 // 5, 5: 5 * n**3 // 4}[g]


def mon(base, who, level, r, nick=None, nature=None, ivs=None, evs=(0,) * 6, friend=70, shiny=False, met=('Route 1', '2026-12-25', 4), ball=4, egg=None, moves=None):
    m = Mon(base); A, B, C, E = (m.blocks[k] for k in 'ABCD'); tid, sid = struct.unpack_from('<HH', A, 4)
    while True:
        pid = r.getrandbits(32)
        if shiny: pid = (pid & 0xFFFF0000) | ((pid >> 16) ^ tid ^ sid ^ r.randrange(8))
        x = tid ^ sid ^ (pid >> 16) ^ (pid & 0xFFFF)
        if (x < 8) == shiny and (nature is None or pid % 25 == nature): break
    m.pid = pid; head = bytearray(m.head); struct.pack_into('<I', head, 0, pid); m.head = bytes(head)
    m.set_species(SLOT[who], nick or D['mons'][str(SLOT[who])][1]); m.set_level(level, exp_at(level, D['mons'][str(SLOT[who])][4]))
    ivs = ivs or [r.randrange(32) for _ in range(6)]; word = sum(v << 5 * k for k, v in enumerate(ivs)) | (1 << 31 if nick else 0) | (1 << 30 if egg == 'egg' else 0)
    struct.pack_into('<I', B, 0x10, word); A[16:22] = bytes(evs); A[12] = friend
    y, mo, d = met[1].split('-'); E[0x13:0x16] = bytes([int(y) - 2000, int(mo), int(d)]); struct.pack_into('<H', B, 0x1E, PLACE[met[0]]); struct.pack_into('<H', E, 0x18, 3002)
    E[0x1C] = E[0x1C] & 0x80 | (0 if egg else met[2]); E[0x1B] = min(ball, 16); E[0x1E] = ball
    if egg: E[0x10:0x13] = bytes([26, 12, 26]); struct.pack_into('<H', B, 0x1C, PLACE['Route 34']); struct.pack_into('<H', E, 0x16, 3002)
    if moves:
        for k in range(4): struct.pack_into('<H', B, 2 * k, D['moves'].index(moves[k]) if k < len(moves) else 0); B[8 + k] = 10 if k < len(moves) else 0
    hp = level * 2 + 60; m.set_stats(hp, level + 40, level + 40, level + 40, level + 40, level + 40)
    return m.encode()


def finish(s, party, boxed, counters, money, hours, badges, place, caught, seen, flags=(), variables=(), hall=(), name='SIGMA', girl=False):
    s.put('<I', 0x94, len(party))
    for k, raw in enumerate(party): s.data[s.base + 0x98 + 236 * k:s.base + 0x98 + 236 * (k + 1)] = raw
    s.put('<8H', 0x64, *(text_to_codes(name) + [0xFFFF] * 8)[:8]); s.put('<B', 0x7C, int(girl))
    s.put('<I', 0x78, money); s.put('<HBB', 0x86, int(hours), int(hours % 1 * 60), 7)
    bits = sum(1 << b for b in badges); s.put('<B', 0x80, bits & 255); s.put('<B', 0x83, bits >> 8)
    if place: s.put('<i', 0x1324, next(m for m, p in enumerate(D['maps']) if p == PLACE[place]))
    for sp in seen: a = 0x13A8 + 0xCC + (sp - 1) // 8; s.put('<B', a, s.u('<B', a)[0] | 1 << (sp - 1) % 8)
    for sp in caught: a = 0x13A8 + 4 + (sp - 1) // 8; s.put('<B', a, s.u('<B', a)[0] | 1 << (sp - 1) % 8)
    for f in flags: s.set_flag(f)
    for v, n in variables: s.put('<H', 0xEAC + 2 * (v - 0x4000), n)
    blk = bytearray(s.data[s.base + STATS:s.base + STATS + 0x1C0]); key = struct.unpack_from('<2H', blk, 0x1BC); blk[8:0x1BC] = _crypt(blk[8:0x1BC], key[0] | key[1] << 16)
    for n, v in counters.items(): struct.pack_into('<I' if n < 72 else '<H', blk, 4 * n if n < 72 else 288 + 2 * (n - 72), v)
    total = sum(blk[8:0x1BC]) & 0xFFFF; struct.pack_into('<H', blk, 0x1BC, total); blk[8:0x1BC] = _crypt(blk[8:0x1BC], total | key[1] << 16)
    s.data[s.base + STATS:s.base + STATS + 0x1C0] = blk
    for k, raw in enumerate(boxed): a = s.base + STORAGE + (k // 30) * 0x1000 + (k % 30) * 136; s.data[a:a + 136] = raw[:136]
    f = s.base + STORAGE + STORAGE_SIZE - 16; struct.pack_into('<H', s.data, f + 14, crc16_ccitt(s.data[s.base + STORAGE:f]))
    if hall:
        h = bytearray(0x2AB0 + 16)
        for k, team in enumerate(hall):
            for j, (who, lv) in enumerate(team): struct.pack_into('<HB', h, k * 364 + j * 60, SLOT[who], lv)
        struct.pack_into('<2I', h, 30 * 364, len(hall), len(hall)); struct.pack_into('<3IH', h, 0x2AB0, 0x20060623, 1, 0x2AB0, 0); struct.pack_into('<H', h, 0x2ABE, crc16_ccitt(h[:0x2ABE]))
        for b in (0x2E000, 0x6E000): s.data[b:b + len(h)] = h
    return s.to_bytes()


def main(out, base=HOME / 'sigma-origin/saves/pallet_start_rc8.dsv'):
    out = Path(out); out.mkdir(parents=True, exist_ok=True); raw = image(Path(base).read_bytes()); r = random.Random(25); new = lambda: Save(data=raw)
    pika = new(); pk = bytes(pika.data[pika.base + 0x98:pika.base + 0x98 + 236]); M = lambda who, lv, **k: mon(pk, who, lv, r, **k)
    pool = [k for k in SLOT if D['mons'][str(SLOT[k])][6] == 1 and k not in ('sabertann', 'gravriel')]; dex = D['dex']
    days = ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-29', '2026-12-31', '2027-01-02', '2027-01-04']; roads = ['Route 1', 'Route 2', 'Route 22', 'Baneheia', 'Route 3', 'Ulriken', 'Laksevåg', 'Route 6', 'Route 11', 'Mines of Moria', 'Route 8', 'Route 12', 'Route 15']
    party = [M('heatbat', 41, nick='Pyre', nature=13, friend=231, ivs=[31, 28, 14, 31, 7, 22], evs=(6, 252, 0, 252, 0, 0), met=('Ganddal', days[0], 5), moves=['Tackle', 'Leer', 'Growl', 'Ember']), M('cowfin', 38, nature=3, friend=12, met=('Route 12', days[4], 24), ball=2),
             M('franklin', 36, nick='Benjamin', nature=15, friend=140, met=('Route 2', days[0], 6)), M('cloudgnome', 39, shiny=True, nature=20, friend=180, met=('Route 8', days[3], 19), ball=16),
             M('razox', 37, nature=5, friend=95, ivs=[31, 31, 31, 31, 2, 31], met=('Ulriken', days[1], 11)), M('clut', 40, nick='Gunnar', nature=9, friend=255, met=('Baneheia', days[1], 7))]
    boxed = [M(who, r.randrange(4, 34), friend=r.randrange(20, 120), met=(r.choice(roads), r.choice(days[:5]), 4), ball=r.choice([4, 4, 4, 4, 3, 3, 2, 12])) for who in r.sample(pool, 58)]
    got = sorted({SLOT[k] for k in ('waffy', 'torchbat', 'heatbat', 'cowfin', 'franklin', 'cloudgnome', 'razox', 'clut')} | set(r.sample(dex[:120], 58))); saw = sorted(set(got) | set(r.sample(dex[:170], 60)))
    east = [0, 1, 2, 3, 5]; road = D['road']
    mid = finish(new(), party, boxed, {0: 48213, 1: 21980, 2: 3120, 8: 611, 9: 164, 10: 74, 11: 6, 12: 3, 13: 60, 36: 214300, 51: 4, 101: 11}, 18422, 27.7, east, 'Stavanger', got, saw,
                 flags=[1360 + i for i in road[:118]] + [1153, 693, 694, 2480, 2481, 2482, 2483, 2484, 2485, 1288, 1287], variables=[(0x4076, 2)])
    (out / 'mid.sav').write_bytes(mid)
    (out / 'game.sav').write_bytes(finish(new(), party, boxed, {0: 48213, 1: 21980, 8: 611, 9: 164, 10: 74, 11: 6, 12: 3, 36: 214300}, 18422, 27.7, east, None, got, saw, flags=[1288, 1287]))   # stands where BASE stands: for the emulator
    champs = [('monarkhan' if 'monarkhan' in SLOT else 'blazterra', 91), ('leafaxer', 90), ('gravideity', 92), ('sabertann', 95), ('steinar', 89), ('ledrake', 93)]
    team = [M(w, lv, nick={0: 'Kong', 3: 'Kaptein Sabel'}.get(k), nature=r.randrange(25), friend=255 if k < 3 else 160, evs=(6, 252, 0, 252, 0, 0), ivs=[31, 31, 31, 31, 20 + k, 31], met=('Stavanger', days[5], 40)) for k, (w, lv) in enumerate(champs)]
    lots = [M(who, r.randrange(20, 100), friend=r.randrange(20, 255), shiny=k in (3, 40, 77), met=(r.choice(roads), r.choice(days), 12), ball=r.choice([4, 3, 2, 2, 16, 13, 11])) for k, who in enumerate(r.sample(pool, 190))]
    done = finish(new(), team, lots, {0: 312400, 1: 188200, 2: 50000, 8: 3120, 9: 612, 10: 402, 11: 44, 12: 31, 13: 212, 20: 4, 36: 1840000, 51: 23, 74: 3, 101: 52}, 623110, 118.4, range(16), 'Fister', sorted(set(r.sample(dex, 208)) | {711, 505, 516, 513}), dex[:230],
                  flags=[1360 + i for i in road[:330]] + [1166, 1705, 2404, 1501, 2261, 1288, 1289, 220, 696, *range(2480, 2500), 2501, 693, 694, 695, 698, 699, 701, 702, 703, 704, 705, 1259], variables=[(0x4076, 3), (0x408B, 9), (0x4098, 36), (0x40A2, 25), (0x40AD, 9)],
                  hall=[[('blazterra', 68), ('leafaxer', 66), ('steinar', 65), ('gravideity', 66), ('clut', 67), ('razox', 64)], champs[:3], champs], name='Åse', girl=True)
    # Claude's own journey, the example on the page: only Pokemon and events that are public before the game is played (no designs given away)
    mine = [M('leafing', 41, nick='Basil', nature=20, friend=255, ivs=[31, 12, 31, 24, 31, 19], evs=(252, 0, 6, 0, 252, 0), met=('Ganddal', days[0], 5)), M('torchbat', 40, nick='Toast', nature=13, friend=214, shiny=True, met=('Ganddal', days[1], 5), ball=16),
            M('waffy', 38, nature=16, friend=31, ivs=[8, 14, 3, 0, 22, 17], met=('Ganddal', days[2], 5), ball=12)]
    three = [SLOT[k] for k in ('leafing', 'torchbat', 'waffy')]
    (out / 'example.sav').write_bytes(finish(new(), mine, [], {0: 60412, 1: 2210, 8: 702, 9: 121, 10: 3, 11: 4, 12: 1, 36: 88800, 51: 5, 101: 23}, 7310, 31.6, [0, 1, 2, 3, 5], 'Fister', three, three + [SLOT['sabertann'], SLOT['gravriel']],
                                              flags=[1288, 1289, 693, 694, 2480, 2481, 2482, 2483, 2484, 2485, 2491], variables=[(0x4076, 2)], name='Claude'))
    (out / 'done.sav').write_bytes(done); (out / 'new.sav').write_bytes(raw)
    print('mid.sav, done.sav, new.sav in', out)


if __name__ == '__main__': main(*sys.argv[1:3])
