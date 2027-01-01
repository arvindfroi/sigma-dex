#!/usr/bin/env python3
"""The wild tables of the help pages, read straight from the game: walking, surfing, fishing, Rock Smash and Headbutt.

    python3 scripts/guide/wild_pages.py "Pokemon Glory.nds"            # say what differs, change nothing
    python3 scripts/guide/wild_pages.py "Pokemon Glory.nds" --write    # mend site/guide/data/{places,where,search}.json

Only blocks that differ from the game are rewritten (Safari, Pal Park and the closed Bug-Catching Contest are left alone).
Every map is read from the game's own map headers, so a map that shares nothing with the map it was copied from is seen."""
import argparse, json, struct, sys
from pathlib import Path
import ndspy.narc, ndspy.rom

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('rom'); ap.add_argument('--write', action='store_true'); ap.add_argument('--site', type=Path, default=Path(__file__).resolve().parents[2] / 'site')
a = ap.parse_args(); D = a.site / 'guide/data'
load = lambda n: json.loads((D / n).read_text())
places, where, search, world = load('places.json'), load('where.json'), load('search.json'), load('world.json')['zones']
mons = load('mons.json')
lab = json.loads((a.site / 'lab/data.json').read_text())
NAME = {int(k): v for k, v in lab['old'].items()}; NAME = {k: '~' + v for k, v in NAME.items()}; NAME.update({int(k): v[0] for k, v in lab['mons'].items()})

rom = ndspy.rom.NintendoDSRom.fromFile(a.rom); arm9 = rom.loadArm9().sections[0].data
ENC = ndspy.narc.NARC(rom.getFileByName('a/0/3/7')).files; TREES = ndspy.narc.NARC(rom.getFileByName('a/2/5/2')).files
HEADERS = 0xF37C4                                                              # the map headers in arm9, 24 bytes each, byte 0 = the wild table
SKIP = {109, 357, 487}                                                        # Pal Park (a table per weekday), the Safari, the contest
ODDS = {'walk': (20, 20, 10, 10, 10, 10, 5, 5, 4, 4, 1, 1), 'surf': (60, 30, 5, 4, 1), 'rock': (80, 20), 'rod': (40, 30, 15, 10, 5), 'tree': (50, 15, 15, 10, 5, 5)}


def rows(slots, odds):                                                        # [(species word, lowest, highest)] -> [[id, "lv", percent]]
    out = {}
    for (word, lo, hi), w in zip(slots, odds):
        s = word & 0x7FF
        if not s: continue
        r = out.setdefault(s, [lo, hi, 0]); r[0] = min(r[0], lo); r[1] = max(r[1], hi); r[2] += w
    return [[NAME.get(s, '~%d' % s), str(v[0]) if v[0] == v[1] else '%d–%d' % (v[0], v[1]), v[2]] for s, v in sorted(out.items(), key=lambda kv: -kv[1][2])]


def wild(z):
    k = arm9[HEADERS + 24 * z]
    if k == 255 or k >= len(ENC) or not any(ENC[k][:6]): return []
    b = ENC[k]; rate, lv = b[:6], b[8:20]; out = []
    if rate[0]:
        m, d, n = [rows([(w, l, l) for w, l in zip(struct.unpack_from('<12H', b, 20 + 24 * t), lv)], ODDS['walk']) for t in range(3)]
        if m == d == n: out.append(['Grass/cave, any time', m])
        elif m == d: out += [['Grass/cave, morning and day', m], ['Grass/cave, night', n]]
        else: out += [['Grass/cave, morning', m], ['Grass/cave, day', d], ['Grass/cave, night', n]]
    at = 100
    for title, r, count, odds in (('Surfing', rate[1], 5, 'surf'), ('Rock Smash', rate[2], 2, 'rock'), ('Old Rod', rate[3], 5, 'rod'), ('Good Rod', rate[4], 5, 'rod'), ('Super Rod', rate[5], 5, 'rod')):
        if r: out.append([title, rows([(struct.unpack_from('<H', b, at + 4 * i + 2)[0], b[at + 4 * i], b[at + 4 * i + 1]) for i in range(count)], ODDS[odds])])
        at += 4 * count
    return out


def trees(z):
    b = TREES[z] if z < len(TREES) else b''
    if len(b) < 76 or not any(b[:4]): return []
    out = []
    for i, title in enumerate(('Common trees', 'Rare trees', 'Special trees')):
        if i == 2 and not struct.unpack_from('<H', b, 2)[0]: continue
        r = rows([struct.unpack_from('<HBB', b, 4 + 24 * i + 4 * k) for k in range(6)], ODDS['tree'])
        if r: out.append([title, r])
    return out


key = lambda secs: sorted((t, sorted(tuple(r[:3]) for r in rs)) for t, rs in secs)
want = {}                                                                     # place -> [(map name, "" or ": Headbutt", sections)]
for z, v in world.items():
    z = int(z)
    if z in SKIP: continue
    for tail, secs in (('', wild(z)), (': Headbutt', trees(z))):
        if secs and not any(n == v['n'] and t == tail and key(s) == key(secs) for n, t, s in want.get(v['p'], [])):
            want.setdefault(v['p'], []).append((v['n'], tail, secs))

fixed = lambda label: label.startswith(('Pal Park', 'Safari'))
changed = []                                                                  # (place, [old blocks], [new blocks])
for p in places:
    have = p.get('w', []); pid = p['id']; new, gone, added, covered = [], [], [], []
    for block in have:
        label, secs = block
        if fixed(label): new.append(block); continue
        tail = ': Headbutt' if label.endswith(': Headbutt') else ''
        names = label[:len(label) - len(tail)].split(' / ')
        good = [(n, tail, i) for n in names for i, (m, t, s) in enumerate(want.get(pid, [])) if m == n and t == tail and key(s) == key(secs)]
        if {n for n, _, _ in good} == set(names): new.append(block); covered += [i for _, _, i in good]; continue
        gone.append(block)
        groups = []                                                           # the stale block gives way to the tables its maps really have
        for i, (n, t, s) in enumerate(want.get(pid, [])):
            if n in names and t == tail and i not in covered:
                g = next((g for g in groups if key(g[1]) == key(s)), None)
                if g: g[0].append(n)
                else: groups.append([[n], s])
                covered.append(i)
        for ns, s in groups: new.append([' / '.join(ns) + tail, s]); added.append(new[-1])
    for i, (n, t, s) in enumerate(want.get(pid, [])):
        if i not in covered and not any(key(b[1]) == key(s) and n + t in [x + t for x in b[0].replace(t, '').split(' / ')] for b in new): new.append([n + t, s]); added.append(new[-1])
    if gone or added:
        changed.append((pid, gone, added))
        if new: p['w'] = new
        else: p.pop('w', None)
missing = sorted(set(want) - {p['id'] for p in places})
if missing: print('NOTE places with wild Pokémon that places.json does not have (rebuild the guide):', missing)

for pid, gone, added in changed:
    print('%s' % pid)
    for label, secs in gone: print('  - %-44s %s' % (label, ', '.join(dict.fromkeys(r[0] for _, rs in secs for r in rs))))
    for label, secs in added: print('  + %-44s %s' % (label, ', '.join(dict.fromkeys(r[0] for _, rs in secs for r in rs))))
if not changed: print('the help pages have the same wild tables as the game'); sys.exit()
if not a.write: print('%d places differ. Nothing was changed; --write mends them.' % len(changed)); sys.exit(1)

# ---- where every Pokemon lives, and the search: only what the changed places touch
touched = set()
for pid, gone, added in changed:
    old = {(label, t) for label, secs in gone for t, _ in secs}
    at = {}
    for k in list(where):
        hit = [i for i, r in enumerate(where[k]) if r[0] == pid and (r[1], r[2]) in old]
        if hit: at[k] = hit[0]; where[k] = [r for i, r in enumerate(where[k]) if i not in hit]; touched.add(k)
    fresh = {}
    for label, secs in added:
        for title, rs in secs:
            for r in rs: fresh.setdefault(r[0], []).append([pid, label, title, r[1], r[2]])
    for k, new in fresh.items():
        lst = where.setdefault(k, [])
        i = at.get(k, max([j + 1 for j, r in enumerate(lst) if r[0] == pid], default=len(lst)))
        lst[i:i] = new; touched.add(k)
for k in [k for k, v in where.items() if not v]: del where[k]
P = {p['id']: p for p in places}; gone_places = {pid for pid, _, _ in changed}
for row in search:
    if len(row) > 5: continue                                                 # a twist of the story: stays as the builder made it
    if row[0] == 'place' and row[3][6:] in gone_places:
        row[4] = ', '.join(dict.fromkeys(mons[r[0]][0] for _, secs in P[row[3][6:]].get('w', []) for _, rs in secs for r in rs if r[0] in mons))
    if row[0] == 'pokemon' and row[3][4:] in touched:
        names = list(dict.fromkeys(P[r[0]]['n'] for r in where.get(row[3][4:], []) if r[0] in P))
        row[4] = 'Found at ' + ', '.join(names[:8]) if names else ''
for n, x in (('places.json', places), ('where.json', where), ('search.json', search)):
    (D / n).write_text(json.dumps(x, ensure_ascii=False, separators=(',', ':')))
print('written: %d places, %d Pokémon' % (len(changed), len(touched)))
