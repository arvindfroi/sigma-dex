#!/usr/bin/env python3
"""Official Pokemon for the balance simulations (30 Nov 2026, Arvind: "Det er jo best med alle selvfølgelig (spesielt for å
vurdere hvor våres mons er i tiers)"): Smogon's written Gen 9 sets for Ubers, OU, UU, RU and NU (singles) and Doubles OU +
Champions VGC (doubles), made to fit Origin HeartGold: only moves the Pokemon learns in Origin and that exist there, only
items you can get in the game (others become Leftovers), no Terastal. A Pokemon our dex replaces (same name) is left out.

    python scripts/sim_official.py EXPORT_DIR      # -> EXPORT_DIR/pools_official.json and EXPORT_DIR/pools_all.json (ours + official)
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

import yaml

import dexlib
import moveset_data as md
from dexlib import ROOT

SINGLES = [("gen9ubers", "Ubers"), ("gen9ou", "OU"), ("gen9uu", "UU"), ("gen9ru", "RU"), ("gen9nu", "NU")]
DOUBLES = [("gen9doublesou", "DOU"), ("championsvgc2026", "VGC")]
STAT = {"hp": "hp", "atk": "atk", "def": "def", "spa": "spa", "spd": "spd", "spe": "spe"}
CACHE = ROOT / ".cache" / "sets"


def toid(s):
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


def fetch(name):
    CACHE.mkdir(parents=True, exist_ok=True)
    p = CACHE / ("smogon_" + name + ".json")
    if not p.exists():
        req = urllib.request.Request("https://data.pkmn.cc/sets/%s.json" % name, headers={"User-Agent": "sigma-dex balance sims"})
        p.write_bytes(urllib.request.urlopen(req, timeout=60).read())
    return json.loads(p.read_text(encoding="utf-8"))


def main():
    out_dir = Path(sys.argv[1])
    ref = md.load()
    game_items = set(json.loads((ROOT / "data" / "engine" / "game_items.json").read_text(encoding="utf-8"))["battle"])
    ours = {yaml.safe_load(p.read_text(encoding="utf-8")).get("name") for p in dexlib.SPECIES_DIR.glob("*.yaml")}
    by_id = {toid(n): n for n in ref["species"]}
    dex = json.loads((CACHE / "pokedex.json").read_text(encoding="utf-8"))      # Showdown's Pokedex (set_predictor.py fetches it)
    move_id = {toid(n): n for n in ref["moves"]}

    def learnable(name):
        base = by_id.get(toid(name)) or by_id.get(toid(name.split("-")[0]))
        out, sp, seen = set(), ref["species"].get(base), set()
        while sp and sp["name"] not in seen:
            seen.add(sp["name"])
            out |= {m for _, m in sp.get("level_up") or []}
            for k in ("tm_hm", "tutor", "egg"):
                out |= set(sp.get(k) or [])
            ef = sp.get("evolves_from")
            ef = ef.get("name") if isinstance(ef, dict) else ef
            sp = ref["species"].get(ef)
        return out

    def convert(species, s, champions):
        can = learnable(species)
        moves = []
        for slot in s.get("moves") or []:
            for opt in (slot if isinstance(slot, list) else [slot]):
                mv = move_id.get(toid(opt))
                if mv and mv in can and mv not in moves:
                    moves.append(mv)
                    break
        if len(moves) < 3:
            return None
        item = s.get("item")
        item = item[0] if isinstance(item, list) else item
        item = item if item in game_items else "Leftovers"
        nature = s.get("nature")
        nature = nature[0] if isinstance(nature, list) else nature or "Serious"
        ability = s.get("ability")
        ability = ability[0] if isinstance(ability, list) else ability or ""
        if not ability:                               # Smogon leaves it out when the Pokemon has one choice
            ability = (dex.get(toid(species)) or {}).get("abilities", {}).get("0", "")
        evs = s.get("evs") or {}
        evs = evs[0] if isinstance(evs, list) else evs
        if champions:                                 # Champions stat points (0-32, 66 in all) -> EVs
            evs = {k: min(252, v * 8 - 4) for k, v in evs.items() if v}
            while sum(evs.values()) > 508:
                k = min(evs, key=evs.get)
                evs[k] = max(0, evs[k] - 4)
        return {"moves": moves, "item": item, "ability": ability, "nature": nature, "role": "official",
                "evs": {STAT[k]: int(v) for k, v in evs.items() if k in STAT and v}, "ivs": {}, "chance": 1.0}

    pools = {"singles": {}, "doubles": {}}
    for kind, files in (("singles", SINGLES), ("doubles", DOUBLES)):
        for fmt, tier in files:
            data = fetch(fmt)
            for species, sets in data.items():
                if species in ours or toid(species) in {toid(o) for o in ours}:
                    continue
                if fmt == "championsvgc2026":
                    sets = sets
                for s in sets.values():
                    c = convert(species, s, fmt.startswith("champions"))
                    if not c:
                        continue
                    e = pools[kind].setdefault(species, {"sid": "off:" + toid(species), "species": species, "tier": tier, "sets": []})
                    if len(e["sets"]) < 3:
                        e["sets"].append(c)
    official = {k: list(v.values()) for k, v in pools.items()}
    (out_dir / "pools_official.json").write_text(json.dumps(official, ensure_ascii=False, indent=1), encoding="utf-8")
    mine = json.loads((out_dir / "pools.json").read_text(encoding="utf-8"))
    both = {k: mine[k] + official[k] for k in ("singles", "doubles")}
    (out_dir / "pools_all.json").write_text(json.dumps(both, ensure_ascii=False, indent=1), encoding="utf-8")
    from collections import Counter
    for k in official:
        print(k, len(official[k]), "official Pokemon", dict(Counter(e["tier"] for e in official[k])), "+", len(mine[k]), "ours")


if __name__ == "__main__":
    main()
