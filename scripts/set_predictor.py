#!/usr/bin/env python3
"""Moveset predictor: guesses the sets people would build (moves, item, ability, nature, EVs) for every Pokemon in our
dex, learned from how players build the official Pokemon in Pokemon Champions on Pokemon Showdown.

    python scripts/set_predictor.py items            # Origin HeartGold's obtainable items -> data/engine/game_items.json
    python scripts/set_predictor.py train            # newest Champions stats -> data/engine/set_model.json (+ a test)
    python scripts/set_predictor.py predict          # -> data/engine/sets.json (the website's team builder reads it)
    python scripts/set_predictor.py show leafaxer    # one Pokemon's prediction

Arvind, 30 Nov 2026: "kunne vi laget en moveset predicter. den ser på alle movesets forslag for pokemon i singles og
doubles i champions på smogon også gjetter den hva set de har basert på de variablene vi ser på ... da har vi noe vi kan
bruke gjennom hele spillet".

Where the numbers come from (fetched when training, nothing of the raw data is stored in the repo):
- Smogon's usage statistics (https://www.smogon.com/stats/<month>/chaos/): every month Smogon goes through all rated
  battles on Pokemon Showdown and counts, for every Pokemon on every team, which moves, item, ability and nature/EV
  spread it had. Each team is weighted by how likely its player really is above the rating cutoff (we use the 1500
  files: average players and up count most). "Uses Earthquake 80 %" means 80 % of that Pokemon's (weighted) sets had
  Earthquake; four moves per set, so a Pokemon's move percentages add up to 400 %. So it is not one hand-made list per
  Pokemon: it is counted from real teams. Showdown's own teambuilder does NOT sort by usage: it has a hand-made
  "Popular items" list and a rule that moves a few useless moves to the bottom, plus Smogon's written sample sets.
- Singles = the Champions OU/UU/BSS ladders, doubles = the Champions VGC ladders (also best-of-3).

How it guesses (the model is small and written out in set_model.json):
1. Moves: for every official Pokemon and every move it can learn in Origin HeartGold, how much the move is used (0..1)
   is fitted from what the move does (power, accuracy, same type, physical/special against the Pokemon's Attack and
   Sp. Atk, priority, coverage, setup, recovery, hazards, pivoting, Protect, spread moves ...) and what the Pokemon is
   (speed, bulk, how strong) - plus one number per move for "how popular this move is anyway" (Protect in doubles,
   Knock Off, U-turn ...). A logistic regression; tested on Pokemon it was not trained on.
2. Item: a softmax over the items that exist in our game, from the Pokemon's stats and its likely moves.
3. Nature and EVs: one of eight roles (fast physical attacker, bulky special attacker, physical wall ...) from its stats.
4. Ability: how often players pick that ability when they can; a new ability of ours counts as its signature.
Sets are then built role by role: the best four moves for the role (no two attacks of the same type, not too many status
moves), the item, ability, nature and EVs, and one plain sentence that says what the set does.
"""
import argparse
import json
import math
import re
import sys
import urllib.request
from collections import Counter, defaultdict

import numpy as np
import yaml

import dexlib
import moveset_data as md
from dexlib import ROOT

CACHE = ROOT / ".cache" / "sets"
MODEL = ROOT / "data" / "engine" / "set_model.json"
OUT = ROOT / "site" / "sets.json"           # the website loads it when the team builder opens
ITEMS = ROOT / "data" / "engine" / "game_items.json"
STATS_URL = "https://www.smogon.com/stats/"
FORMATS = {"singles": re.compile(r"^gen9champions(ou|uu|ru|nu|ubers|bss\w*)$"),
           "doubles": re.compile(r"^gen9champions(vgc\w*|doubles\w*)$")}
STAT_KEYS = ["hp", "attack", "defense", "sp_attack", "sp_defense", "speed"]
SPREAD_KEYS = ["hp", "atk", "def", "spa", "spd", "spe"]          # the order of Smogon's "Nature:hp/atk/def/spa/spd/spe"
TO_STAT = dict(zip(SPREAD_KEYS, STAT_KEYS))
NATURE_UP = {"Lonely": "atk", "Brave": "atk", "Adamant": "atk", "Naughty": "atk", "Bold": "def", "Relaxed": "def", "Impish": "def",
             "Lax": "def", "Timid": "spe", "Hasty": "spe", "Jolly": "spe", "Naive": "spe", "Modest": "spa", "Mild": "spa", "Quiet": "spa",
             "Rash": "spa", "Calm": "spd", "Gentle": "spd", "Sassy": "spd", "Careful": "spd"}
NATURE_OF = {(u, d): n for n, (u, d) in {
    "Lonely": ("atk", "def"), "Brave": ("atk", "spe"), "Adamant": ("atk", "spa"), "Naughty": ("atk", "spd"), "Bold": ("def", "atk"),
    "Relaxed": ("def", "spe"), "Impish": ("def", "spa"), "Lax": ("def", "spd"), "Timid": ("spe", "atk"), "Hasty": ("spe", "def"),
    "Jolly": ("spe", "spa"), "Naive": ("spe", "spd"), "Modest": ("spa", "atk"), "Mild": ("spa", "def"), "Quiet": ("spa", "spe"),
    "Rash": ("spa", "spd"), "Calm": ("spd", "atk"), "Gentle": ("spd", "def"), "Sassy": ("spd", "spe"), "Careful": ("spd", "spa")}.items()}
# the roles a set can have: which two stats get the EVs; the nature raises the first named in `up`
ROLES = {
    "fast_physical": {"evs": ("atk", "spe"), "label": "Fast physical attacker", "say": "hits hard with physical moves and moves first"},
    "fast_special": {"evs": ("spa", "spe"), "label": "Fast special attacker", "say": "hits hard with special moves and moves first"},
    "bulky_physical": {"evs": ("hp", "atk"), "label": "Bulky physical attacker", "say": "takes a hit and hits back with physical moves"},
    "bulky_special": {"evs": ("hp", "spa"), "label": "Bulky special attacker", "say": "takes a hit and hits back with special moves"},
    "physical_wall": {"evs": ("hp", "def"), "label": "Physical wall", "say": "stands up to physical attackers and wears the foe down"},
    "special_wall": {"evs": ("hp", "spd"), "label": "Special wall", "say": "stands up to special attackers and wears the foe down"},
    "fast_support": {"evs": ("hp", "spe"), "label": "Fast support", "say": "moves first to set things up for the team"},
    # Trick Room (30 Nov 2026, Arvind on Gravriel: "er han ikke en trick room sweeper da?"): slow and strong, no Speed at all,
    # a nature that lowers Speed and Speed IV 0, so it moves first while Trick Room is up
    "trick_room_physical": {"evs": ("hp", "atk"), "label": "Trick Room physical attacker",
                            "say": "is slow on purpose: under Trick Room it moves first and hits hard with physical moves"},
    "trick_room_special": {"evs": ("hp", "spa"), "label": "Trick Room special attacker",
                           "say": "is slow on purpose: under Trick Room it moves first and hits hard with special moves"},
}
TRICK_ROOM = ("trick_room_physical", "trick_room_special")
HAZARDS = {"stealthrock", "spikes", "toxicspikes", "stickyweb"}
SCREENS = {"reflect", "lightscreen", "auroraveil"}
TYPES = md.TYPES
# items that never belong in a battle set (catching, evolving, fossils, EV training)
NOT_BATTLE = re.compile(r"((?<!Light )(?<!Iron )Ball|Fossil|(?<!Hard) Stone|Old Amber|Rare Bone|Electirizer|Magmarizer|Protector|Dragon Scale|Up-Grade|Dubious Disc|"
                        r"Reaper Cloth|Prism Scale|Power (Anklet|Band|Belt|Bracer|Lens|Weight)|Macho Brace|Mail)$")


def nid(s):
    return re.sub(r"[^a-z0-9]", "", str(s).lower().replace("’", "'"))


def fetch(url, name):
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / name
    if not path.exists():
        req = urllib.request.Request(url, headers={"User-Agent": "sigma-dex set predictor"})
        with urllib.request.urlopen(req, timeout=120) as r:
            path.write_bytes(r.read())
    return path.read_text(encoding="utf-8")


# ---------------------------------------------------------------- the game's items
def cmd_items(_):
    """Items you can get in Origin HeartGold (its player docs: item balls, hidden items, gifts, shops, prizes), named as
    Showdown names them. Berries from berry trees are not in those docs, so the few that only grow on trees are missing."""
    showdown = json.loads((ROOT / "data" / "engine" / "showdown.json").read_text(encoding="utf-8"))["items"]
    docs = md.DOCS / "items.md"
    text = docs.read_text(encoding="utf-8")
    rest = text[len(text.split("\n## Field items")[0]):]
    seen = {nid(w) for w in re.findall(r"[A-Z][A-Za-z.'’\- ]{1,20}", rest)}
    for other in ("encounters.md", "trades_tutors.md"):
        p = md.DOCS / other
        if p.exists():
            seen |= {nid(w) for w in re.findall(r"[A-Z][A-Za-z.'’\- ]{1,20}", p.read_text(encoding="utf-8"))}
    # Origin cuts item names to 12 letters (SafetyGoggls, UtilUmbrella, BlundrPolicy): a table cell of at most 12 letters that
    # is no full name stands for the one longer Showdown name whose letters it keeps in order (2026-12-15: these were lost)
    def short_of(cell):
        c = nid(cell)
        hits = [n for n in showdown if len(n) > 12 and nid(n)[:1] == c[:1] and nid(n) != c and len(c) >= 0.6 * len(nid(n)) and _in_order(c, nid(n))]
        return hits[0] if len(hits) == 1 else None
    for cell in re.findall(r"\| ([^|]{3,12}?) (?=\|)", rest):
        if nid(cell) not in {nid(n) for n in showdown} and (full := short_of(cell)):
            seen.add(nid(full))
    items = sorted(n for n in showdown if nid(n) in seen and n not in ("Berry", "Mail", "Stick"))
    out = {"source": "Origin HeartGold player docs (items.md, encounters.md, trades_tutors.md)",
           "battle": [n for n in items if not NOT_BATTLE.search(n)], "other": [n for n in items if NOT_BATTLE.search(n)]}
    ITEMS.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    print("%d items in the game, %d for battle -> %s" % (len(items), len(out["battle"]), ITEMS.relative_to(ROOT)))


def _in_order(short, full):
    it = iter(full)
    return all(ch in it for ch in short)


def game_items():
    return json.loads(ITEMS.read_text(encoding="utf-8"))["battle"]


# ---------------------------------------------------------------- features
def mon_feats(stats, types):
    g = lambda k: float(stats.get(k) or 0)
    atk, spa = g("attack"), g("sp_attack")
    bulk = (g("hp") + g("defense") + g("sp_defense")) / 300.0
    return {"atk": atk, "spa": spa, "spe": g("speed"), "hp": g("hp"), "def": g("defense"), "spd": g("sp_defense"),
            "bulk": bulk, "off": max(atk, spa) / 150.0, "phys": atk / max(1.0, atk + spa), "bst": sum(g(k) for k in STAT_KEYS) / 600.0,
            "types": list(types)}


def stab_cover(types):
    """the types its own STAB already hits super-effectively"""
    return {t for t in TYPES if any(md.effectiveness(a, [t]) > 1 for a in types)}


MOVE_FEATS = ["bias", "attack", "stab", "power", "fit", "fit_x_off", "off_x_attack", "spe_x_attack", "priority", "prio_x_slow", "recoil",
              "recharge", "charge", "self_ko", "low_acc", "drop_self", "coverage", "status", "setup", "setup_x_off", "setup_x_bulk",
              "heal", "heal_x_bulk", "hazard", "hazard_x_bulk", "pivot", "protect", "inflict", "inflict_x_bulk", "screen", "weather",
              "terrain", "trickroom", "trickroom_x_slow", "tailwind", "redirect", "fakeout", "spread", "phaze", "taunt", "drain",
              "multihit", "secondary", "bulk_x_status", "spe_x_status", "weak_power"]


def move_vec(mv, name, mon, cover):
    f = dict.fromkeys(MOVE_FEATS, 0.0)
    f["bias"] = 1.0
    cat = mv.get("category")
    is_att = cat in ("Physical", "Special")
    slow = max(0.0, (90 - mon["spe"]) / 90.0)
    if is_att:
        power = float(mv.get("power") or 60)
        mh = mv.get("multihit")
        if isinstance(mh, list):
            power *= 3.1 if mh[1] >= 5 else mh[0]
            f["multihit"] = 1.0
        elif isinstance(mh, int):
            power *= mh
            f["multihit"] = 1.0
        acc = mv.get("accuracy") or 100
        acc = 100 if acc > 100 else acc
        if mv.get("recharge"):
            power *= 0.5
        stab = mv.get("type") in mon["types"]
        eff = power * acc / 100.0 * (1.5 if stab else 1.0) / 100.0
        fit = mon["phys"] if cat == "Physical" else 1 - mon["phys"]
        f.update(attack=1.0, stab=float(stab), power=eff, fit=fit - 0.5, fit_x_off=(fit - 0.5) * mon["off"], off_x_attack=mon["off"],
                 spe_x_attack=mon["spe"] / 100.0, weak_power=float(power < 60))
        pr = mv.get("priority") or 0
        f["priority"] = float(pr > 0)
        f["prio_x_slow"] = float(pr > 0) * slow
        f["recoil"] = float(bool(mv.get("recoil")))
        f["recharge"] = float(bool(mv.get("recharge")))
        f["charge"] = float(bool(mv.get("charge")))
        f["self_ko"] = float(bool(mv.get("self_ko")))
        f["low_acc"] = float(acc < 85)
        sb = mv.get("self_boosts") or {}
        f["drop_self"] = float(any(v < 0 for v in sb.values()))
        f["drain"] = float(bool(mv.get("drain")))
        f["secondary"] = float(bool(mv.get("secondary")))
        if not stab:
            f["coverage"] = len({t for t in TYPES if md.effectiveness(mv.get("type"), [t]) > 1} - cover) / 6.0
        f["pivot"] = float(bool(mv.get("switch")))
        f["fakeout"] = float(name == "Fake Out")
    else:
        f["status"] = 1.0
        f["bulk_x_status"] = mon["bulk"]
        f["spe_x_status"] = mon["spe"] / 100.0
        boosts = mv.get("boosts") or {}
        if mv.get("target") in ("self", "adjacentAllyOrSelf") and sum(v for v in boosts.values() if v > 0) > 0:
            f["setup"] = 1.0
            f["setup_x_off"] = mon["off"]
            f["setup_x_bulk"] = mon["bulk"]
        if mv.get("heal") or name in ("Rest", "Wish", "Strength Sap", "Pain Split"):
            f["heal"] = 1.0
            f["heal_x_bulk"] = mon["bulk"]
        side = mv.get("side")
        f["hazard"] = float(side in HAZARDS)
        f["hazard_x_bulk"] = f["hazard"] * mon["bulk"]
        f["screen"] = float(side in SCREENS)
        f["tailwind"] = float(side == "tailwind")
        vol = mv.get("volatile")
        f["protect"] = float(vol in ("protect", "banefulbunker", "spikyshield", "kingsshield", "obstruct", "silktrap", "burningbulwark"))
        f["redirect"] = float(vol in ("followme", "ragepowder"))
        f["taunt"] = float(vol in ("taunt", "encore"))
        f["inflict"] = float(mv.get("status") in ("par", "brn", "slp", "tox", "psn"))
        f["inflict_x_bulk"] = f["inflict"] * mon["bulk"]
        f["weather"] = float(bool(mv.get("weather")))
        f["terrain"] = float(bool(mv.get("terrain")))
        f["trickroom"] = float(mv.get("pseudo") == "trickroom")
        f["trickroom_x_slow"] = f["trickroom"] * slow
        f["phaze"] = float(name in ("Roar", "Whirlwind"))
        f["pivot"] = float(bool(mv.get("switch")) or name == "Parting Shot")
    if mv.get("target") in ("allAdjacentFoes", "allAdjacent"):
        f["spread"] = 1.0
    return [f[k] for k in MOVE_FEATS]


ITEM_FEATS = ["bias", "off", "bulk", "spe", "phys", "nfe", "n_status", "has_heal", "has_pivot", "has_setup", "has_prio", "contact", "fast_x_off"]


def item_vec(mon, nfe, moves, mvdata):
    infos = [mvdata.get(m) or {} for m in moves]
    n_status = sum(1 for i in infos if i.get("category") == "Status")
    f = {"bias": 1.0, "off": mon["off"], "bulk": mon["bulk"], "spe": mon["spe"] / 100.0, "phys": mon["phys"], "nfe": float(nfe),
         "n_status": n_status / 4.0, "has_heal": float(any(i.get("heal") for i in infos)), "has_pivot": float(any(i.get("switch") for i in infos)),
         "has_setup": float(any(i.get("category") == "Status" and i.get("target") == "self" and sum(v for v in (i.get("boosts") or {}).values() if v > 0) > 0 for i in infos)),
         "has_prio": float(any((i.get("priority") or 0) > 0 and i.get("category") != "Status" for i in infos)),
         "contact": float(sum(1 for i in infos if i.get("category") == "Physical") >= 2), "fast_x_off": mon["off"] * mon["spe"] / 100.0}
    return [f[k] for k in ITEM_FEATS]


ROLE_FEATS = ["bias", "atk", "spa", "spe", "hp", "def", "spd", "phys", "bulk"]


def role_vec(mon):
    f = {"bias": 1.0, "atk": mon["atk"] / 100, "spa": mon["spa"] / 100, "spe": mon["spe"] / 100, "hp": mon["hp"] / 100, "def": mon["def"] / 100,
         "spd": mon["spd"] / 100, "phys": mon["phys"], "bulk": mon["bulk"]}
    return [f[k] for k in ROLE_FEATS]


def spread_role(spread):
    """Smogon's 'Nature:hp/atk/def/spa/spd/spe' (Champions stat points, 0-32) -> one of ROLES (or None)"""
    nature, pts = spread.split(":")
    pts = dict(zip(SPREAD_KEYS, (int(x) for x in pts.split("/"))))
    if pts["spe"] == 0 and nature in ("Brave", "Relaxed", "Quiet", "Sassy"):     # minus Speed, no Speed points: Trick Room
        return "trick_room_special" if nature == "Quiet" or pts["spa"] > pts["atk"] else "trick_room_physical"
    top = sorted(SPREAD_KEYS, key=lambda k: (-pts[k], SPREAD_KEYS.index(k)))[:2]
    pair = set(top)
    for name, r in ROLES.items():
        if set(r["evs"]) == pair:
            return name
    if pair == {"def", "spd"}:
        return "physical_wall" if NATURE_UP.get(nature) == "def" else "special_wall"
    if pair == {"atk", "spa"}:
        return "fast_physical" if pts["spe"] else "bulky_physical"
    if "spe" in pair:
        return "fast_physical" if "atk" in pair or "def" in pair else "fast_special"
    return "physical_wall" if "def" in pair else "special_wall" if "spd" in pair else None


# ---------------------------------------------------------------- official learnsets
def official_learnable(ref, name):
    sp = ref["species"].get(name)
    out = set()
    seen = set()
    while sp and sp["name"] not in seen:
        seen.add(sp["name"])
        for lv, mv in sp.get("level_up") or []:
            out.add(mv)
        for k in ("tm_hm", "tutor", "egg"):
            out.update(sp.get(k) or [])
        ef = sp.get("evolves_from")
        ef = ef.get("name") if isinstance(ef, dict) else ef
        sp = ref["species"].get(ef) if ef else None
    return {m for m in out if m in ref["moves"]}


def official_info(ref, dex, name, _memo={}):
    """stats, types, abilities, learnable moves and 'can still evolve' of an official Pokemon as the stats name it. Forms
    (Megas, Hisui/Alola/Galar forms, Rotom's) take their stats, types and abilities from Showdown's Pokedex and their moves
    from the base Pokemon's Origin HeartGold learnset."""
    if name in _memo:
        return _memo[name]
    e = dex.get(nid(name)) or {}
    base = name if name in ref["species"] else e.get("baseSpecies")
    if base not in ref["species"]:
        base = next((k for k in ref["species"] if nid(k) == nid(base or name)), None)
    info = None
    if base and (e or name in ref["species"]):
        sp = ref["species"][base]
        stats = {TO_STAT[k]: v for k, v in e["baseStats"].items()} if e else sp["stats"]
        abil = list((e.get("abilities") or {}).values()) if e else (sp.get("abilities") or []) + [sp.get("hidden")]
        info = {"stats": stats, "types": e.get("types") or sp["types"], "abilities": [a for a in abil if a],
                "learn": official_learnable(ref, base), "nfe": bool(e.get("evos")) if e else bool(sp.get("evolves_into"))}
    _memo[name] = info
    return info


def pokedex():
    return json.loads(fetch("https://play.pokemonshowdown.com/data/pokedex.json", "pokedex.json"))


# ---------------------------------------------------------------- training data
def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "sigma-dex set predictor"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode()


def latest_month():
    months = sorted(set(re.findall(r'href="(\d{4}-\d{2})/"', get(STATS_URL))), reverse=True)
    for m in months[:4]:
        listing = get(STATS_URL + m + "/chaos/")
        names = sorted(set(re.findall(r'href="(gen9champions[a-z0-9]+)-1500\.json"', listing)))
        if names:
            return m, names
    raise SystemExit("no Champions stats found on Smogon")


def load_usage():
    month, names = latest_month()
    usage = {"singles": defaultdict(lambda: defaultdict(Counter)), "doubles": defaultdict(lambda: defaultdict(Counter))}
    battles = Counter()
    used_formats = defaultdict(list)
    for fmt in names:
        kind = next((k for k, rx in FORMATS.items() if rx.match(fmt)), None)
        if not kind:
            continue
        data = json.loads(fetch(STATS_URL + "%s/chaos/%s-1500.json" % (month, fmt), "%s_%s-1500.json" % (month, fmt)))
        battles[kind] += data["info"]["number of battles"]
        used_formats[kind].append(fmt)
        for sp, v in data["data"].items():
            u = usage[kind][sp]
            u["n"]["n"] += sum(v["Abilities"].values())
            for key in ("Moves", "Items", "Abilities", "Spreads"):
                for k, x in v[key].items():
                    u[key][k] += x
    return month, dict(battles), dict(used_formats), usage


def softmax_fit(X, Y, W, lam=1e-2, steps=3000, lr=0.3):
    """multinomial logistic regression: X (n, f), Y (n, k) target distributions, W sample weights"""
    n, f = X.shape
    k = Y.shape[1]
    B = np.zeros((f, k))
    m = np.zeros_like(B)
    v = np.zeros_like(B)
    for t in range(1, steps + 1):
        Z = X @ B
        Z -= Z.max(1, keepdims=True)
        P = np.exp(Z)
        P /= P.sum(1, keepdims=True)
        G = X.T @ ((P - Y) * W[:, None]) / W.sum() + lam * B
        m = 0.9 * m + 0.1 * G
        v = 0.999 * v + 0.001 * G * G
        B -= lr * (m / (1 - 0.9 ** t)) / (np.sqrt(v / (1 - 0.999 ** t)) + 1e-8) * 0.1
    return B


def logistic_fit(X, y, w, move_idx, n_moves, lam=1e-3, lam_bias=3e-3, steps=2500, lr=0.05):
    """P(move used) = sigmoid(X b + bias[move]); fractional targets y; returns (b, bias)"""
    n, f = X.shape
    b = np.zeros(f)
    mb = np.zeros(n_moves)
    state = [np.zeros(f), np.zeros(f), np.zeros(n_moves), np.zeros(n_moves)]
    for t in range(1, steps + 1):
        z = X @ b + mb[move_idx]
        p = 1 / (1 + np.exp(-z))
        r = (p - y) * w
        gb = X.T @ r / w.sum() + lam * b
        gm = np.bincount(move_idx, weights=r, minlength=n_moves) / w.sum() + lam_bias * mb
        for i, (g, par) in enumerate(((gb, b), (gm, mb))):
            m_, v_ = state[2 * i], state[2 * i + 1]
            m_ *= 0.9
            m_ += 0.1 * g
            v_ *= 0.999
            v_ += 0.001 * g * g
            par -= lr * (m_ / (1 - 0.9 ** t)) / (np.sqrt(v_ / (1 - 0.999 ** t)) + 1e-8)
    return b, mb


def build_rows(kind, usage, ref, dex, species_list, move_names):
    X, y, w, mi, groups = [], [], [], [], []
    mindex = {m: i for i, m in enumerate(move_names)}
    by_id = {nid(m): m for m in ref["moves"]}
    for g, name in enumerate(species_list):
        u = usage[kind][name]
        total = u["n"]["n"]
        sp = official_info(ref, dex, name)
        mon = mon_feats(sp["stats"], sp["types"])
        cover = stab_cover(mon["types"])
        used = {by_id[k]: x / total for k, x in u["Moves"].items() if k in by_id}
        for mv in sorted(sp["learn"]):
            X.append(move_vec(ref["moves"][mv], mv, mon, cover))
            y.append(min(1.0, used.get(mv, 0.0)))
            w.append(1.0)
            mi.append(mindex[mv])
            groups.append(g)
    return np.array(X), np.array(y), np.array(w), np.array(mi), np.array(groups)


def species_in(kind, usage, ref, dex, min_count=150):
    """the Pokemon with enough (weighted) sets to learn from"""
    return sorted(name for name, u in usage[kind].items() if u["n"]["n"] >= min_count and official_info(ref, dex, name))


def cmd_train(args):
    ref = md.load()
    dex = pokedex()
    month, battles, used_formats, usage = load_usage()
    print("Champions stats %s: %s" % (month, ", ".join("%s %d battles (%s)" % (k, battles[k], ", ".join(used_formats[k])) for k in battles)))
    move_names = sorted(ref["moves"])
    items = game_items()
    item_by_id = {nid(i): i for i in items}
    model = {"month": month, "battles": battles, "formats": used_formats, "move_feats": MOVE_FEATS, "item_feats": ITEM_FEATS,
             "role_feats": ROLE_FEATS, "moves": move_names, "items": items, "roles": list(ROLES), "kinds": {}}
    report = []
    for kind in ("singles", "doubles"):
        names = species_in(kind, usage, ref, dex)
        X, y, w, mi, groups = build_rows(kind, usage, ref, dex, names, move_names)
        mu, sd = X.mean(0), X.std(0) + 1e-6
        mu[0], sd[0] = 0, 1
        Xs = (X - mu) / sd
        # test: 5 folds by Pokemon, precision of the top 4 against the real top 4
        rng = np.random.default_rng(0)
        fold = rng.integers(0, 5, len(names))
        hits = Counter()
        for k in range(5):
            tr = fold[groups] != k
            b, mb = logistic_fit(Xs[tr], y[tr], w[tr], mi[tr], len(move_names))
            score = Xs @ b + mb[mi]
            for g in np.nonzero(fold == k)[0]:
                rows = np.nonzero(groups == g)[0]
                real = set(rows[np.argsort(-y[rows])[:4]])
                mine = rows[np.argsort(-score[rows])[:4]]
                hits["model"] += len(real & set(mine))
                hits["used"] += int((y[mine] >= 0.1).sum())
                pw = X[rows, MOVE_FEATS.index("power")] * (0.5 + X[rows, MOVE_FEATS.index("fit")])
                hits["strongest"] += len(real & set(rows[np.argsort(-pw)[:4]]))
                hits["n"] += 4
        b, mb = logistic_fit(Xs, y, w, mi, len(move_names))
        report.append("%s moves: %d Pokemon, %d (Pokemon, move) rows. Top-4 moves right on unseen Pokemon: model %.0f %%, "
                      "'strongest moves' rule %.0f %%; its picks that players really use (on 10 %%+ of sets): %.0f %%" % (
                          kind, len(names), len(y), 100 * hits["model"] / hits["n"], 100 * hits["strongest"] / hits["n"], 100 * hits["used"] / hits["n"]))
        # items: softmax over game items, features from stats + its real top moves
        by_id = {nid(m): m for m in ref["moves"]}
        IX, IY, IW, RX, RY = [], [], [], [], []
        for name in names:
            u = usage[kind][name]
            total = u["n"]["n"]
            sp = official_info(ref, dex, name)
            mon = mon_feats(sp["stats"], sp["types"])
            top = [by_id[k] for k, _ in u["Moves"].most_common(6) if k in by_id][:4]
            dist = np.zeros(len(items))
            for k, x in u["Items"].items():
                if k in item_by_id:
                    dist[items.index(item_by_id[k])] += x
            if dist.sum() > 0:
                IX.append(item_vec(mon, sp["nfe"], top, ref["moves"]))
                IY.append(dist / dist.sum())
                IW.append(1.0)
            rd = np.zeros(len(ROLES))
            for sp_text, x in u["Spreads"].items():
                r = spread_role(sp_text)
                if r:
                    rd[list(ROLES).index(r)] += x
            if rd.sum() > 0:
                RX.append(role_vec(mon))
                RY.append(rd / rd.sum())
        IX, IY, IW = np.array(IX), np.array(IY), np.array(IW)
        keep = IY.sum(0) > 0
        IB = np.zeros((len(ITEM_FEATS), len(items))) - 0.0
        IB[:, keep] = softmax_fit(IX, IY[:, keep], IW)
        IB[0, ~keep] = -8.0                            # items nobody used in Champions (or that Champions lacks)
        RX, RY = np.array(RX), np.array(RY)
        RB = softmax_fit(RX, RY, np.ones(len(RX)))
        acc_item = np.mean(np.argmax(IX @ IB, 1) == np.argmax(IY, 1))
        acc_role = np.mean(np.argmax(RX @ RB, 1) == np.argmax(RY, 1))
        report.append("%s items: %d Pokemon, top item right %.0f %% (most common item for all: %.0f %%); role right %.0f %% (on the "
                      "training Pokemon)" % (kind, len(IX), 100 * acc_item, 100 * np.mean(np.argmax(IY, 1) == np.argmax(IY.sum(0))), 100 * acc_role))
        # abilities: how often an ability is picked when a Pokemon can have it
        pick, offered = Counter(), Counter()
        for name in names:
            u = usage[kind][name]
            total = sum(u["Abilities"].values()) or 1
            sp = official_info(ref, dex, name)
            for a in set(sp["abilities"]):
                if a:
                    offered[nid(a)] += 1
                    pick[nid(a)] += u["Abilities"].get(nid(a), 0) / total
        model["kinds"][kind] = {
            "mu": [round(float(x), 5) for x in mu], "sd": [round(float(x), 5) for x in sd], "b": [round(float(x), 5) for x in b],
            "move_bias": {m: round(float(x), 4) for m, x in zip(move_names, mb) if abs(x) > 1e-3},
            "items": [[round(float(x), 4) for x in row] for row in IB], "roles": [[round(float(x), 4) for x in row] for row in RB],
            "ability_rate": {a: round(pick[a] / offered[a], 3) for a in offered if offered[a] >= 2},
            "species": names}
    model["test"] = report
    MODEL.write_text(json.dumps(model, separators=(",", ":")) + "\n", encoding="utf-8")
    print("\n".join(report))
    print("-> %s (%d KB)" % (MODEL.relative_to(ROOT), MODEL.stat().st_size // 1024))


# ---------------------------------------------------------------- predicting for our dex
def our_learnable(sid, species, prevo):
    out, seen = {}, set()
    while sid and sid not in seen and sid in species:
        seen.add(sid)
        ls = species[sid].get("learnset") or {}
        for e in ls.get("level_up") or []:
            if isinstance(e, dict) and e.get("move"):
                out.setdefault(e["move"], e.get("level"))
        for k in ("tm_hm", "tutor", "egg"):
            for m in ls.get(k) or []:
                out.setdefault(m, 0)
        sid = prevo.get(sid)
    return out


_CUSTOM = None


def custom_move(name):
    """a move the group invented (data/custom_moves.yaml): its type, category and power"""
    global _CUSTOM
    if _CUSTOM is None:
        p = ROOT / "data" / "custom_moves.yaml"
        rows = (yaml.safe_load(p.read_text(encoding="utf-8")) or {}).get("moves", []) if p.exists() else []
        _CUSTOM = {nid(m.get("name")): {"type": m.get("type"), "category": str(m.get("category") or "status").title(),
                                         "power": m.get("power"), "accuracy": m.get("accuracy") or 100, "target": "normal"}
                   for m in rows or [] if isinstance(m, dict) and m.get("name")}
    return _CUSTOM.get(nid(name))


def sigmoid(z):
    return 1 / (1 + math.exp(-max(-30, min(30, z))))


# never suggested: banned in Smogon's and the official rules (evasion, one-hit KO moves)
NEVER = {"Double Team", "Minimize", "Fissure", "Sheer Cold", "Horn Drill", "Guillotine",
         "Steel Beam", "Mind Blown", "Chloroblast",        # (these three cost half its HP: never in a suggested set)
         "Last Resort", "Belch", "Dream Eater", "Snore",  # (and these only work in special situations)
         "Synchronoise", "Fling", "Natural Gift", "Spit Up", "Swallow", "Stockpile"}   # (1 Dec: hits only its own types / needs a setup)
# 1 Dec 2026 (Arvind: "den tier listen kan ikke stemme"): the sets decided the battle test, and some were not sets anyone
# would play (Raymon: Will-O-Wisp / Stun Spore / Spore / Self-Destruct; Octopearl: Recover / Mirror Coat / Hypnosis /
# Thunder Wave). Rules since then: moves that faint the user never; counter moves do not count as attacks; at most one move
# that puts a status on the foe and one that heals; Rest only for walls with nothing better, and then with Sleep Talk;
# walls at most two status moves, so two real attacks.
COUNTER = {"Counter", "Mirror Coat", "Metal Burst", "Comeuppance", "Bide"}
HEAL_MOVES = {"Rest", "Wish", "Strength Sap", "Pain Split", "Roost", "Recover", "Slack Off", "Soft-Boiled", "Milk Drink", "Synthesis",
              "Moonlight", "Morning Sun", "Shore Up", "Heal Order", "Lunar Blessing", "Jungle Healing"}
ATTACKERS = ("fast_physical", "fast_special", "bulky_physical", "bulky_special")
WALLS = ("physical_wall", "special_wall", "fast_support")
WEATHER_ROCK = {"Damp Rock": "RainDance", "Heat Rock": "sunnyday", "Smooth Rock": "Sandstorm", "Icy Rock": "hail"}
ORB_ABILITIES = {"guts", "poisonheal", "quickfeet", "marvelscale", "toxicboost", "flareboost", "magicguard"}


def ev_spread(role, mon):
    a, b = ROLES[role]["evs"]
    evs = dict.fromkeys(SPREAD_KEYS, 0)
    evs[a] = evs[b] = 252
    rest = next(k for k in ("hp", "spd", "def", "spe") if k not in (a, b))
    evs[rest] = 4
    fast = mon["spe"] >= 85
    if role in TRICK_ROOM:
        return ("Brave" if role == "trick_room_physical" else "Quiet"), {TO_STAT[k]: v for k, v in evs.items() if v}
    up = {"fast_physical": "spe" if fast else "atk", "fast_special": "spe" if fast else "spa", "bulky_physical": "atk", "bulky_special": "spa",
          "physical_wall": "def", "special_wall": "spd", "fast_support": "spe"}[role]
    # lower the attacking stat the set does not use
    down = "spa" if role in ("fast_physical", "bulky_physical") else "atk" if role in ("fast_special", "bulky_special") else \
        ("spa" if mon["phys"] >= 0.5 else "atk")
    nature = NATURE_OF.get((up, down)) or "Hardy"
    return nature, {TO_STAT[k]: v for k, v in evs.items() if v}


_M2 = None


def model2():
    """the set model v2 (data/engine/set_model2.pkl), or None"""
    global _M2
    if _M2 is None:
        import pickle
        path = ROOT / "data" / "engine" / "set_model2.pkl"
        try:
            _M2 = pickle.loads(path.read_bytes()) if path.exists() else False
        except Exception:
            _M2 = False
    return _M2 or None


_P2 = None


def parts2():
    """the ability trees (data/engine/set_parts2.pkl), or None"""
    global _P2
    if _P2 is None:
        import pickle
        path = ROOT / "data" / "engine" / "set_parts2.pkl"
        try:
            _P2 = pickle.loads(path.read_bytes()) if path.exists() else False
        except Exception:
            _P2 = False
    return _P2 or None


def predict_one(sid, d, kind, K, model, mvref, learn, items, nfe):
    mon = mon_feats(d.get("base_stats") or {}, d.get("types") or [])
    cover = stab_cover(mon["types"])
    mu, sd, b = np.array(K["mu"]), np.array(K["sd"]), np.array(K["b"])
    info_of = lambda mv: mvref.get(mv) or custom_move(mv) or {}
    scores = {}
    for mv in learn:
        info = info_of(mv)
        if not info.get("type") or mv in NEVER or info.get("self_ko"):
            continue
        x = (np.array(move_vec(info, mv, mon, cover)) - mu) / sd
        scores[mv] = sigmoid(float(x @ b) + K["move_bias"].get(mv, 0.0))
    # 1 Dec 2026: the moves' use from the set model v2 (scripts/set_model2.py: trees with many more variables; top-4 right on
    # unseen Pokemon 49.7 % singles / 58.5 % doubles against this file's 33 % / 47 %); our new moves keep the score above
    m2 = model2()
    if m2 and kind in m2:
        import set_model2 as sm2
        pr = m2[kind]
        known = [mv for mv in scores if mv in mvref]
        prior = {mv: pr["prior_sum"].get(mv, 0.0) / pr["prior_count"][mv] for mv in known if pr["prior_count"].get(mv)}
        abil = [a for a in ((d.get("abilities") or {}).values() if isinstance(d.get("abilities"), dict) else []) if a]
        if known:
            names, X = sm2.rows_for_mon({"moves": mvref}, set(known), mon, abil, prior)
            for n, v in zip(names, pr["model"].predict(X)):
                scores[n] = float(min(1.0, max(0.0, v)))
    # roles
    rz = np.array(role_vec(mon)) @ np.array(K["roles"])
    rp = np.exp(rz - rz.max())
    rp /= rp.sum()
    roles = sorted(zip(model["roles"], rp), key=lambda x: -x[1])
    # abilities: our new abilities are signatures; official ones by how often they are picked
    ab = d.get("abilities") or {}
    arate = []
    for slot in ("primary", "secondary", "hidden"):
        a = ab.get(slot) if isinstance(ab, dict) else None
        if a:
            arate.append((a, 0.9 if nid(a) not in KNOWN_ABILITIES() else K["ability_rate"].get(nid(a), 0.3)))
    # 1 Dec 2026: official abilities from the ability trees (scripts/set_parts2.py: Showdown's rating, slot, kind of effect,
    # the moves it powers, the stats; right on unseen Pokemon 76 % singles / 74 % doubles against 66 % / 69 % for the rates above)
    pm = parts2()
    if pm and kind in pm and arate:
        import set_parts2 as sp2
        offered = [(a, {"primary": "0", "secondary": "1", "hidden": "H"}[s]) for s in ("primary", "secondary", "hidden")
                   for a in [ab.get(s) if isinstance(ab, dict) else None] if a]
        offered = list(dict((a, (a, k)) for a, k in offered).values())
        info = {"learn": {m for m in learn if m in mvref}, "nfe": nfe}
        new = dict(zip([a for a, _ in offered], sp2.ability_scores(pm, kind, {"moves": mvref}, offered, info, mon)))
        arate = [(a, r if new.get(a) is None else new[a]) for a, r in arate]
    tot = sum(r for _, r in arate) or 1
    abilities = sorted(((a, r / tot) for a, r in arate), key=lambda x: -x[1])
    ability = abilities[0][0] if abilities else ""

    def is_setup(info):
        return info.get("category") == "Status" and info.get("target") == "self" and any(v > 0 for v in (info.get("boosts") or {}).values())

    def strength(mv):
        info = info_of(mv)
        return (info.get("power") or 0) * (1.5 if info.get("type") in mon["types"] else 1)

    def pick_moves(role):
        cat = "Physical" if role in ("fast_physical", "bulky_physical", "trick_room_physical") else \
            "Special" if role in ("fast_special", "bulky_special", "trick_room_special") else None
        adj = {}
        own = "Physical" if mon["phys"] >= 0.5 else "Special"     # a wall attacks with its better attacking stat
        for mv, p in scores.items():
            info = info_of(mv)
            c = info.get("category")
            if cat and c in ("Physical", "Special") and c != cat:
                p *= 0.25
            if role in WALLS and c in ("Physical", "Special") and c != own:
                p *= 0.4
            if cat and is_setup(info):           # an attacker's boosting move must boost the stat it attacks with
                if not (info.get("boosts") or {}).get("atk" if cat == "Physical" else "spa", 0) > 0 and not (info.get("boosts") or {}).get("spe", 0) > 0:
                    p = 0
            if mv == "Trick Room" and role not in TRICK_ROOM and mon["spe"] > 60:
                p = 0                              # Trick Room only for the slow: it makes a fast Pokemon move last
            if role in WALLS and c == "Status":
                p *= 1.4
                # a wall's boosting move must make it tougher (Iron Defense, Calm Mind, Bulk Up ...), not only stronger
                if is_setup(info) and not any(k in ("def", "spd") and v > 0 for k, v in (info.get("boosts") or {}).items()):
                    p = 0
            adj[mv] = p
        ranked = sorted(adj, key=lambda m: -adj[m])
        chosen = []
        def main_ok(m):    # a move that can carry a set: no recharge/charge turn, no fainting, not Foul Play, accurate
            i = info_of(m)
            return not (i.get("priority") or 0) and not i.get("recharge") and not i.get("charge") and not i.get("self_ko") \
                and m not in ("Foul Play", "First Impression", "Dream Eater", "Last Resort", "Belch") and min(i.get("accuracy") or 100, 100) >= 80
        if cat:              # an attacker always has its strongest same-type attack of its side
            stab = [m for m in ranked if info_of(m).get("category") == cat and info_of(m).get("type") in mon["types"] and main_ok(m)]
            strong = [m for m in stab if (info_of(m).get("power") or 0) >= 70]
            if strong or stab:
                chosen.append(max((strong or stab)[:3], key=strength))
        max_status = 1 if role in ATTACKERS or role in TRICK_ROOM else 2
        is_att = lambda m: info_of(m).get("category") in ("Physical", "Special") and m not in COUNTER
        inflicts = lambda m: info_of(m).get("status") in ("par", "brn", "slp", "tox", "psn") or m == "Yawn"
        heals = lambda m: m in HEAL_MOVES or bool(info_of(m).get("heal") and info_of(m).get("category") == "Status")
        other_heal = any(heals(m) and m != "Rest" for m in adj if adj[m] > 0)
        if role in TRICK_ROOM and "Trick Room" in adj:      # sets its own Trick Room
            chosen.append("Trick Room")
        for mv in ranked:
            if len(chosen) == 4:
                break
            if mv in chosen:
                continue
            info = info_of(mv)
            c = info.get("category")
            if inflicts(mv) and any(inflicts(o) for o in chosen) or heals(mv) and any(heals(o) for o in chosen):
                continue
            if mv == "Rest" and (role in ATTACKERS or role in TRICK_ROOM or other_heal or "Sleep Talk" not in adj or len(chosen) > 2):
                continue
            if mv == "Sleep Talk" and "Rest" not in chosen:
                continue
            if is_att(mv):
                prio = (info.get("priority") or 0) > 0 and mv != "Fake Out"
                same = lambda o: info_of(o).get("type") == info.get("type") and (role in WALLS or info_of(o).get("category") == c)
                if prio and any((info_of(o).get("priority") or 0) > 0 and o != "Fake Out" for o in chosen):
                    continue          # one priority attack is enough
                if not prio and any(same(o) and not (info_of(o).get("priority") or 0) for o in chosen):
                    continue
            else:
                status = [o for o in chosen if info_of(o).get("category") == "Status"]
                guard = lambda i: i.get("volatile") in ("protect", "banefulbunker", "spikyshield", "kingsshield", "obstruct", "silktrap", "burningbulwark")
                if len(status) >= max_status or (is_setup(info) and any(is_setup(info_of(o)) for o in status)) \
                        or (guard(info) and any(guard(info_of(o)) for o in status)):
                    continue
            chosen.append(mv)
            if mv == "Rest" and len(chosen) < 4:                 # Rest comes with Sleep Talk
                chosen.append("Sleep Talk")
        if cat:              # an attacker has at least two attacks of its own side
            while sum(1 for m in chosen if info_of(m).get("category") == cat) < 2:
                spare = [m for m in ranked if m not in chosen and info_of(m).get("category") == cat and main_ok(m)
                         and not any(info_of(o).get("type") == info_of(m).get("type") and info_of(o).get("category") == cat for o in chosen)]
                out_ = [m for m in reversed(chosen) if info_of(m).get("category") != cat]
                if not spare or not out_:
                    break
                chosen[chosen.index(out_[0])] = spare[0]
        # every set has real attacks: walls two (different types, the better side first), attackers at least one
        need = 2 if role in WALLS else 1
        while sum(1 for m in chosen if is_att(m)) < need:
            spare = [m for m in ranked if m not in chosen and is_att(m) and adj[m] > 0 and min(info_of(m).get("accuracy") or 100, 100) >= 70
                     and not any(is_att(o) and info_of(o).get("type") == info_of(m).get("type") for o in chosen)]
            out_ = [m for m in reversed(chosen) if not is_att(m) and not heals(m) and m != "Sleep Talk"] or \
                   [m for m in reversed(chosen) if not is_att(m) and m not in ("Rest", "Sleep Talk")]
            if not spare:
                break
            if len(chosen) < 4:
                chosen.append(spare[0])
            elif out_:
                chosen[chosen.index(out_[0])] = spare[0]
            else:
                break
        # a small movepool: fill the empty slots with what is left (the caps above give way, Rest still needs Sleep Talk)
        for mv in ranked:
            if len(chosen) >= 4:
                break
            if mv not in chosen and adj[mv] > 0 and mv not in ("Rest", "Sleep Talk"):
                chosen.append(mv)
        return chosen

    def pick_item(moves, role):
        z = np.array(item_vec(mon, nfe, moves, mvref)) @ np.array(K["items"])
        p = np.exp(z - z.max())
        p /= p.sum()
        infos = [info_of(m) for m in moves]
        has_status = any(i.get("category") == "Status" for i in infos)
        weak_ground = md.effectiveness("Ground", mon["types"]) > 1
        out = []
        for i in np.argsort(-p):
            it, q = items[i], float(p[i])
            if it.startswith("Choice") and has_status or it == "Eviolite" and not nfe or it == "Black Sludge" and "Poison" not in mon["types"] \
                    or it == "Air Balloon" and not weak_ground or it == "Light Clay" and not any(i2.get("side") in SCREENS for i2 in infos) \
                    or it in WEATHER_ROCK and not any(i2.get("weather") for i2 in infos) \
                    or it in ("Toxic Orb", "Flame Orb") and nid(ability) not in ORB_ABILITIES \
                    or it == "White Herb" and not any(any(v < 0 for v in (i2.get("self_boosts") or {}).values()) for i2 in infos) \
                    or it in ("Iron Ball", "Lagging Tail", "Sticky Barb", "Full Incense", "Ring Target"):
                continue
            if role in WALLS and it in ("Life Orb", "Choice Band", "Choice Specs", "Choice Scarf", "Focus Sash", "Expert Belt"):
                q *= 0.15
            if role in WALLS and it in ("Leftovers", "Rocky Helmet", "Sitrus Berry", "Black Sludge", "Light Clay"):
                q *= 1.5
            out.append((it, q))
        tot = sum(q for _, q in out) or 1
        return sorted(((it, q / tot) for it, q in out), key=lambda x: -x[1])

    sets = []
    for role, p in roles:
        if sets and (p < 0.15 or len(sets) >= 3):
            break
        moves = pick_moves(role)
        if not moves or any(s["moves"] == moves for s in sets):
            continue
        item_rank = pick_item(moves, role)
        item = item_rank[0][0] if item_rank else ""
        if nfe and "Eviolite" in items and ROLES[role]["evs"][0] == "hp":
            item = "Eviolite"
        nature, evs = ev_spread(role, mon)
        say = "%s: %s." % (ROLES[role]["label"], ROLES[role]["say"])
        if item:
            say += " " + ITEM_SAY.get(item, "Holds %s." % item)
        sets.append({"name": ROLES[role]["label"], "role": role, "chance": round(float(p), 2), "moves": moves, "item": item, "ability": ability,
                     "nature": nature, "evs": evs, "say": say, **({"ivs": {"speed": 0}} if role in TRICK_ROOM else {})})
    # 1 Dec 2026: the sets themselves from the set generator v3 (scripts/set_gen.py: written part by part like a language
    # model writes words, trained on ~15,000 of Smogon's written sets of all generations; on unseen Pokemon its whole-set
    # score was 65.5 against 59.5 for the builder above). The move/item/ability lists above stay (they are usage guesses).
    gen = gen_sets(d, kind, learn, nfe, items)
    if gen:
        sets = gen
    top_items = pick_item([m for s in sets[:1] for m in s["moves"]], sets[0]["role"] if sets else "fast_physical")[:12]
    # percentages as whole numbers ("used on 27 % of sets" for a move, "27 % pick it" for an item or ability)
    return {"moves": [[m, int(round(100 * p))] for m, p in sorted(scores.items(), key=lambda x: -x[1])[:60] if p >= 0.005],
            "items": [[i, int(round(100 * q))] for i, q in top_items if q >= 0.005], "abilities": [[a, int(round(100 * q))] for a, q in abilities],
            "sets": sets}


def gen_sets(d, kind, learn, nfe, items):
    """up to three sets from scripts/set_gen.py in this file's set format (role, label and sentence from the EV spread)"""
    try:
        import set_gen
        g = set_gen.generate(d, kind, list(learn), nfe, set(items))
    except Exception as e:                       # a missing or broken model: the builder above stays
        print("set_gen:", e, file=sys.stderr)
        return None
    if not g:
        return None
    out, names = [], Counter()
    for k, st in enumerate(g):
        pts = "/".join(str(st["evs"].get(x, 0)) for x in STAT_KEYS)
        role = spread_role("%s:%s" % (st["nature"], pts)) or ("fast_physical" if mon_feats(d.get("base_stats") or {}, [])["phys"] >= 0.5 else "fast_special")
        names[ROLES[role]["label"]] += 1
        label = ROLES[role]["label"] + ("" if names[ROLES[role]["label"]] == 1 else " %d" % names[ROLES[role]["label"]])
        say = "%s: %s." % (ROLES[role]["label"], ROLES[role]["say"])
        if st["item"]:
            say += " " + ITEM_SAY.get(st["item"], "Holds %s." % st["item"])
        out.append({"name": label, "role": role, "chance": [0.5, 0.3, 0.2][k] if k < 3 else 0.1, "moves": st["moves"], "item": st["item"],
                    "ability": st["ability"], "nature": st["nature"], "evs": st["evs"], "say": say,
                    **({"ivs": {"speed": 0}} if role in TRICK_ROOM else {})})
    return out


_KNOWN = None


def KNOWN_ABILITIES():
    global _KNOWN
    if _KNOWN is None:
        _KNOWN = {nid(a) for a in json.loads((ROOT / "data" / "engine" / "showdown.json").read_text(encoding="utf-8"))["abilities"]}
    return _KNOWN


ITEM_SAY = {"Leftovers": "Leftovers heals it a little every turn.", "Life Orb": "Life Orb makes its attacks stronger but costs a little HP each hit.",
            "Choice Scarf": "Choice Scarf makes it much faster, but it is stuck with the first move it uses.",
            "Choice Band": "Choice Band makes its physical attacks much stronger, but it is stuck with one move.",
            "Choice Specs": "Choice Specs makes its special attacks much stronger, but it is stuck with one move.",
            "Focus Sash": "Focus Sash lets it survive one hit that would knock it out from full HP.",
            "Sitrus Berry": "Sitrus Berry heals a quarter of its HP when it gets low.", "Rocky Helmet": "Rocky Helmet hurts foes that touch it.",
            "Eviolite": "Eviolite makes it much tougher because it can still evolve.", "Air Balloon": "Air Balloon makes Ground moves miss until it is hit.",
            "Light Clay": "Light Clay makes its screens last longer.", "Black Sludge": "Black Sludge heals it every turn (it is Poison type).",
            "Expert Belt": "Expert Belt powers up super-effective hits.", "Lum Berry": "Lum Berry cures one status problem.",
            "White Herb": "White Herb undoes its stat drops once.", "Wide Lens": "Wide Lens makes its moves more accurate.",
            "Shell Bell": "Shell Bell heals it a little when it hits.", "Mental Herb": "Mental Herb stops Taunt and Encore once."}


_TESTS = None
# Off since 1 Dec 2026 (Arvind: "jeg føler ikke den infoen stemmer" - Focus Sash won over almost every item with the simple
# battle bot): the battle test is only shown on the website; the sets stay the models' own until he says otherwise.
APPLY_BATTLE_TEST = False


def apply_battle_test(sid, kind, r, d):
    """1 Dec 2026: the battle test (scripts/sim_variants.py -> site/set_tests.json) played the first set with each of its
    abilities, its likely items and natures in the same battles. Where another choice won clearly more (beyond its 95 %
    range), the sets take it: the ability for every set, the item and the nature for the tested set (same role)."""
    global _TESTS
    if not APPLY_BATTLE_TEST:
        return
    if _TESTS is None:
        p = ROOT / "site" / "set_tests.json"
        try:
            _TESTS = json.loads(p.read_text(encoding="utf-8")).get("kinds", {}) if p.exists() else {}
        except Exception:
            _TESTS = {}
    t = (_TESTS.get(kind) or {}).get(sid)
    if not t or not r["sets"]:
        return
    ab = d.get("abilities") or {}
    own = {ab.get(k) for k in ("primary", "secondary", "hidden")} if isinstance(ab, dict) else set()
    for what in ("ability", "item", "nature"):
        if what == "ability" and t["base"].get("in_sim") is False:
            continue
        # and still ahead in full 6 vs 6 battles: once a winner was checked, only checked ones count (a second-best never is)
        checked = any("check6" in v for v in t["variants"] if v["what"] == what)
        wins = [v for v in t["variants"] if v["what"] == what and v.get("in_sim", True) and v.get("sure") and v["diff"] > 0
                and (not checked or (v.get("check6") or {}).get("diff", 0) > 0)]
        if not wins:
            continue
        best = max(wins, key=lambda v: v["diff"])
        note = " In the battle test it won %s more of 100 battles with %s than with %s." % (best["diff"], best["value"], t["base"][what])
        if what == "ability":
            if best["value"] not in own:
                continue
            for s in r["sets"]:
                if s["ability"] == t["base"]["ability"]:
                    s["ability"] = best["value"]
                    s["say"] += note
        else:
            s = r["sets"][0]
            if s["role"] == t["base"].get("role") and s[what] == t["base"][what]:
                if what == "item":
                    old = s["item"]
                    s["say"] = s["say"].replace(ITEM_SAY.get(old, "Holds %s." % old), ITEM_SAY.get(best["value"], "Holds %s." % best["value"]))
                s[what] = best["value"]
                s["say"] += note


def cmd_predict(args):
    model = json.loads(MODEL.read_text(encoding="utf-8"))
    ref = md.load()
    mvref = ref["moves"]
    items = model["items"]
    species = {}
    for path in sorted(dexlib.SPECIES_DIR.glob("*.yaml")):
        species[path.stem] = yaml.safe_load(path.read_text(encoding="utf-8"))
    prevo, has_evo = {}, set()
    for sid, d in species.items():
        for e in d.get("evolutions") or []:
            if isinstance(e, dict) and e.get("into") in species:
                prevo[e["into"]] = sid
                has_evo.add(sid)
    out = {"made_from": "Champions usage %s (%s)" % (model["month"], ", ".join(f for k in model["formats"] for f in model["formats"][k])),
           "sets_by": "set_gen" if (ROOT / "data" / "engine" / "set_gen.pkl").exists() else "set_predictor",
           "test": model["test"], "species": {}}
    only = set(args.species or [])
    for sid, d in species.items():
        if only and sid not in only:
            continue
        if not d.get("types") or dexlib.bst(d) is None:
            continue
        learn = our_learnable(sid, species, prevo)
        if not learn:
            continue
        out["species"][sid] = {kind: predict_one(sid, d, kind, model["kinds"][kind], model, mvref, learn, items, sid in has_evo)
                               for kind in ("singles", "doubles")}
        for kind, r in out["species"][sid].items():
            apply_battle_test(sid, kind, r, d)
    if only:
        return out
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print("%d Pokemon -> %s (%d KB)" % (len(out["species"]), OUT.relative_to(ROOT), OUT.stat().st_size // 1024))
    return out


def cmd_show(args):
    out = cmd_predict(args)
    for sid, kinds in out["species"].items():
        for kind, r in kinds.items():
            print("== %s %s" % (sid, kind))
            print("   moves:", ", ".join("%s %d%%" % (m, p) for m, p in r["moves"][:10]))
            print("   items:", ", ".join("%s %d%%" % (m, p) for m, p in r["items"][:6]))
            for s in r["sets"]:
                print("   SET %s (%d%%): %s @ %s, %s, %s %s | %s" % (s["name"], 100 * s["chance"], " / ".join(s["moves"]), s["item"], s["ability"],
                                                                   s["nature"], s["evs"], s["say"]))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("items")
    sub.add_parser("train")
    sp = sub.add_parser("predict")
    sp.add_argument("species", nargs="*")
    sp = sub.add_parser("show")
    sp.add_argument("species", nargs="+")
    args = p.parse_args()
    {"items": cmd_items, "train": cmd_train, "predict": cmd_predict, "show": cmd_show}[args.cmd](args)


if __name__ == "__main__":
    main()
