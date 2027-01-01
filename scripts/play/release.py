#!/usr/bin/env python3
"""A new public version of the game, in one go: the patches, their sizes and checksums, and site/play/patches/games.json.

    python3 scripts/play/release.py NEW.nds --release 1.1 --date "5 January 2027" \\
        --heartgold "HeartGold (USA).nds" --old "1.0=Pokemon Glory.nds"

NEW.nds    the finished game (with the version number on the title screen and in the banner: version_mark.py in the build).
--old      every version people already have, as NUMBER=FILE. All that games.json knows must be given, or their owners are stranded.
--dry      do everything in a temporary folder and show games.json, change nothing.
Each patch is decoded again with xdelta3 AND with the website's own patcher (node, verify.mjs), with the settings the page uses,
and compared with NEW.nds byte for byte. Keep NEW.nds: it is the --old of the next release."""
import argparse, binascii, hashlib, json, shutil, struct, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument('new', type=Path); ap.add_argument('--release', required=True); ap.add_argument('--date', required=True)
ap.add_argument('--heartgold', type=Path, required=True); ap.add_argument('--old', action='append', default=[], metavar='NUMBER=FILE')
ap.add_argument('--id', default='glory'); ap.add_argument('--site', type=Path, default=HERE.parents[1] / 'site/play'); ap.add_argument('--dry', action='store_true')
ap.add_argument('--unmarked', action='store_true', help='allow a game without the version number (only for trying the script)')
a = ap.parse_args()


def die(text): sys.exit('release: ' + text)


def facts(path):
    sha, crc, size = hashlib.sha1(), 0, 0
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 22), b''):
            sha.update(b); crc = binascii.crc32(b, crc); size += len(b)
    return {'sha1': sha.hexdigest(), 'crc32': '%08X' % crc, 'size': size}


def banner(path):
    with open(path, 'rb') as f:
        f.seek(0x68); at = struct.unpack('<I', f.read(4))[0]; f.seek(at + 0x340)        # the English title
        return f.read(0x100).decode('utf-16le').split('\0')[0]


patches = a.site / 'patches'
doc = json.loads((patches / 'games.json').read_text())
game = next((g for g in doc['games'] if g['id'] == a.id), None) or die('no game "%s" in games.json' % a.id)
name, now = game['name'], game.get('release', '1.0')
if facts(a.heartgold)['sha1'] != doc['base']['sha1']: die('%s is not the clean HeartGold (USA)' % a.heartgold)
new = facts(a.new)
title = banner(a.new)
if a.release not in title and not a.unmarked: die('the banner of %s says %r: the version number %s is not in the game. Add version_mark to the build (or --unmarked).' % (a.new.name, title, a.release))
if a.release == now or any(o.get('release') == a.release for o in game.get('old', [])): die('%s is already out' % a.release)

# every version that is out: the newest one in games.json and the ones listed under "old"
out = {o['release']: o for o in game.get('old', [])}
if game.get('file'): out[now] = {'release': now, 'version': game['version'], 'sha1': game['patched_sha1'], 'size': game['patched_size']}
given = {}
for spec in a.old:
    if '=' not in spec: die('--old wants NUMBER=FILE, got %r' % spec)
    number, path = spec.split('=', 1); given[number] = Path(path).expanduser()
missing = sorted(set(out) - set(given))
if missing: die('give --old for every version that is out; missing: %s' % ', '.join(missing))
for number, path in given.items():
    if number not in out: die('games.json does not know a version %s' % number)
    f = facts(path)
    if f['sha1'] != out[number]['sha1']: die('%s is not version %s (sha1 %s, expected %s)' % (path, number, f['sha1'], out[number]['sha1']))
    if f['sha1'] == new['sha1']: die('NEW is the same file as version %s' % number)

work = Path(tempfile.mkdtemp(prefix='release-'))
stem = name.replace(' ', '_')


def make(source, patch_name, window, header):
    patch = work / patch_name
    subprocess.run(['xdelta3', '-e', '-f', '-9', '-S', 'lzma', '-B', str(window), '-A=' + header, '-s', str(source), str(a.new), str(patch)], check=True)
    back = work / 'back.nds'
    subprocess.run(['xdelta3', '-d', '-f', '-B', str(window), '-s', str(source), str(patch), str(back)], check=True)
    if facts(back)['sha1'] != new['sha1']: die('%s does not give the new game back (xdelta3)' % patch_name)
    back.unlink()
    f = facts(patch)
    if f['size'] > 95_000_000: die('%s is %d MB: GitHub takes no file over 100 MB' % (patch_name, f['size'] // 1_000_000))
    return patch, f


full, ff = make(a.heartgold, '%s_%s.xdelta' % (stem, a.release), doc['base']['size'], '%s.nds//HeartGold (USA).nds/' % name)
checks = [(a.heartgold, full, 0, 0)]
olds = []
for number in sorted(given, reverse=True):
    before = name + ('' if number == '1.0' else ' ' + number)
    p, f = make(given[number], '%s_%s_to_%s.xdelta' % (stem, number, a.release), 1 << 29, '%s %s.nds//%s.nds/' % (name, a.release, before))
    olds.append({'release': number, 'version': out[number]['version'], 'sha1': out[number]['sha1'], 'size': out[number]['size'], 'file': p.name, 'patch_size': f['size'], 'patch_sha1': f['sha1']})
    checks.append((given[number], p, 1 << 20, 128))                                      # the same block settings as app.js
for source, patch, block, blocks in checks:
    subprocess.run(['node', str(HERE / 'verify.mjs'), str(a.site.resolve()), str(source), str(patch), new['sha1'], str(block), str(blocks)], check=True)

game.update({'version': '%s, %s' % (a.release, a.date), 'release': a.release, 'file': full.name, 'size': ff['size'], 'patch_sha1': ff['sha1'],
             'patched_sha1': new['sha1'], 'patched_crc32': new['crc32'], 'patched_size': new['size'], 'old': olds})
text = json.dumps(doc, indent=1) + '\n'
keep = {g.get('file') for g in doc['games']} | {o['file'] for g in doc['games'] for o in g.get('old', [])}
made = [full] + [work / o['file'] for o in olds]
if a.dry:
    print(text); print('dry run: the patches are in %s, nothing in %s was changed' % (work, a.site)); sys.exit()
for p in made: shutil.move(str(p), patches / p.name)
(patches / 'games.json').write_text(text)
shutil.rmtree(work, ignore_errors=True)
stale = [p for p in patches.glob('*.xdelta') if p.name not in keep]
for p in stale: p.unlink()
for p in made: print('  %-44s %10d bytes' % (p.name, (patches / p.name).stat().st_size))
print('removed: %s' % (', '.join(p.name for p in stale) or 'nothing'))
print('new game: %d bytes, sha1 %s, crc32 %s' % (new['size'], new['sha1'], new['crc32']))
print('Next: keep %s for the next release, then commit site/play/patches.' % a.new.name)
