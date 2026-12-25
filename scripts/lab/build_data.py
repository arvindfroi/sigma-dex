"""site/lab/data.json for Claude's lab: what the page needs to turn a save into words. Run it again for a new version of the game.

    ~/sigma-toolchain/venv312/bin/python scripts/lab/build_data.py GLORY.nds [MONS.json]

GLORY.nds is only read. MONS.json = {slot: [id, name, icon number]}, the PUBLIC Pokemon (default: the one of the web patcher). A species that is
not in it has no name here, so the page can only say "???" about it. What else is not public is listed in a file outside this repository (HIDDEN).
How a person counts as beaten (`people`): the game marks a Trainer you meet on the road (flag 1360 + id), but not a battle a scene starts.
For those the script is read: a flag that is only ever set right after that person's battle, or the Gym's badge. No sure mark = not on the page."""
import collections, glob, json, os, re, shutil, struct, sys
from pathlib import Path
import yaml

HOME, ROOT = Path.home(), Path(__file__).resolve().parents[2]
SO = HOME / 'sigma-origin/.claude/worktrees/encounters'
sys.path[:0] = [str(HOME / 'sigma-origin/title3d'), str(HOME / 'origin-en/work/tools'), str(SO / 'dex')]
import msgtool, ndspy.rom                                                       # noqa: E402,E401
import scripts as SC                                                             # noqa: E402
from narc import unpack                                                          # noqa: E402

BADGE_OF = {'gym-rock': 0, 'gym-water': 1, 'gym-electric': 2, 'gym-grass': 3, 'gym-psychic': 4, 'gym-poison': 5, 'gym-fire': 6, 'trainer-p': 7, 'gym-flying': 8, 'gym-bug': 9,
            'gym-normal': 10, 'gym-ghost': 11, 'gym-fighting': 12, 'gym-steel': 13, 'gym-ice': 14, 'gym-dragon': 15}
BY_HAND = {'rival-blue': {'var': [0x4076, 1]}, 'trainer-w': {'var': [0x40AD, 1]}, 'npc-yoda-8q3y': {'var': [0x40AC, 1]}}      # read in the scripts: only ever go up
HIDDEN = json.loads(Path(os.environ.get('LAB_HIDDEN') or HOME / 'sigma-origin/lab_hidden.json').read_text())      # what is not public: kept outside this repository; without the file nothing is built
LOCALS = [693, 694, 695, 696, 698, 699, 701, 702, 703, 704, 705, 706, 708, 709, 1259, 1260, 1261, 1262, 1263, 1264]           # twenty who only talked in Origin

rom = ndspy.rom.NintendoDSRom.fromFile(sys.argv[1])
CM = msgtool.Charmap.load([str(HOME / 'origin-en/work/tools/charmap_en.tsv')] + sorted(glob.glob(str(HOME / 'origin-en/work/tools/charmaps/*.tsv'))))
T = unpack(rom.getFileByName('a/0/2/7'))
bank = lambda n: [re.sub(r'\{[^}]*\}', '', msgtool.decode_units(u, CM)).strip() for u in msgtool.decrypt_bank(bytes(T[n]))[1]]
public = json.loads(Path(sys.argv[2] if len(sys.argv) > 2 else SO / 'release/web/mons.json').read_text())
personal = unpack(rom.getFileByName('a/0/0/2'))
species = {p.stem: yaml.safe_load(p.read_text()) for p in (ROOT / 'data/species').glob('*.yaml')}

up = {}                                                                          # evolution lines: who comes from whom
for k, d in species.items():
    for e in d.get('evolutions') or []:
        if isinstance(e, dict) and e.get('into'): up.setdefault(e['into'], k)
def root(k):
    seen = set()
    while k in up and k not in seen: seen.add(k); k = up[k]
    return k
mons, alias = {}, {}
for slot, (sid, name, icon) in public.items():
    types = species[sid].get('types') or []
    follower = (ROOT / 'site/art' / sid / 'ds-follower.png').is_file()
    pic = 1 if follower else 0                                                   # 1 = walks (site/art/<id>/), 0 = no walking sprite, 2 = own copies in site/lab/img/
    if any(w in sid for w in HIDDEN['words']):                                      # the page uses the public name
        own = name.lower()
        for v in ('front', 'follower'): shutil.copyfile(ROOT / 'site/art' / sid / ('ds-%s.png' % v), ROOT / 'site/lab/img' / ('%s-%s.png' % (own, v)))
        alias[sid] = own; pic = 2
    mons[slot] = [alias.get(sid, sid), name, icon, types, bytes(personal[int(slot)])[0x13], alias.get(root(sid), root(sid)), pic]
names = bank(232)
growth = {str(i): bytes(personal[i])[0x13] for i in range(1, 494)}               # the old ones come back after the story: a name and a level, no picture
old = {str(i): names[i] for i in range(1, 494) if str(i) not in public and i not in HIDDEN['old_species']}

places = {str(i): n for i, n in enumerate(bank(272)) if n and n != '----' and i not in HIDDEN['places']}
a9 = rom.loadArm9().sections[0]; heads = bytes(a9.data)[0x020F37C4 - a9.ramAddress:]
maps = [heads[24 * m + 18] for m in range(540)]                                  # map number -> place number

# ---- people
battles = json.loads((ROOT / 'site/battles.json').read_text()); live = json.loads((SO / 'out/dex/live.json').read_text())
npc_of = {i: k for k, v in battles['npcs'].items() for i in v.get('b') or []}
scripted, owner = set(), collections.defaultdict(set)
for raw in unpack(rom.getFileByName('a/0/1/2')):
    try: cmds = SC.parse(raw)
    except Exception: continue
    last = None
    for pc, cid, name, args in cmds:
        if name == 'trainer_battle': last = args[0][1]; scripted.add(last)
        elif name == 'multi_battle': last = None; scripted.update(a[1] for a in args[:3])
        elif name == 'setflag': owner[args[0][1]].add(last)
        elif name == 'end': last = None
flags_after = collections.defaultdict(list)
for f, who in owner.items():
    for w in who: flags_after[w].append(f)
groups = {}
for x in battles['battles']:
    if not (x.get('r') or x.get('g')): continue
    key = x.get('r') or npc_of.get(x['id']) or x['n']
    g = groups.setdefault(key, {'n': x['n'], 'c': x['c'], 'p': '' if any(w in x['p'].lower() for w in HIDDEN['words']) else x['p'], 'ids': []}); g['ids'].append(x['id'])
def picture(key):
    f = SO / 'out/dex/trainers' / key / 'front.src'
    return f.read_text().strip() if f.is_file() else None
rivals = {}                                                                      # the player character you did not pick is the one you meet
for who in ('sunniva-bxwj', 'pinky-eamn'): rivals[who.split('-')[0]] = ((live['npcs'].get('npc-' + who) or {}).get('sprite') or {}).get('image')
people, unsure = [], []
for key, g in groups.items():
    ids, need = set(g['ids']), {}
    if key in BADGE_OF: need = {'badge': BADGE_OF[key]}
    elif key in BY_HAND: need = BY_HAND[key]
    else:
        own = sorted(f for i in ids for f in flags_after[i] if owner[f] <= ids and not 2720 <= f < 2900 and f - 1360 not in HIDDEN['battles'])
        eye = sorted(1360 + i for i in ids if i not in scripted and i < 1024 and i not in HIDDEN['battles']) if not key.startswith(('trainer-', 'gym-', 'rival-')) else []
        if own or eye: need = {'anyflag': sorted(set(own + eye))}
    if not need: unsure.append(g['n']); continue
    people.append({'n': g['n'], 'c': g['c'], 'p': g['p'], 'need': need, **({'pic': picture(key)} if picture(key) else {}), **({'rival': rivals} if key == 'trainer-j' else {})})
road = sorted(x['id'] for x in battles['battles'] if x['id'] < 1024 and x['id'] not in scripted and x['id'] not in HIDDEN['battles'])      # everybody who stops you on the road

M = yaml.safe_load((Path(__file__).parent / 'medals.yaml').read_text()); medals = []
for group, rows in M.items():
    for m in rows:
        if 'flags' in m['need'] and m['need']['flags'][0] == 'locals': m['need']['flags'][0] = LOCALS
        medals.append({**m, 'g': group})
assert len({m['id'] for m in medals}) == len(medals)
moves = bank(739); HIDDEN['words'] += [moves[i].lower() for i in HIDDEN['moves']]; moves = ['???' if i in HIDDEN['moves'] else n for i, n in enumerate(moves)]
regional = [x for x in struct.unpack('<%dH' % (len(unpack(rom.getFileByName('a/0/7/4'))[12]) // 2), bytes(unpack(rom.getFileByName('a/0/7/4'))[12])) if x]
data = {'mons': mons, 'old': old, 'oldGrowth': growth, 'dex': [s for s in regional if str(s) in public], 'places': places, 'maps': maps, 'moves': moves, 'people': people, 'road': road, 'medals': medals}
out = ROOT / 'site/lab/data.json'; out.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
shiny = {}                                                                       # normal colour -> Shiny colour (front, and the walking figure where it differs); its own file, only fetched for a save with a Shiny
for sid, *_ in public.values():
    f = ROOT / 'assets/shiny' / (sid + '.json')
    if not f.is_file(): continue
    x = json.loads(f.read_text()); flat = lambda m: ''.join(a[1:] + b[1:] for a, b in (m or {}).items() if a != b)
    shiny[alias.get(sid, sid)] = [flat(x.get('map')), flat(x.get('follower'))]
(ROOT / 'site/lab/shiny.json').write_text(json.dumps(shiny, separators=(',', ':')))
low = out.read_text().lower() + (ROOT / 'site/lab/shiny.json').read_text().lower(); assert not [w for w in HIDDEN['words'] if w in low], 'a name that is not public got in'
print(len(mons), 'Pokemon,', len(data['dex']), 'in the regional list,', len(people), 'people (%d with a picture),' % sum('pic' in p for p in people), len(medals), 'medals,', out.stat().st_size // 1024, 'KB')
print('no sure mark in the save, left out:', ', '.join(unsure))
