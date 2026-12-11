"""The data file the Sigma DS plugin reads: every music instrument of the game (samples + the bank's note definitions)
and every song's notes (to recognise a song and give each track its sound), straight from the ROM.

    python3 make_plugin_data.py ROM.nds OUT.dat

Binary, little-endian (read by plugin/sigma-ds/src/data.rs):
  b'SGDS' u32 version (2; the plugin also reads 1)
  u32 n_samples; each: u32 len, u8 loop, u32 loop_start, u16 timer, i16[len]
  u32 n_banks; each: u16 bank, u16 n_programs; each program: str name, u8 n_regions; each region:
      u8 lo, u8 hi, u8 kind (0 sample, 1 PSG square, 2 PSG noise), u16 sample index or duty, u8 base key,
      u8 attack, u8 decay, u8 sustain, u8 release, u8 pan
  u32 n_songs; each: u16 seq id, str name, str title, u16 bank, u32 sseq bytes, u32 player heap, u8 volume,
      u16 n_tempos [(u32 tick, u16 bpm)], i32 loop tick (-1 = plays once), u32 end tick,
      u8 n_tracks; each: u8 track no, u16 n_programs [(u32 tick, u16 program)], u32 n_notes [(u32 tick, u8 key, u8 vel, u32 dur)],
          (version 2:) u8 MIDI channel (as the website's MIDI file has it), u32 n_controls [(u32 tick, u8 kind, u8 value)]
          kinds: 7 volume, 10 pan, 11 expression, 1 modulation depth, 0xE0 pitch bend (signed byte), 0x65 bend range
  str = u8 length + UTF-8
Ticks are the SSEQ's: 48 per quarter note. The sounds are Nintendo's: this file is for our group only, never public.
"""
import json, os, re, struct, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, '../origin_intro'))
import ndspy.rom, ndspy.soundArchive as sa
import sdat_cry as S
from make_soundfont import regions, swar_timers, load_names, DATA
from sseq_to_midi import interpret, midi_channels, drum_tracks_of, tidy

# Song titles: the Japanese sequence names in plain words (best effort; place names as in the English games).
# Where a name misleads, the title says where the song plays (decomp): TITLE plays under the opening film (intro_movie.c),
# POKEMON_THEME on the title screen (title_screen.c), STARTING / STARTING2 in Prof. Oak's new-game intro (oaks_speech.c).
WORDS = {
    'TITLE': 'Opening film', 'TITLE01': 'Unused (TITLE01)', 'OPENING_TITLE_G': 'Title (Gold)', 'OPENING_TITLE_S': 'Title (Silver)',
    'POKEMON_THEME': 'Title screen (Pokemon theme)', 'STARTING': "Prof. Oak's intro", 'STARTING2': "Prof. Oak's intro 2", 'SHINKA': 'Evolution', 'KOUKAN': 'Trade',
    'BICYCLE': 'Bicycle', 'NAMINORI': 'Surf', 'E_DENDOUIRI': 'Hall of Fame', 'ENDING': 'Ending', 'ENDING2': 'Ending 2',
    'T_WAKABA': 'New Bark Town', 'C_YOSHINO': 'Cherrygrove City', 'C_KIKYOU': 'Violet City', 'T_HIWADA': 'Azalea Town',
    'C_KOGANE': 'Goldenrod City', 'C_ENJU': 'Ecruteak City', 'C_ASAGI': 'Olivine City', 'C_TANBA': 'Cianwood City',
    'T_CHOUJI': 'Mahogany Town', 'C_FUSUBE': 'Blackthorn City', 'C_KUCHIBA': 'Vermilion City', 'C_YAMABUKI': 'Saffron City',
    'C_HANADA': 'Cerulean City', 'T_CHION': 'Lavender Town', 'C_TAMAMUSHI': 'Celadon City', 'C_SEKICHIKU': 'Fuchsia City',
    'C_NIBI': 'Pewter City', 'C_TOKIWA': 'Viridian City', 'T_MASARA': 'Pallet Town', 'T_GUREN': 'Cinnabar Island',
    'POKESEN': 'Pokemon Center', 'FS': 'Poke Mart', 'GYM': 'Gym', 'UTSUGI_RABO': "Prof. Elm's Lab", 'OHKIDO': 'Prof. Oak',
    'OHKIDO_RABO': "Prof. Oak's Lab", 'KABURENJOU': 'Dance Theater', 'GAME': 'Game Corner', 'GAMEATARI': 'Game Corner win',
    'BATTLETOWER': 'Battle Tower', 'BATTLETOWER2': 'Battle Tower 2', 'TO_MADATSUBOMI1': 'Sprout Tower',
    'D_CHIKATSUURO': 'Underground', 'D_UNKNOWN_ISEKI': 'Ruins of Alph', 'D_KOUEN': 'National Park', 'TO_YAKETA': 'Burned Tower',
    'TO_SUZU': 'Bell Tower', 'TO_TOUDAI': 'Lighthouse', 'D_AJITO': 'Rocket Hideout', 'D_KOORINONUKE': 'Ice Path',
    'RYUUNOANA': "Dragon's Den", 'D_IWAYAMA': 'Rock Tunnel', 'D_TOKIWANOMORI3': 'Viridian Forest', 'D_CHAMPROAD': 'Victory Road',
    'CHAMPROAD': 'Victory Road (gate)', 'E_TSURETEKE1': 'Follow me 1', 'E_TSURETEKE2': 'Follow me 2', 'E_RIVAL1': 'Rival appears',
    'E_RIVAL2': 'Rival appears 2', 'TAIKAIMAE': 'Before the contest', 'TAIKAIMAE_D5': 'Before the contest 2',
    'TAIKAI': 'Bug-Catching Contest', 'KAIDENPA': 'Rocket radio signal', 'SENKYO': 'Ruins / Sinjoh', 'SENKYO_R': 'Ruins / Sinjoh 2',
    'E_LINEAR': 'Magnet Train', 'KOUSOKUSEN': 'S.S. Aqua', 'OTSUKIMI_EVENT': 'Mt. Moon Square', 'RADIO_JINGLE': 'Radio jingle',
    'RADIO_KOMORIUTA': 'Radio lullaby', 'RADIO_MARCH': 'Pokemon March', 'RADIO_UNKNOWN': 'Unown radio', 'HUE': 'Poke Flute',
    'AIKOTOBA': 'Password', 'E_MINAKI': 'Eusine', 'IBUKI': 'Clair', 'EYE_J_SHOUJO': 'Trainer spotted (girl)',
    'EYE_J_SHOUNEN': 'Trainer spotted (boy)', 'EYE_J_AYASHII': 'Trainer spotted (suspicious)', 'EYE_BOUZU': 'Trainer spotted (Sage)',
    'EYE_MAIKO': 'Trainer spotted (Kimono Girl)', 'EYE_ROCKET': 'Trainer spotted (Rocket)', 'EYE_K_SHOUJO': 'Trainer spotted, Kanto (girl)',
    'EYE_K_SHOUNEN': 'Trainer spotted, Kanto (boy)', 'EYE_K_AYASHII': 'Trainer spotted, Kanto (suspicious)',
    'VS_NORAPOKE': 'Wild battle', 'VS_TRAINER': 'Trainer battle', 'VS_GYMREADER': 'Gym Leader battle', 'VS_RIVAL': 'Rival battle',
    'VS_ROCKET': 'Team Rocket battle', 'VS_SUICUNE': 'Suicune battle', 'VS_ENTEI': 'Entei battle', 'VS_RAIKOU': 'Raikou battle',
    'VS_CHAMP': 'Champion battle', 'VS_NORAPOKE_KANTO': 'Wild battle (Kanto)', 'VS_TRAINER_KANTO': 'Trainer battle (Kanto)',
    'VS_GYMREADER_KANTO': 'Gym Leader battle (Kanto)', 'WIN1': 'Victory (trainer)', 'WIN2': 'Victory (wild)', 'WIN2_NOT_FAN': 'Victory (wild, no fanfare)',
    'WIN3': 'Victory (Gym Leader)', 'VS_HOUOU': 'Ho-Oh battle', 'VS_LUGIA': 'Lugia battle', 'VS_KODAI': 'Legendary battle (Groudon, Kyogre, Rayquaza)',
    'BF_FACTORY': 'Battle Factory', 'BF_STAGE': 'Battle Arcade', 'BF_ROULETTE': 'Battle Hall', 'BF_CASTLE': 'Battle Castle',
    'BA_BRAIN': 'Frontier Brain battle', 'WINBRAIN': 'Victory (Frontier Brain)', 'GURUGURU': 'Spin trade', 'BLD_GTC': 'Global Terminal',
    'SAFARI_ROAD': 'Safari Zone gate', 'SAFARI_HOUSE': 'Safari Zone house', 'SAFARI_FIELD': 'Safari Zone', 'E_SUPPORT_M': 'Ethan',
    'E_SUPPORT_F': 'Lyra', 'E_MAIKO_MAI': 'Kimono Girls dance', 'E_MAIKO_THEME': 'Kimono Girls', 'E_HOUOU': 'Ho-Oh appears',
    'E_LUGIA': 'Lugia appears', 'E_G_PICHU': 'Spiky-eared Pichu', 'D_SHINTO': 'Sinjoh Ruins', 'E_ARCEUS': 'Arceus',
    'PHC': 'Pokewalker', 'WIFI_ACCESS': 'Wi-Fi', 'WIFI_PRESENT': 'Wi-Fi gift', 'WIFIUNION': 'Union Room', 'WIFIGAME': 'Wi-Fi game',
    'WIFIPARADE': 'Wi-Fi parade', 'WIFITOWER': 'Wi-Fi tower', 'RADIO_R_101': 'Radio show', 'RADIO_R_201': 'Radio show 2',
    'RADIO_TRAINER': 'Radio: trainer', 'RADIO_PT': 'Radio: Pokeathlon', 'RADIO_VARIETY': 'Radio: variety',
}


_FACT_TITLES = None


def _fact_titles():
    """SEQ name -> title from data/music/song_facts.json (where each song really plays, 2026-12-11), via songs.json's seq ids."""
    global _FACT_TITLES
    if _FACT_TITLES is None:
        _FACT_TITLES = {}
        root = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..'))
        try:
            facts = json.load(open(os.path.join(root, 'data/music/song_facts.json')))
            for s in json.load(open(os.path.join(root, 'data/music/songs.json'))):
                if str(s['seq']) in facts: _FACT_TITLES[s['name']] = facts[str(s['seq'])]['title']
        except (OSError, ValueError):
            pass
    return _FACT_TITLES


def title_of(name):
    if name in _fact_titles(): return _fact_titles()[name]
    n = re.sub(r'^SEQ_', '', name)
    if n.startswith('ME_'): return 'Jingle: ' + n[3:].replace('_', ' ').lower()
    if n.startswith('PL_'): n = n[3:]
    n = re.sub(r'^GS_', '', n)
    m = re.match(r'R_(\d+)_(\d+)(_PHC)?$', n)
    if m: return 'Route %d%s' % (int(m.group(2)), ' (Pokewalker)' if m.group(3) else '')
    if n.startswith('PT_'): return 'Pokeathlon: ' + n[3:].replace('_', ' ').lower()
    base = re.sub(r'_PHC$', '', n)
    t = WORDS.get(base)
    if t: return t + (' (Pokewalker)' if n.endswith('_PHC') else '')
    return n.replace('_', ' ').title()


def want(name):
    n = name or ''
    if not n.startswith('SEQ_') or n.startswith('SEQ_SE_') or n.startswith('SEQ_GS_P_') or n.startswith('SEQ_PL_P_'): return False
    return not any(k in n for k in ('DUMMY', 'SILENCE', 'TEST_', 'BGM_END', 'AIF_', 'GS_P_'))


def main():
    rom_path, out = sys.argv[1], sys.argv[2]
    rom = ndspy.rom.NintendoDSRom.fromFile(rom_path)
    raw = bytes(rom.getFileByName('data/sound/gs_sound_data.sdat'))
    sd = sa.SDAT(raw); sym = S.symbols(raw)
    wavarc = lambda bank, idx: sym['WAVARC'][bank.waveArchiveIDs[idx]] if idx < len(bank.waveArchiveIDs) else None

    samples, sample_index, decoded = [], {}, {}
    def sample(arc, wid):
        key = (arc, wid)
        if key in sample_index: return sample_index[key]
        if arc not in decoded:
            sw = S.swar_of(raw, arc); decoded[arc] = (S.waves(sw), swar_timers(sw))
        w, tm = decoded[arc][0][wid], decoded[arc][1][wid]
        loop, ls = 0, 0
        if w['loop']:
            pw = {0: 4, 1: 2, 2: 8}.get(w['type'], 4)
            ls = max(0, w['loop_start'] * pw - (8 if w['type'] == 2 else 0))
            if ls < len(w['pcm']) - 8: loop = 1
            else: ls = 0
        samples.append((np.asarray(w['pcm'], dtype='<i2'), loop, ls, tm))
        sample_index[key] = len(samples) - 1
        return sample_index[key]

    name_of = load_names(os.path.join(DATA, 'hg_sound_names_sf2.tsv'))
    banks = []
    for bid in range(700, 739):
        bank = sd.banks[bid][1]
        progs = []
        for p, ins in enumerate(bank.instruments):
            regs = []
            if ins is not None:
                for lo, hi, nd in regions(ins):
                    t = int(nd.type)
                    if t == 2: kind, ref = 1, nd.waveID % 8
                    elif t == 3: kind, ref = 2, 0
                    else:
                        arc = wavarc(bank, nd.waveArchiveIDID)
                        if arc is None: continue
                        kind, ref = 0, sample(arc, nd.waveID)
                    regs.append((lo, hi, kind, ref, nd.pitch, nd.attack, nd.decay, nd.sustain, nd.release, nd.pan))
            kinds = {r[2] for r in regs}
            if not regs: nm = ''
            elif kinds == {1}: nm = 'Square ' + '/'.join(sorted({'%d' % (r[3] + 1) for r in regs})) + '/8'
            elif kinds == {2}: nm = 'Noise'
            elif len(regs) > 10: nm = 'Drum kit'
            else: nm = tidy(name_of(bid, p) or (name_of(700, p) if p < 60 else '')) or 'Sound %d' % p
            progs.append((nm, regs))
        banks.append((bid, progs))

    players = sd.sequencePlayers
    songs = []
    for sid, (name, q) in enumerate(sd.sequences):
        if q is None or not want(name) or not (700 <= q.bankID <= 738): continue
        q.parse()
        tracks, tempo = interpret(q)
        chan = midi_channels(tracks, drum_tracks_of(tracks, sd.banks[q.bankID][1]))
        trs = []
        for tn, tr in sorted(tracks.items()):
            notes = [(t, a, b, c) for t, k, a, b, c in tr['items'] if k == 'note' and 0 <= a < 128]
            progs = [(t, b) for t, k, a, b, c in tr['items'] if k == 'prog']
            ctrls, rng = [], None
            for t, k, a, b, c in tr['items']:
                if k == 'cc' and a in (1, 7, 10, 11): ctrls.append((t, a, max(0, min(127, b))))
                elif k == 'bend':
                    if b != rng: ctrls.append((t, 0x65, max(0, min(127, b)))); rng = b
                    ctrls.append((t, 0xE0, a & 0xFF))
            if notes: trs.append((tn, progs, notes, chan.get(tn, 0), ctrls))
        if not trs: continue
        loops = [tr.get('loop') for tr in tracks.values() if tr.get('loop') is not None]
        end = max(tr['end'] for tr in tracks.values())
        pl = players[q.playerID][1] if q.playerID < len(players) and players[q.playerID] else None
        songs.append((sid, name, title_of(name), q.bankID, len(q._eventsData) + 0x1C, getattr(pl, 'heapSize', 0) if pl else 0, q.volume,
                      sorted(tempo.items()), min(loops) if loops else -1, end, trs))

    def s8(x): b = x.encode('utf-8')[:255]; return struct.pack('<B', len(b)) + b
    parts = [b'SGDS', struct.pack('<I', 2), struct.pack('<I', len(samples))]
    for pcm, loop, ls, tm in samples:
        parts += [struct.pack('<IBIH', len(pcm), loop, ls, tm), pcm.tobytes()]
    parts.append(struct.pack('<I', len(banks)))
    for bid, progs in banks:
        parts.append(struct.pack('<HH', bid, len(progs)))
        for nm, regs in progs:
            parts.append(s8(nm) + struct.pack('<B', len(regs)))
            for r in regs: parts.append(struct.pack('<BBBHBBBBBB', *r))
    parts.append(struct.pack('<I', len(songs)))
    total_notes = 0
    for sid, name, title, bank, size, heap, vol, tempos, loop, end, trs in songs:
        parts += [struct.pack('<H', sid), s8(name), s8(title), struct.pack('<HIIB', bank, size, heap, vol),
                  struct.pack('<H', len(tempos))] + [struct.pack('<IH', t, b) for t, b in tempos]
        parts += [struct.pack('<iIB', loop, end, len(trs))]
        for tn, progs, notes, ch, ctrls in trs:
            parts.append(struct.pack('<BH', tn, len(progs)) + b''.join(struct.pack('<IH', t, p) for t, p in progs))
            parts.append(struct.pack('<I', len(notes)) + b''.join(struct.pack('<IBBI', t, k, v, d) for t, k, v, d in notes))
            parts.append(struct.pack('<BI', ch, len(ctrls)) + b''.join(struct.pack('<IBB', t, k, v) for t, k, v in ctrls))
            total_notes += len(notes)
    data = b''.join(parts)
    open(out, 'wb').write(data)
    print('%s: %.1f MB, %d samples, %d banks, %d songs, %d notes' % (out, len(data) / 1e6, len(samples), len(banks), len(songs), total_notes))
    print('e.g.:', [(s[1], s[2]) for s in songs if s[1] in ('SEQ_GS_D_KOUEN', 'SEQ_GS_R_1_29', 'SEQ_GS_VS_TRAINER')])


if __name__ == '__main__':
    main()
