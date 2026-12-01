#!/usr/bin/env python3
"""Set generator v3 (1 Dec 2026, Arvind: "trene en predictor på sets ved å bruke smogon som inspirasjon. Den får en pokemon
sine variabler som stats ability vekt alt mulig UTENOM navn ... den skal gjette settene ... også EVs og nature item etc
alt sammen. Vi belønner den for hvert punkt ... på en slags skala. Jo mindre forsøk den trenger ... jo bedre ... istedenfor
å gjette neste ord så gjetter den neste del av settet").

Data: Smogon's written sets (data.pkmn.cc/sets, Gen 3-9 and Champions, standard singles and doubles formats; fetched
into .cache/sets, never committed): about 15,000 whole sets, so the parts belong together (moves + ability + item +
nature + EVs of one set), unlike usage counts.

The model writes a set one part at a time, each part chosen from the legal options given the Pokemon and everything
chosen before it (like a language model picks the next word): move 1, move 2, move 3, move 4, ability, item, nature,
EV spread. What it sees is everything but the name: stats, types, abilities (Showdown's rating and kind of effect),
weight, height, colour, egg groups, whether it still evolves, its whole movepool (every learnable move with its power,
type, side, flags, how it compares with the rest of the movepool, how often other Pokemon that can learn it use it in
their sets), the format (singles/doubles, generation, tier level), and the parts already chosen. One gradient boosted
tree model per kind of part ranks the options.

Score (the "reward on a scale, fewer tries is better"): every part gets 1 / (the number of tries until a right answer),
so right first = 1, second = 0.5, third = 0.33 ...; a Smogon slot with alternatives ("Freeze-Dry / Moonblast") counts
either. EVs get 1 - distance (how many EV points are in the wrong stats, out of 1016). The set's score is the mean of
its parts. The model plays it for real (its own earlier picks, right or wrong, are what it builds on).

Rule written BEFORE the first result (1 Dec 2026): the generator replaces today's set builder (set_predictor.py with
set_model2 + set_parts2) if, on Pokemon it never saw (5 folds by evolution family) and that are not in the Champions
usage data today's builder learned from, its mean set score is at least 2 points higher (out of 100) and a paired
bootstrap's 95 % interval of the difference is above 0. Otherwise it is not used and the numbers are reported.

    python scripts/set_gen.py test       # the folds, the score per part, the comparison
    python scripts/set_gen.py train      # -> data/engine/set_gen.pkl (only after a test that passes the rule)

With the rules while writing the picks may not break a set (tries are counted on the legal moves): 65.1 vs 59.5 (+5.5,
95 % +4.8 to +6.2), PASSED. First test without the rules (1 Dec 2026, 1723 Gen 9 sets of 1078 Pokemon not in Champions, never seen in training): whole-set score 65.5 vs
today's builder 59.5 (+6.0, 95 % +5.2 to +6.7): PASSED. Per part (new / old): move 1 0.80 / 0.71, move 2 0.71 / 0.71,
move 3 0.59 / 0.58, move 4 0.49 / 0.51, ability 0.94 / 0.88, item 0.48 / 0.24, nature 0.71 / 0.63, EVs 0.72 / 0.69.
"""
import argparse
import json
import pickle
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

import learnset_model2 as lm2
import moveset_data as md
import set_model2 as sm2
import set_parts2 as sp2
import set_predictor as sp
from dexlib import ROOT

CACHE = ROOT / ".cache" / "sets"
MODEL = ROOT / "data" / "engine" / "set_gen.pkl"
TYPES = md.TYPES
STATS = ["hp", "atk", "def", "spa", "spd", "spe"]
NATURE_STATS = {n: (u, d) for (u, d), n in sp.NATURE_OF.items()}
NATURES = sorted(NATURE_STATS) + ["Hardy"]
TIER = {"ubers": 6, "anythinggoes": 7, "nationaldexubers": 6, "ou": 5, "nationaldex": 5, "doublesou": 5, "uu": 4, "ubersuu": 4,
        "nationaldexuu": 4, "ru": 3, "nationaldexru": 3, "nu": 2, "pu": 1, "zu": 0, "lc": -2, "nfe": -1, "monotype": 4,
        "nationaldexmonotype": 4, "battlespotsingles": 5, "battlespotdoubles": 5, "dreamworldou": 5, "nationaldexdoubles": 5}
SKIP_SETS = re.compile(r"hackmons|stabmons|almostanyability|mixandmega|camomons|godlygift|inheritance|partnersincrime|cap|1v1|2v2|"
                       r"letsgo|bdsp|triples|middlecup|petitcup|pikacup|nc19|stadium|tradebacks|^gen\d$|^champions$|dlc1")
NEG = 30                       # negatives kept per move step in training (all positives are kept)
STEPS = ["move", "move", "move", "move", "ability", "item", "nature", "evs"]


def nid(s):
    return sp.nid(s)


# ---------------------------------------------------------------- data
def formats():
    out = []
    for p in sorted(CACHE.glob("smogon_*.json")):
        f = p.stem[len("smogon_"):]
        if re.match(r"^(gen[3-9]|champions)", f) and not SKIP_SETS.search(f):
            out.append(f)
    return out


def fmt_info(f):
    gen = 9 if f.startswith("champions") else int(f[3])
    rest = f[4:] if f.startswith("gen") else f[len("champions"):]
    doubles = bool(re.search(r"doubles|vgc", rest))
    tier = 5 if re.match(r"vgc|battlespot|doublesou", rest) else TIER.get(rest, 4)
    return {"gen": gen, "doubles": doubles, "tier": tier, "lc": rest == "lc", "champions": f.startswith("champions")}


def as_list(v):
    if v is None:
        return []
    return v if isinstance(v, list) else [v]


def ev_options(v, champions):
    out = []
    for e in as_list(v):
        if not isinstance(e, dict):
            continue
        e = {k: int(x) for k, x in e.items() if k in STATS}
        if champions or (e and max(e.values()) <= 32 and sum(e.values()) <= 66):
            e = {k: max(0, min(252, x * 8 - 4)) for k, x in e.items() if x}
        out.append(np.array([e.get(k, 0) for k in STATS], float))
    return out


def family_of(dex, name):
    """the evolution family (root of the prevo chain of the base form): folds keep a whole family together"""
    e = dex.get(nid(name)) or {}
    base = e.get("baseSpecies") or name
    e = dex.get(nid(base)) or e
    seen = set()
    while e.get("prevo") and e["prevo"] not in seen:
        seen.add(e["prevo"])
        e = dex.get(nid(e["prevo"])) or {}
    return nid(e.get("name") or base)


def collect():
    ref = md.load()
    dex = sp.pokedex()
    move_id = {nid(m): m for m in ref["moves"]}
    move_id.update({nid(m): "Hidden Power" for m in ("hiddenpower" + t for t in [x.lower() for x in TYPES])})
    items = []
    for f in formats():
        info = fmt_info(f)
        data = json.loads((CACHE / ("smogon_%s.json" % f)).read_text(encoding="utf-8"))
        for species, sets in data.items():
            oi = sp.official_info(ref, dex, species)
            e = dex.get(nid(species))
            if not oi or not e or not oi["learn"]:
                continue
            learn = oi["learn"]
            for sname, s in sets.items():
                slots = []
                for slot in s.get("moves") or []:
                    opts = [move_id.get(nid(o)) for o in as_list(slot)]
                    opts = [o for o in dict.fromkeys(opts) if o and o in learn]
                    if opts:
                        slots.append(opts)
                if len(slots) < 3:
                    continue
                abil = as_list(s.get("ability"))
                abilities = [a for a in dict.fromkeys(oi["abilities"]) if a]
                if not abil and len(abilities) == 1:
                    abil = abilities
                items.append({"species": species, "family": family_of(dex, species), "fmt": f, "info": info, "oi": oi, "dex": e,
                              "slots": slots[:4], "ability": [a for a in abil if a in abilities], "item": as_list(s.get("item")),
                              "nature": [n for n in as_list(s.get("nature")) if n in NATURES or n in ("Serious", "Docile", "Bashful", "Quirky")],
                              "evs": ev_options(s.get("evs"), info["champions"])})
    return ref, dex, items


# ---------------------------------------------------------------- features
COLORS = ["Red", "Blue", "Yellow", "Green", "Black", "Brown", "Purple", "Gray", "White", "Pink"]
EGG = ["Monster", "Water 1", "Bug", "Flying", "Field", "Fairy", "Grass", "Human-Like", "Water 3", "Mineral", "Amorphous", "Water 2",
       "Ditto", "Dragon", "Undiscovered"]


def mon_vec(it):
    st = it["oi"]["stats"]
    m = sp.mon_feats(st, it["oi"]["types"])
    e = it["dex"]
    info = it["info"]
    return [m["hp"], m["atk"], m["def"], m["spa"], m["spd"], m["spe"], m["bst"], m["phys"], m["bulk"],
            float(e.get("weightkg") or 0), float(e.get("heightm") or 0), float(bool(e.get("evos"))),
            *[float(t in m["types"]) for t in TYPES], float(COLORS.index(e["color"]) if e.get("color") in COLORS else -1),
            *[float(g in (e.get("eggGroups") or [])) for g in EGG],
            float(info["gen"]), float(info["doubles"]), float(info["tier"]), float(info["lc"]),
            float(len(it["oi"]["learn"])), float(len(set(it["oi"]["abilities"])))]


def move_facts(ref, moves):
    """what the chosen moves are so far"""
    infos = [ref["moves"].get(m) or {} for m in moves]
    att = [i for i in infos if i.get("category") in ("Physical", "Special")]
    stat = [i for i in infos if i.get("category") == "Status"]
    setup = lambda k: float(any(i.get("target") in ("self", "adjacentAllyOrSelf") and (i.get("boosts") or {}).get(k, 0) > 0 for i in stat))
    names = set(moves)
    return [float(len(moves)), float(len(att)), float(sum(i.get("category") == "Physical" for i in att)), float(sum(i.get("category") == "Special" for i in att)),
            float(len(stat)), setup("atk"), setup("spa"), setup("spe"), setup("def") + setup("spd"),
            float(any(i.get("heal") for i in infos) or bool(names & {"Rest", "Wish", "Strength Sap", "Pain Split"})),
            float(any(i.get("switch") for i in infos)), float(any((i.get("priority") or 0) > 0 for i in att)),
            float(any(i.get("side") in sp.HAZARDS for i in infos)), float(bool(names & {"Protect", "Detect"})),
            float(any(i.get("status") in ("par", "brn", "slp", "tox", "psn") for i in stat)),
            float(any(i.get("weather") for i in infos)), float(any(i.get("pseudo") == "trickroom" for i in infos)),
            float(bool(names & {"Trick", "Switcheroo"})), float(any(i.get("self_ko") for i in infos)),
            *[float(any(i.get("type") == t for i in att)) for t in TYPES]]


class Priors:
    """how often a move / ability / item / nature shows up in the sets of OTHER families (counts per family, so a
    family's own sets can be left out)"""

    def __init__(self, items):
        self.tot = defaultdict(Counter)       # kind -> key -> count over all
        self.fam = defaultdict(lambda: defaultdict(Counter))
        self.base = defaultdict(Counter)
        self.basefam = defaultdict(lambda: defaultdict(Counter))
        for it in items:
            f = it["family"]
            used = {m for s in it["slots"] for m in s}
            for m in it["oi"]["learn"]:
                self.base["move"][m] += 1
                self.basefam["move"][f][m] += 1
                if m in used:
                    self.tot["move"][m] += 1
                    self.fam["move"][f][m] += 1
            for kind in ("ability", "item", "nature"):
                for x in set(it[kind]):
                    self.tot[kind][x] += 1
                    self.fam[kind][f][x] += 1
                self.base[kind]["*"] += 1
                self.basefam[kind][f]["*"] += 1

    def get(self, kind, key, family=None):
        n = self.tot[kind][key] - (self.fam[kind][family][key] if family else 0)
        if kind == "move":
            d = self.base[kind][key] - (self.basefam[kind][family][key] if family else 0)
        else:
            d = self.base[kind]["*"] - (self.basefam[kind][family]["*"] if family else 0)
        return n / d if d > 0 else 0.0


class Space:
    """the options of each kind of part, fixed from the training sets"""

    def __init__(self, items, ref):
        c = Counter(x for it in items for x in it["item"])
        self.items = [x for x, n in c.most_common() if n >= 15]
        ev = Counter()
        for it in items:
            for e in it["evs"]:
                ev[tuple(int(round(x / 4) * 4) for x in e)] += 1
        self.spreads = [np.array(s, float) for s, n in ev.most_common(60)]
        R = sp2.ratings()
        self.item_info = R["items"]


_MOVE_CACHE = {}


def move_base(ref, it, pri, fam):
    """set_model2's features of every learnable move (they do not depend on the parts chosen): once per Pokemon and fold"""
    key = (id(pri), it["species"], fam)
    if key not in _MOVE_CACHE:
        learn = set(it["oi"]["learn"])
        prior = {m: pri.get("move", m, fam) for m in learn}
        mf = sp.mon_feats(it["oi"]["stats"], it["oi"]["types"])
        names, X = sm2.rows_for_mon(ref, learn, mf, [a for a in it["oi"]["abilities"] if a], prior)
        infos = [ref["moves"][n] for n in names]
        att = np.array([i.get("category") in ("Physical", "Special") for i in infos])
        typ = np.array([TYPES.index(i["type"]) if i.get("type") in TYPES else -1 for i in infos])
        _MOVE_CACHE[key] = (names, X, att, typ)
    return _MOVE_CACHE[key]


def move_rows(ref, it, chosen, pri, fam, mon):
    """one row per legal next move: set_model2's move features + priors + the Pokemon + what is chosen so far"""
    names, X, att, typ = move_base(ref, it, pri, fam)
    keep = np.array([n not in chosen for n in names])
    ctx = np.array(move_facts(ref, chosen), np.float32)
    cinfo = [ref["moves"].get(m) or {} for m in chosen]
    att_types = {TYPES.index(c["type"]) for c in cinfo if c.get("category") in ("Physical", "Special") and c.get("type") in TYPES}
    same = np.array([a and t in att_types for a, t in zip(att, typ)], np.float32)
    n = int(keep.sum())
    rows = np.hstack([X[keep], np.tile(np.array(mon, np.float32), (n, 1)), np.tile(ctx, (n, 1)),
                      same[keep, None], att[keep, None].astype(np.float32), (~att[keep])[:, None].astype(np.float32)])
    return [m for m, k in zip(names, keep) if k], rows


def ability_rows(ref, it, chosen, pri, fam, mon):
    R = sp2.ratings()["abilities"]
    opts = [a for a in dict.fromkeys(it["oi"]["abilities"]) if a]
    rt = [R.get(a, {}).get("rating", np.nan) for a in opts]
    best = np.nanmax(rt) if not all(np.isnan(rt)) else np.nan
    cm = [ref["moves"].get(m) or {} for m in chosen]
    ctx = move_facts(ref, chosen)
    rows = []
    for i, (a, r) in enumerate(zip(opts, rt)):
        on = set(R.get(a, {}).get("on") or [])
        boost = sum(lm2.ability_boost([a], m, it["oi"]["types"]) for m in cm)
        rows.append([r, r - best, float(len(opts)), float(i), pri.get("ability", a, fam), boost,
                     *[float(h in on) for h in sp2.AB_ON], *mon, *ctx])
    return opts, np.array(rows, np.float32)


def item_rows(ref, it, chosen, ability, space, pri, fam, mon):
    ctx = move_facts(ref, chosen)
    R = sp2.ratings()["abilities"]
    on = set(R.get(ability, {}).get("on") or []) if ability else set()
    types = it["oi"]["types"]
    weak_ground = float(md.effectiveness("Ground", types) > 1)
    rows = []
    for k, name in enumerate(space.items):
        info = space.item_info.get(name, {})
        rows.append([float(k), pri.get("item", name, fam), float(info.get("choice", False)), float(info.get("berry", False)),
                     weak_ground, float("onModifyAtk" in on), float("onModifySpe" in on), *mon, *ctx])
    return list(space.items), np.array(rows, np.float32)


def nature_rows(ref, it, chosen, item, space, pri, fam, mon):
    ctx = move_facts(ref, chosen)
    st = it["oi"]["stats"]
    order = {"atk": "attack", "def": "defense", "spa": "sp_attack", "spd": "sp_defense", "spe": "speed"}
    choice = float(bool(item) and item.startswith("Choice"))
    rows = []
    for k, n in enumerate(NATURES):
        u, d = NATURE_STATS.get(n, (None, None))
        rows.append([float(k), pri.get("nature", n, fam), float(st.get(order.get(u, ""), 0) or 0), float(st.get(order.get(d, ""), 0) or 0),
                     *[float(u == s) for s in STATS[1:]], *[float(d == s) for s in STATS[1:]], choice,
                     float(item == "Choice Scarf"), *mon, *ctx])
    return NATURES, np.array(rows, np.float32)


def ev_rows(ref, it, chosen, nature, space, mon):
    ctx = move_facts(ref, chosen)
    u, d = NATURE_STATS.get(nature, (None, None))
    rows = []
    for k, s in enumerate(space.spreads):
        rows.append([float(k), *(s / 252.0), *[float(u == x) for x in STATS[1:]], *[float(d == x) for x in STATS[1:]], *mon, *ctx])
    return list(range(len(space.spreads))), np.array(rows, np.float32)


# ---------------------------------------------------------------- training rows (the right earlier parts given: "teacher forcing")
def rows_for(ref, items, space, pri, rng, leave_out=True):
    data = {k: [[], [], []] for k in ("move", "ability", "item", "nature", "evs")}
    for gi, it in enumerate(items):
        fam = it["family"] if leave_out else None
        mon = mon_vec(it)
        chosen = []
        for k in range(len(it["slots"])):
            pos = {m for s in it["slots"][k:] for m in s}
            names, X = move_rows(ref, it, chosen, pri, fam, mon)
            y = np.array([n in pos for n in names])
            keep = np.nonzero(y)[0].tolist() + rng.choice(np.nonzero(~y)[0], min(NEG, int((~y).sum())), replace=False).tolist()
            data["move"][0].append(X[keep]); data["move"][1].append(y[keep]); data["move"][2] += [gi] * len(keep)
            chosen.append(it["slots"][k][0])
        abil = it["ability"][0] if it["ability"] else None
        if it["ability"] and len(set(a for a in it["oi"]["abilities"] if a)) > 1:
            names, X = ability_rows(ref, it, chosen, pri, fam, mon)
            data["ability"][0].append(X); data["ability"][1].append(np.array([n in it["ability"] for n in names])); data["ability"][2] += [gi] * len(names)
        item = next((x for x in it["item"] if x in space.items), None)
        if item:
            names, X = item_rows(ref, it, chosen, abil, space, pri, fam, mon)
            data["item"][0].append(X); data["item"][1].append(np.array([n in it["item"] for n in names])); data["item"][2] += [gi] * len(names)
        if it["nature"]:
            names, X = nature_rows(ref, it, chosen, item, space, pri, fam, mon)
            data["nature"][0].append(X); data["nature"][1].append(np.array([n in it["nature"] for n in names])); data["nature"][2] += [gi] * len(names)
        if it["evs"]:
            names, X = ev_rows(ref, it, chosen, it["nature"][0] if it["nature"] else None, space, mon)
            dist = np.array([min(np.abs(s - e).sum() for e in it["evs"]) for s in space.spreads])
            data["evs"][0].append(X); data["evs"][1].append(dist <= dist.min() + 1e-6); data["evs"][2] += [gi] * len(names)
    return {k: (np.vstack(v[0]), np.concatenate(v[1]).astype(int)) for k, v in data.items() if v[0]}


CAT = {"move": None, "ability": None, "item": [0], "nature": [0], "evs": [0]}


def fit(rows):
    from sklearn.ensemble import HistGradientBoostingClassifier
    models = {}
    for k, (X, y) in rows.items():
        m = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.06, max_leaf_nodes=31, min_samples_leaf=40, l2_regularization=1.0,
                                           categorical_features=CAT[k], random_state=0)
        models[k] = m.fit(X, y)
    return models


def score(model, X):
    return model.predict_proba(X)[:, 1]


# ---------------------------------------------------------------- rules while writing (like constrained decoding)
# 1 Dec 2026, after the first sets: picked one part at a time, a set could end up with two physical and two special
# attacks, Choice Band and Modest (Crepawmon), or four status moves (Raymon). These rules skip options that break the
# set, the same rules as set_predictor.py's builder; the test is run with them.
INFLICT = ("par", "brn", "slp", "tox", "psn")
HEAL = {"Rest", "Wish", "Strength Sap", "Pain Split", "Roost", "Recover", "Slack Off", "Soft-Boiled", "Milk Drink", "Synthesis",
        "Moonlight", "Morning Sun", "Shore Up", "Heal Order", "Lunar Blessing", "Jungle Healing"}


def _cat(ref, m):
    c = (ref["moves"].get(m) or {}).get("category")
    return "Status" if m in sp.COUNTER else c


def move_ok(ref, learn, chosen, m):
    i = ref["moves"].get(m) or {}
    if m in sp.NEVER or i.get("self_ko"):
        return False
    inflicts = lambda x: (ref["moves"].get(x) or {}).get("status") in INFLICT or x == "Yawn"
    heals = lambda x: x in HEAL or bool((ref["moves"].get(x) or {}).get("heal") and _cat(ref, x) == "Status")
    if inflicts(m) and any(inflicts(c) for c in chosen) or heals(m) and any(heals(c) for c in chosen):
        return False
    if m == "Rest" and "Sleep Talk" not in learn or m == "Sleep Talk" and "Rest" not in chosen:
        return False
    after = chosen + [m]
    cats = [_cat(ref, x) for x in after]
    if cats.count("Status") > 2:
        return False
    if min(cats.count("Physical"), cats.count("Special")) > 1:
        return False
    if len(chosen) == 3 and all(_cat(ref, x) == "Status" for x in chosen) and cats[-1] == "Status" and any(
            _cat(ref, x) in ("Physical", "Special") for x in learn if x not in after):
        return False                       # a set needs an attack when the movepool has one
    return True


def pick_move(ref, learn, chosen, names, sc):
    if "Rest" in chosen and "Sleep Talk" not in chosen and "Sleep Talk" in names:
        return "Sleep Talk"
    for i in np.argsort(-sc):
        if move_ok(ref, learn, chosen, names[i]):
            return names[i]
    for i in np.argsort(-sc):                  # nothing fits (a tiny movepool): anything but the never-moves
        if names[i] not in sp.NEVER and not (ref["moves"].get(names[i]) or {}).get("self_ko"):
            return names[i]
    return names[int(np.argmax(sc))]


def side(ref, moves):
    """the side most of its attacks are on (a tie = no side); Body Press and Foul Play do not use the user's attack stats"""
    cats = [_cat(ref, m) for m in moves if m not in ("Body Press", "Foul Play")]
    p, s_ = cats.count("Physical"), cats.count("Special")
    return "Physical" if p > s_ else "Special" if s_ > p else None


def item_ok(ref, it, moves, ability, name):
    infos = [ref["moves"].get(m) or {} for m in moves]
    status = any(_cat(ref, m) == "Status" for m in moves)
    sd = side(ref, moves)
    types = it["oi"]["types"]
    if name.startswith("Choice") and status or name == "Choice Band" and sd != "Physical" or name == "Choice Specs" and sd != "Special":
        return False
    if name == "Eviolite" and not it["oi"].get("nfe") or name == "Black Sludge" and "Poison" not in types:
        return False
    if name == "Air Balloon" and not md.effectiveness("Ground", types) > 1 or name == "Light Clay" and not any(i.get("side") in sp.SCREENS for i in infos):
        return False
    if name in sp.WEATHER_ROCK and not any(i.get("weather") for i in infos):
        return False
    if name in ("Toxic Orb", "Flame Orb") and ability not in sp2.ORB:
        return False
    return True


def nature_ok(ref, moves, nature):
    u, d = NATURE_STATS.get(nature, (None, None))
    sd = side(ref, moves)
    return not (sd == "Physical" and d == "atk" or sd == "Special" and d == "spa")


def ev_ok(ref, moves, spread):
    """EVs go to the attacking stat the set's attacks use (spread in STATS order)"""
    sd = side(ref, moves)
    return not (sd == "Physical" and spread[3] > spread[1] or sd == "Special" and spread[1] > spread[3])


def first_ok(order, ok):
    return next((x for x in order if ok(x)), order[0])


# ---------------------------------------------------------------- playing it for real, with the score per part
def tries(ranked, ok):
    for i, x in enumerate(ranked):
        if ok(x):
            return i + 1
    return None


def play(models, ref, it, space, pri, mon=None):
    """the model writes the whole set from its own picks; returns the reward of every part (None = not in that set)"""
    mon = mon or mon_vec(it)
    fam = it["family"]
    out = {}
    chosen, left = [], [list(s) for s in it["slots"]]
    for k in range(4):
        names, X = move_rows(ref, it, chosen, pri, fam, mon)
        order = [names[i] for i in np.argsort(-score(models["move"], X))]
        if k < len(it["slots"]):
            pos = {m for s in left for m in s}
            t = tries(order, lambda m: m in pos)
            out["move%d" % (k + 1)] = 1.0 / t if t else 0.0
        legal = [m for m in order if move_ok(ref, it["oi"]["learn"], chosen, m)] or order
        if k < len(it["slots"]):          # with the rules, the tries are counted on the moves it may still pick
            t = tries(legal, lambda m: m in {x for s in left for x in s})
            out["move%d" % (k + 1)] = 1.0 / t if t else 0.0
        pick = "Sleep Talk" if "Rest" in chosen and "Sleep Talk" in order and "Sleep Talk" not in chosen else legal[0]
        chosen.append(pick)
        hit = next((s for s in left if pick in s), None)
        if hit:
            left.remove(hit)
    names, X = ability_rows(ref, it, chosen, pri, fam, mon)
    order = [names[i] for i in np.argsort(-score(models["ability"], X))] if len(names) > 1 else names
    abil = order[0] if order else None
    if it["ability"] and len(names) > 1:
        t = tries(order, lambda a: a in it["ability"])
        out["ability"] = 1.0 / t if t else 0.0
    names, X = item_rows(ref, it, chosen, abil, space, pri, fam, mon)
    order = [names[i] for i in np.argsort(-score(models["item"], X))]
    order = [x for x in order if item_ok(ref, it, chosen, abil, x)] or order
    item = order[0]
    if any(x in space.items for x in it["item"]):
        t = tries(order, lambda x: x in it["item"])
        out["item"] = 1.0 / t if t else 0.0
    names, X = nature_rows(ref, it, chosen, item, space, pri, fam, mon)
    order = [names[i] for i in np.argsort(-score(models["nature"], X))]
    order = [n for n in order if nature_ok(ref, chosen, n)] or order
    if it["nature"]:
        t = tries(order, lambda n: n in it["nature"])
        out["nature"] = 1.0 / t if t else 0.0
    names, X = ev_rows(ref, it, chosen, order[0], space, mon)
    best = first_ok([space.spreads[i] for i in np.argsort(-score(models["evs"], X))], lambda e: ev_ok(ref, chosen, e))
    if it["evs"]:
        out["evs"] = 1.0 - min(np.abs(best - e).sum() for e in it["evs"]) / 1016.0
    return out, {"moves": chosen, "ability": abil, "item": item, "nature": order[0], "evs": best}


def baseline_play(ref, dex, it, kind):
    """today's builder (set_predictor.predict_one, the way sim_official.py --machine calls it): its ranked lists and first set"""
    oi, e = it["oi"], it["dex"]
    ab = e.get("abilities") or {}
    d = {"base_stats": dict(oi["stats"]), "types": oi["types"], "abilities": {"primary": ab.get("0"), "secondary": ab.get("1"), "hidden": ab.get("H")}}
    model = json.loads(sp.MODEL.read_text(encoding="utf-8"))
    r = sp.predict_one("x", d, kind, model["kinds"][kind], model, ref["moves"], {m: 0 for m in oi["learn"]}, model["items"], bool(e.get("evos")))
    out = {}
    first = r["sets"][0] if r["sets"] else None
    moves_rank = [m for m, _ in r["moves"]]
    # its picks: the first set's moves first, then the rest of its list
    order = (first["moves"] if first else []) + [m for m in moves_rank if not first or m not in first["moves"]]
    order += [m for m in oi["learn"] if m not in order]
    left = [list(s) for s in it["slots"]]
    used = []
    for k in range(min(4, len(it["slots"]))):
        pos = {m for s in left for m in s}
        rest = [m for m in order if m not in used]
        t = tries(rest, lambda m: m in pos)
        out["move%d" % (k + 1)] = 1.0 / t if t else 0.0
        pick = rest[0]
        used.append(pick)
        hit = next((s for s in left if pick in s), None)
        if hit:
            left.remove(hit)
    abil = [a for a, _ in r["abilities"]]
    if it["ability"] and len(set(a for a in oi["abilities"] if a)) > 1:
        t = tries(abil + [a for a in oi["abilities"] if a not in abil], lambda a: a in it["ability"])
        out["ability"] = 1.0 / t if t else 0.0
    items = ([first["item"]] if first and first["item"] else []) + [x for x, _ in r["items"]]
    items = list(dict.fromkeys(items))
    if it["item"]:
        t = tries(items, lambda x: x in it["item"])
        out["item"] = 1.0 / t if t else 0.0
    nats = list(dict.fromkeys([s["nature"] for s in r["sets"]] + NATURES))
    if it["nature"]:
        t = tries(nats, lambda n: n in it["nature"])
        out["nature"] = 1.0 / t if t else 0.0
    if it["evs"] and first:
        key = {"hp": "hp", "attack": "atk", "defense": "def", "sp_attack": "spa", "sp_defense": "spd", "speed": "spe"}
        ev = np.array([first["evs"].get(k, 0) for k in key], float)
        out["evs"] = 1.0 - min(np.abs(ev - e).sum() for e in it["evs"]) / 1016.0
    return out


def mean_score(parts):
    return 100 * float(np.mean(list(parts.values()))) if parts else None


def cmd_test(args):
    global _GEN
    _GEN = False            # today's builder must not use a generator trained on everything (the test Pokemon too):
    import set_gen          # set_predictor imports this file as its own module, so switch that copy off as well
    set_gen._GEN = False
    ref, dex, items = collect()
    print("%d sets of %d Pokemon (%d families) from %d formats" % (len(items), len({i["species"] for i in items}),
                                                                   len({i["family"] for i in items}), len(formats())), file=sys.stderr)
    fams = sorted({i["family"] for i in items})
    rng = np.random.default_rng(0)
    fold_of = dict(zip(fams, rng.integers(0, 5, len(fams))))
    _, _, _, usage = sp.load_usage()
    champions = {nid(n) for k in usage for n in usage[k]}
    res = []
    for k in range(5):
        tr = [i for i in items if fold_of[i["family"]] != k]
        te = [i for i in items if fold_of[i["family"]] == k]
        space = Space(tr, ref)
        pri = Priors(tr)
        rows = rows_for(ref, tr, space, pri, np.random.default_rng(k))
        models = fit(rows)
        # test: one set per (species, format) is enough; Gen 9 and Champions formats for the comparison
        for it in te:
            if not (it["info"]["gen"] == 9):
                continue
            mine, _ = play(models, ref, it, space, pri)
            kind = "doubles" if it["info"]["doubles"] else "singles"
            base = baseline_play(ref, dex, it, kind) if nid(it["species"]) not in champions else None
            res.append({"species": it["species"], "fmt": it["fmt"], "mine": mine, "base": base})
        _MOVE_CACHE.clear()
        print("fold %d: %d test sets" % (k + 1, sum(1 for r in res)), file=sys.stderr)
    report(res)
    (ROOT / ".cache" / "set_gen_test.json").write_text(json.dumps(res, default=float))


def report(res):
    parts = ["move1", "move2", "move3", "move4", "ability", "item", "nature", "evs"]
    print("Score per part on unseen Pokemon (1 = right first try, 0.5 = second ...; EVs: 1 - share of EVs in the wrong stats)")
    for who in ("mine", "base"):
        rows = [r for r in res if r["base"] is not None]
        line = []
        for p in parts:
            v = [r[who][p] for r in rows if p in r[who] and p in r["base"] and p in r["mine"]]
            line.append("%s %.2f" % (p, np.mean(v) if v else float("nan")))
        print("  %-4s (%d sets not in Champions): %s" % (who, len(rows), ", ".join(line)))
    allm = [r for r in res]
    print("  mine on all %d Gen 9 test sets: %s" % (len(allm), ", ".join("%s %.2f" % (p, np.mean([r["mine"][p] for r in allm if p in r["mine"]])) for p in parts)))
    # whole-set score on the same parts for both, paired bootstrap
    d = []
    for r in res:
        if r["base"] is None:
            continue
        common = [p for p in parts if p in r["mine"] and p in r["base"]]
        if common:
            d.append((100 * np.mean([r["mine"][p] for p in common]), 100 * np.mean([r["base"][p] for p in common])))
    d = np.array(d)
    rng = np.random.default_rng(1)
    diffs = d[:, 0] - d[:, 1]
    boot = [rng.choice(diffs, len(diffs)).mean() for _ in range(2000)]
    lo, hi = np.percentile(boot, [2.5, 97.5])
    print("Whole-set score (0-100) on %d sets: new %.1f, today's builder %.1f, difference %+.1f (95 %% %+.1f to %+.1f)" % (
        len(d), d[:, 0].mean(), d[:, 1].mean(), diffs.mean(), lo, hi))
    passed = diffs.mean() >= 2 and lo > 0
    print("Rule (>= +2 points and the interval above 0): %s" % ("PASSED - use the new generator" if passed else "not passed - keep today's builder"))


class FixedPriors:
    """Priors without the per-family counts (picklable): for Pokemon the model never saw"""

    def __init__(self, pri):
        self.tot = {k: dict(v) for k, v in pri.tot.items()}
        self.base = {k: dict(v) for k, v in pri.base.items()}

    def get(self, kind, key, family=None):
        n = self.tot.get(kind, {}).get(key, 0)
        d = self.base.get(kind, {}).get(key if kind == "move" else "*", 0)
        return n / d if d else 0.0


def cmd_train(args):
    """1 Dec 2026: passed the rule in the docstring (whole-set score 65.5 vs 59.5, +6.0, 95 % +5.2 to +6.7, 1723 sets)"""
    ref, dex, items = collect()
    space = Space(items, ref)
    pri = Priors(items)
    rows = rows_for(ref, items, space, pri, np.random.default_rng(0))
    models = fit(rows)
    fp = FixedPriors(pri)
    with open(MODEL, "wb") as f:           # plain data only (classes pickled from __main__ would not load elsewhere)
        pickle.dump({"models": models, "items": space.items, "spreads": [list(map(float, x)) for x in space.spreads],
                     "prior_tot": fp.tot, "prior_base": fp.base, "sets": len(items)}, f)
    print("-> %s (%d sets, %d KB)" % (MODEL, len(items), MODEL.stat().st_size // 1024))


_GEN = None


def load():
    global _GEN
    if _GEN is None:
        try:
            _GEN = pickle.loads(MODEL.read_bytes()) if MODEL.exists() else False
        except Exception as e:
            print("set_gen: model not loaded:", e, file=sys.stderr)
            _GEN = False
        if _GEN:
            space = Space.__new__(Space)
            space.items, space.spreads = _GEN["items"], [np.array(x, float) for x in _GEN["spreads"]]
            space.item_info = sp2.ratings()["items"]
            pri = FixedPriors.__new__(FixedPriors)
            pri.tot, pri.base = _GEN["prior_tot"], _GEN["prior_base"]
            _GEN.update(space=space, priors=pri)
    return _GEN or None


def _key(x):
    return re.sub(r"[^a-z0-9]", "", str(x).lower())


def generate(d, kind, learn, nfe, game_items, n_sets=3):
    """our Pokemon (or any species dict like data/species/*.yaml): up to n_sets whole sets, written part by part.
    learn = its learnable moves (ours may include the group's own moves; they get the prior of similar official moves).
    Items are limited to game_items; abilities that Showdown does not know (ours) count as the Pokemon's signature."""
    G = load()
    if not G:
        return None
    models, space, pri = G["models"], G["space"], G["priors"]
    ref = md.load()
    moves = dict(ref["moves"])
    custom = []
    for m in learn:
        if m not in moves:
            info = sp.custom_move(m)
            if info and info.get("type"):
                moves[m] = dict(info, flags=[])
                custom.append(m)
    R = {"moves": moves}
    ab = d.get("abilities") or {}
    abilities = [ab.get(k) for k in ("primary", "secondary", "hidden") if isinstance(ab, dict) and ab.get(k)]
    egg = {_key(g): g for g in EGG}
    color = (d.get("color") or d.get("body_color") or "").title()
    it = {"species": "ours:" + str(d.get("name")), "family": None,
          "info": {"gen": 9, "doubles": kind == "doubles", "tier": 5, "lc": False, "champions": False},
          "oi": {"stats": dict(d.get("base_stats") or {}), "types": list(d.get("types") or []), "abilities": abilities,
                 "learn": {m for m in learn if m in moves and m not in sp.NEVER}, "nfe": nfe},
          "dex": {"weightkg": d.get("weight_kg") or d.get("weightkg"), "heightm": d.get("height_m") or d.get("heightm"), "color": color,
                  "eggGroups": [egg.get(_key(g), g) for g in d.get("egg_groups") or []], "evos": ["x"] if nfe else []}}
    if len(it["oi"]["learn"]) < 4:
        return None

    class P:                     # the group's own moves: the prior of official moves of the same type and side
        @staticmethod
        def get(k, key, family=None):
            if k == "move" and key in custom:
                i = moves[key]
                like = [pri.get("move", m) for m, j in ref["moves"].items() if j.get("type") == i.get("type") and j.get("category") == i.get("category")
                        and abs((j.get("power") or 0) - (i.get("power") or 0)) <= 20]
                return float(np.mean(like)) if like else 0.0
            return pri.get(k, key, family)
    mon = mon_vec(it)
    _MOVE_CACHE.clear()
    names, X = move_rows(R, it, [], P, None, mon)
    first = [names[i] for i in np.argsort(-score(models["move"], X))]
    sets, seen = [], set()
    learn_set = it["oi"]["learn"]
    for start in [m for m in first if move_ok(R, learn_set, [], m)][:n_sets * 3]:
        chosen = [start]
        for _ in range(3):
            names, X = move_rows(R, it, chosen, P, None, mon)
            if not names:
                break
            chosen.append(pick_move(R, learn_set, chosen, names, score(models["move"], X)))
        key = frozenset(chosen)
        if key in seen:
            continue
        seen.add(key)
        names, X = ability_rows(R, it, chosen, P, None, mon)
        own = [a for a in names if a not in sp2.ratings()["abilities"]]
        ability = own[0] if own else (names[int(np.argmax(score(models["ability"], X)))] if len(names) > 1 else (names[0] if names else ""))
        names, X = item_rows(R, it, chosen, ability, space, P, None, mon)
        sc = score(models["item"], X)
        ok = [i for i, n in enumerate(names) if n in game_items and item_ok(R, it, chosen, ability, n)]
        item = names[max(ok, key=lambda i: sc[i])] if ok else ""
        names, X = nature_rows(R, it, chosen, item, space, P, None, mon)
        nature = first_ok([names[i] for i in np.argsort(-score(models["nature"], X))], lambda n: nature_ok(R, chosen, n))
        names, X = ev_rows(R, it, chosen, nature, space, mon)
        evs = first_ok([space.spreads[i] for i in np.argsort(-score(models["evs"], X))], lambda e: ev_ok(R, chosen, e))
        sets.append({"moves": chosen, "ability": ability, "item": item, "nature": nature,
                     "evs": {k: int(v) for k, v in zip(["hp", "attack", "defense", "sp_attack", "sp_defense", "speed"], evs) if v}})
        if len(sets) == n_sets:
            break
    _MOVE_CACHE.clear()
    return sets


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("test")
    sub.add_parser("train")
    args = ap.parse_args()
    {"test": cmd_test, "train": cmd_train}[args.cmd](args)


if __name__ == "__main__":
    main()
