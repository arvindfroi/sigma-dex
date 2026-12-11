"""Where every game song plays in rc8, as evidence for data/music/song_facts.json (the MUSIC tab's titles and "In Sigma" lines):
map headers (day/night music), every script's PlayBGM/TempBGM/PlayFanfare/EncounterMusic, and std scripts traced to the maps
that call them. Room names come from the Origin EN docs tools (~/origin-en/work/tools/docs: romdata, gen_docs, places).
Code-only songs (battles, radio, jingles, encounter music by trainer class) are not in this scan: see song_facts.json's _about.
usage: song_scan.py ROM OUT.json   (ROM = the rc8 release; local only, nothing from it is committed)"""
import collections, json, os, struct, sys
sys.path.insert(0, os.path.expanduser('~/origin-en/work/tools/docs'))
import romdata as R
import gen_docs as G
import ndspy.rom, ndspy.soundArchive as sa

rom_path, out = sys.argv[1], sys.argv[2]
nd = ndspy.rom.NintendoDSRom.fromFile(rom_path)
sd = sa.SDAT(bytes(nd.getFileByName('data/sound/gs_sound_data.sdat')))
seqname = {i: n for i, (n, q) in enumerate(sd.sequences)}
arm9 = nd.loadArm9().sections[0]
HDR = 0x020F37C4
rom = R.Rom(path=rom_path)
ctx = G.Ctx(rom)

ev = collections.defaultdict(lambda: collections.defaultdict(list))   # seq -> kind -> [text]

# 1. map headers
for z in ctx.zones:
    m = z['zone_id']
    o = HDR - arm9.ramAddress + 0x18 * m
    day, night = struct.unpack_from('<HH', arm9.data, o + 12)
    if (day, night) != (z['day_music'], z['night_music']):
        print('note: map %d music in rc8 %s vs bank_maps %s' % (m, (day, night), (z['day_music'], z['night_music'])))
    name = ctx.zname(m)
    for s, when in ((day, 'day'), (night, 'night')):
        if day == night and when == 'night':
            continue
        ev[s]['map'].append(dict(map=m, name=name, region=z['region'], type=z['map_type'], const=z['vanilla_const'],
                                 when='' if day == night else when))

# 2. scripts
files = rom['scripts']
std = rom.std_mapping()
std_lo = sorted((lo, f) for lo, f, _ in std)
file_std = {f: lo for lo, f in std_lo}
MUSIC = {78: 'PlayFanfare', 80: 'PlayBGM', 87: 'TempBGM', 218: 'EncounterMusic'}
ins_of, ent_of = {}, {}
for f, data in enumerate(files):
    try:
        e, ins = R.disasm(data)
    except Exception:
        e, ins = [], {}
    ins_of[f], ent_of[f] = ins, e


def reach(f, pc0):
    ins = ins_of[f]; seen, todo = set(), [pc0]
    while todo:
        pc = todo.pop()
        if pc in seen or pc not in ins:
            continue
        seen.add(pc)
        op, a, n, t = ins[pc]
        if t is not None:
            todo.append(t)
        if not (op in R.JUMPS and R.JUMPS[op]) and op not in R.TERM:
            todo.append(n)
    return seen


# std id -> set of music (op, seq) it reaches
std_music = {}
for lo, f in std_lo:
    for k, pc in enumerate(ent_of[f]):
        hits = {(ins_of[f][p][0], ins_of[f][p][1][0]) for p in reach(f, pc) if ins_of[f][p][0] in MUSIC and ins_of[f][p][1]}
        if hits:
            std_music[lo + k] = hits
callers = collections.defaultdict(set)    # std id -> files calling it
for f, ins in ins_of.items():
    for pc, (op, a, n, t) in ins.items():
        if op == 20 and a:
            callers[a[0]].add(f)

for f, ins in ins_of.items():
    places = ctx.file_places(f)
    for pc, (op, a, n, t) in ins.items():
        if op in MUSIC and a:
            s = a[0]
            if s >= 0x4000:
                ev['var']['script'].append(dict(file=f, op=MUSIC[op], var=s, places=places)); continue
            where = places
            if f in file_std or not places:
                where = places or ['(common script file %d)' % f]
            ev[s]['script'].append(dict(file=f, pc=pc, op=MUSIC[op], places=where))
for sid, hits in std_music.items():
    cf = sorted(callers.get(sid, ()))
    pl = sorted({p for f in cf for p in ctx.file_places(f)})
    for op, s in hits:
        if s >= 0x4000:
            continue
        ev[s]['std'].append(dict(std=sid, op=MUSIC[op], caller_files=cf, places=pl))

res = {}
for s in sorted(k for k in ev if isinstance(k, int)):
    res[s] = dict(name=seqname.get(s), **{k: v for k, v in ev[s].items()})
res['var'] = ev['var']
json.dump(res, open(out, 'w'), indent=1, ensure_ascii=False, default=list)
print('songs with evidence:', len(res) - 1)
