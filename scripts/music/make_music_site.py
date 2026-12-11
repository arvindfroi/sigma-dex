"""Everything the website's MUSIC tab shows, from the ROM: every game song as a MIDI file, a short preview as the game
plays it (Creature Maker's DS player, the one that matches the game note for note), and the list with titles and facts.

    python3 make_music_site.py ROM.nds OUT_DIR [--only SEQ_NAME ...] [--seconds 40]

OUT_DIR gets midi/<SEQ>.mid, preview/<SEQ>.mp3 and music_site.zip (both folders + engine/: the wasm player and the
plugin's data file, for the GitHub release the website build downloads). The list goes to data/music/songs.json (titles and facts only, no game data: that one is in git).
The MIDI and previews are Nintendo's music: published only as release files, never committed.

Titles, groups and the "In Sigma" line come from data/music/song_facts.json (where each song really plays in rc8: map
headers, scripts, code tables; written 2026-12-11 from scripts/music/song_scan.py's evidence). After editing it:
    python3 make_music_site.py --facts-only      (rewrites data/music/songs.json's titles and lines, no ROM needed)
"""
import argparse, json, os, re, shutil, subprocess, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../..'))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, '../origin_intro'))
import ndspy.rom, ndspy.soundArchive as sa
from sseq_to_midi import interpret
from make_plugin_data import want, title_of, load_names, DATA

CM = os.path.expanduser('~/creature-maker/editor')


# Who actually hears each battle theme in OUR game (Origin HG rc8 tables, checked 2026-12-02): seq -> (full line, spoiler-free line).
# The site shows the full line, and the spoiler-free one under SPOILERS > NO SPOILERS (no trainer names). Kept here so a rebuild of songs.json keeps it.
WHO = {
    1116: ('Wild Pok\u00e9mon (Kanto: the Kanto version).', 'Wild Pok\u00e9mon (Kanto: the Kanto version).'),
    1117: ('Almost every trainer (also Red, Green, Gold, Crystal, Steven, Cynthia, Goh, Norman, Janine, Archie, Maxie, Cyrus, Karen, Will, the Kimono Girls), Blue as your partner, and every double or multi battle, even gym leaders.',
           'Almost every trainer, and every double or multi battle, even gym leaders.'),
    1118: ('The Johto gym leaders and the Elite Four (Lorelei, Lance, Agatha, Bruno).', 'The Johto gym leaders and the Elite Four.'),
    1119: ('Silver only. The main rival Blue never gets it.', 'One rival only, not the main one.'),
    1120: ('Team Rocket: grunts, Archer, Ariana, Proton, Petrel and Giovanni as Rocket Boss.', 'Team Rocket and its leaders.'),
    1121: ('Suicune.', 'Suicune.'), 1122: ('Entei.', 'Entei.'), 1123: ('Raikou.', 'Raikou.'),
    1124: ('Giovanni (Hall of Fame, Victory Road, Mt. Silver) and Gold at the Mt. Silver summit. Not the League champion.',
           'A few late-game fights (Mt. Silver and others). Not the League champion.'),
    1125: ('Wild Pok\u00e9mon in Kanto after a flag, and Mewtwo, Latios and Latias.', 'Wild Pok\u00e9mon in Kanto after a flag, and a few legendaries.'),
    1126: ('The Kanto version of the trainer battle.', 'The Kanto version of the trainer battle.'),
    1127: ('The Kanto gym leaders, Misty, and Blue in all his own battles: his rival battles and the Champion\u2019s room.',
           'The Kanto gym leaders and the main rival in all his own battles.'),
    1132: ('Ho-Oh, by species.', 'Ho-Oh, by species.'), 1133: ('Lugia, by species.', 'Lugia, by species.'),
    1147: ('Not used in Sigma (a free slot).', 'Not used in Sigma (a free slot).'),
    1174: ('Groudon, Kyogre and Rayquaza. Arceus has no battle theme.', 'Groudon, Kyogre and Rayquaza. Arceus has no battle theme.'),
}

def group_of(name):
    n = name.replace('SEQ_', '')
    if n.startswith('ME_'): return 'Jingles'
    rest = re.sub(r'^(GS_|PL_)', '', n)
    if rest.startswith(('T_', 'C_')): return 'Towns and cities'
    if rest.startswith('R_'): return 'Routes'
    if rest.startswith(('VS_', 'WIN', 'BA_', 'WINBRAIN')): return 'Battles'
    if rest.startswith('EYE_'): return 'Trainer encounters'
    if rest.startswith(('D_', 'TO_', 'RYUUNOANA', 'CHAMPROAD')): return 'Caves and towers'
    if rest.startswith('E_') or rest in ('OTSUKIMI_EVENT', 'KAIDENPA', 'AIKOTOBA', 'IBUKI'): return 'Story events'
    if rest.startswith('RADIO'): return 'Radio'
    if rest.startswith('PT_'): return 'Pokeathlon'
    if rest.startswith('BF_'): return 'Battle Frontier'
    if rest.startswith(('TITLE', 'OPENING', 'STARTING', 'ENDING', 'POKEMON_THEME')): return 'Title and story'
    if re.sub(r'_PHC$', '', rest) in ('SHINKA', 'KOUKAN', 'BICYCLE', 'NAMINORI', 'POKESEN', 'FS', 'GYM', 'GAME', 'GAMEATARI', 'HUE'):
        return 'Everyday'
    if rest.startswith(('WIFI', 'BLD_GTC', 'GURUGURU')): return 'Wi-Fi'
    return 'Other'


def apply_facts(songs):
    """Title, group and the spoiler-free "In Sigma" line of every song from data/music/song_facts.json."""
    facts = json.load(open(os.path.join(ROOT, 'data/music/song_facts.json')))
    for s in songs:
        f = facts.get(str(s['seq']))
        if not f: continue
        s['title'] = f['title']
        if f.get('group'): s['group'] = f['group']
        s['who'] = f['where']; s.pop('who_nospoil', None)
    return songs


def seconds_of(tempo, tick):
    s, pt, pb = 0.0, 0, 120
    for t, b in sorted(tempo.items()):
        if t > tick: break
        s += (t - pt) / 48 * 60 / pb; pt, pb = t, b
    return s + (tick - pt) / 48 * 60 / pb


def main():
    if sys.argv[1:] == ['--facts-only']:
        path = os.path.join(ROOT, 'data/music/songs.json')
        songs = apply_facts(json.load(open(path)))
        with open(path, 'w') as f:
            json.dump(songs, f, ensure_ascii=False, indent=1)
        print('wrote data/music/songs.json (%d songs) from song_facts.json' % len(songs)); return
    ap = argparse.ArgumentParser()
    ap.add_argument('rom'); ap.add_argument('out')
    ap.add_argument('--only', nargs='*'); ap.add_argument('--seconds', type=float, default=40.0)
    ap.add_argument('--dat', default=os.path.join(ROOT, 'musikk_kit/sigma_ds.dat'), help="the plugin's data file (make_plugin_data.py)")
    a = ap.parse_args()
    rom_path = os.path.abspath(a.rom); out = os.path.abspath(a.out)
    rom = ndspy.rom.NintendoDSRom.fromFile(rom_path)
    sd = sa.SDAT(bytes(rom.getFileByName('data/sound/gs_sound_data.sdat')))
    name_of = load_names(os.path.join(DATA, 'hg_sound_names_sf2.tsv'))
    os.makedirs(out + '/midi', exist_ok=True); os.makedirs(out + '/preview', exist_ok=True); os.makedirs(out + '/tmp', exist_ok=True)

    songs = []
    for sid, (name, q) in enumerate(sd.sequences):
        if q is None or not want(name) or not (700 <= q.bankID <= 738): continue
        if a.only and name not in a.only: continue
        q.parse()
        tracks, tempo = interpret(q)
        notes = sum(1 for tr in tracks.values() for x in tr['items'] if x[1] == 'note')
        if not notes: continue
        end = max(tr['end'] for tr in tracks.values())
        loops = [tr['loop'] for tr in tracks.values() if tr.get('loop') is not None]
        progs = sorted({(b, p) for tr in tracks.values() for t, k, b, p, c in tr['items'] if k == 'prog'}, key=lambda x: x[1])
        instruments = []
        for _, p in progs:
            nm = name_of(q.bankID, p) or (name_of(700, p) if p < 60 else '')
            if nm and nm not in instruments: instruments.append(nm)
        length = seconds_of(tempo, end)
        bpm = sorted(tempo.items())[0][1] if tempo else 120
        songs.append({'seq': sid, 'name': name, 'title': title_of(name), 'group': group_of(name),
                      'bank': sd.banks[q.bankID][0].replace('BANK_', ''), 'seconds': round(length, 1),
                      'loop_from': round(seconds_of(tempo, min(loops)), 1) if loops else None,
                      'tracks': sum(1 for tr in tracks.values() if any(x[1] == 'note' for x in tr['items'])),
                      'notes': notes, 'bpm': bpm, 'instruments': instruments,
                      'midi': 'music/midi/%s.mid' % name, 'preview': 'music/preview/%s.mp3' % name})

    # MIDI: the exporter (all songs in one run, no samples)
    names = [s['name'] for s in songs]
    subprocess.run([sys.executable, os.path.join(HERE, 'sseq_to_midi.py'), rom_path, out + '/tmp', '--no-waves'] + names,
                   check=True, stdout=subprocess.DEVNULL)
    for s in songs:
        shutil.move('%s/tmp/%s.mid' % (out, s['name']), '%s/midi/%s.mid' % (out, s['name']))

    # previews: the game's own playback, the loop played on to the preview length, the end faded
    env = dict(os.environ, CM_GEN4_ROM=rom_path)
    for i, s in enumerate(songs):
        mp3 = '%s/preview/%s.mp3' % (out, s['name'])
        if os.path.exists(mp3): continue
        looping = s['loop_from'] is not None
        secs = a.seconds if looping else min(a.seconds, s['seconds'] + 1.5)
        wav = '%s/tmp/%s.wav' % (out, s['name'])
        subprocess.run(['luajit', os.path.join(HERE, 'hg_song_render.lua'), rom_path, str(s['seq']), '%.2f' % secs, wav,
                        '%s/tmp/%s.json' % (out, s['name'])], cwd=CM, env=env, check=True, stdout=subprocess.DEVNULL)
        fade = 'afade=t=out:st=%.2f:d=3,' % (secs - 3) if looping and secs > 6 else ''
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', wav, '-af', fade + 'loudnorm=I=-18:TP=-1.5', '-ar', '44100',
                        '-codec:a', 'libmp3lame', '-b:a', '64k', mp3], check=True)
        os.remove(wav)
        s['preview_seconds'] = round(secs, 1)
        print('%3d/%d %s' % (i + 1, len(songs), s['title']), flush=True)
    for s in songs:
        s.setdefault('preview_seconds', round(a.seconds if s['loop_from'] is not None else min(a.seconds, s['seconds'] + 1.5), 1))
    shutil.rmtree(out + '/tmp', ignore_errors=True)

    if not a.only:
        for s in songs:
            if s['seq'] in WHO: s['who'], s['who_nospoil'] = WHO[s['seq']]
        apply_facts(songs)
        with open(os.path.join(ROOT, 'data/music/songs.json'), 'w') as f:
            json.dump(songs, f, ensure_ascii=False, indent=1)
        # the website's player for uploaded versions: Sigma DS's engine (plugin/sigma-web, built with
        # `cargo build --release -p sigma_web --target wasm32-unknown-unknown`) and the plugin's data file
        engine = [(os.path.join(ROOT, 'plugin/target/wasm32-unknown-unknown/release/sigma_web.wasm'), 'engine/sigma_web.wasm'),
                  (a.dat, 'engine/sigma_ds.dat'),
                  # the Mac installer the MUSIC page's MAC button copies a Terminal line for
                  (os.path.join(HERE, 'install_mac.sh'), 'install_mac.sh')]
        for src, _ in engine:
            if not os.path.exists(src): sys.exit('missing %s (build it first)' % src)
        with zipfile.ZipFile(out + '/music_site.zip', 'w', zipfile.ZIP_STORED) as z:
            for s in songs:
                z.write('%s/midi/%s.mid' % (out, s['name']), 'midi/%s.mid' % s['name'])
                z.write('%s/preview/%s.mp3' % (out, s['name']), 'preview/%s.mp3' % s['name'])
            for src, name in engine:
                z.write(src, name)
        print('wrote data/music/songs.json (%d songs) and %s/music_site.zip (%.1f MB)' % (len(songs), out, os.path.getsize(out + '/music_site.zip') / 1e6))


if __name__ == '__main__':
    main()
