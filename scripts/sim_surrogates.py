#!/usr/bin/env python3
"""Stand-ins for Metamon (30 Nov 2026): Metamon knows Pokemon, moves and abilities by their names, so ours would all be one
"unknown" word to it. Each of ours gets the name of the most similar official one, which it does know:
- a Pokemon: the official Pokemon in Gen 9 with the same types (else one shared type) and the closest base stats;
- a move of ours: the official move with the same type and category and the closest power (+ the same spread target);
- an ability of ours: an official ability that does the same or nearly the same (written by hand below).
The battle itself still uses our real data (scripts/sim_export.py); only what Metamon reads is renamed.
    python scripts/sim_surrogates.py OUT.json"""
import json
import sys

import yaml

import dexlib
import moveset_data as md
from dexlib import ROOT

ABILITIES = {"Arctic Swimmer": "Swift Swim", "Aurora Dancer": "Levitate", "Better Late": "Prankster", "Catch Master": "Run Away",
             "Channeling": "Slow Start", "Cold-hearted": "Slush Rush", "Crystal Body": "Clear Body", "Drunken Rage": "Moxie",
             "Egg Armor": "Multiscale", "Enticing Lure": "Super Luck", "Fog Of War": "Sand Veil", "Fossil Armor": "Solid Rock",
             "Heavenly Pact": "Huge Power", "Heckler": "Intimidate", "Leaf Mane": "Chlorophyll", "Leftover Vortex": "Rough Skin",
             "Lullaby": "Hydration", "Ol' No Reliable": "Zen Mode", "Ore Body": "Sand Rush", "Parry Stance": "Disguise",
             "Pickle Armor": "Liquid Ooze", "Punchable Face": "Pressure", "Radiation Eater": "Poison Heal", "Rocket Science": "Flash Fire",
             "Scarlet bloom": "Speed Boost", "Scarlet Rot": "Poison Touch", "Sea Ghost Emperor": "Water Absorb", "Second Amendment": "Zen Mode",
             "Sloth Combat": "Comatose", "Spinner": "Technician", "Stealth Chopper": "Levitate", "Subwoofer": "Punk Rock",
             "Toxic Voice": "Liquid Voice", "Wind Master": "Wind Rider", "XL and Deep fried": "Thick Fat"}
# where the nearest power picks a move that works differently (a charge turn, a recharge, using Defense ...)
MOVES = {"Cosmic Shield": "Protect", "Toxic Love": "Toxic", "Hiv og Hoi": "Thief", "Rock Hammer": "Stone Edge", "Poison Hug": "Poison Fang",
         "Inverted Bite of Heaven": "Brick Break", "Soul Slash": "Shadow Claw"}
STAT = ["hp", "attack", "defense", "sp_attack", "sp_defense", "speed"]


def main():
    ref = md.load()
    off = {n: s for n, s in ref["species"].items() if s.get("stats") and s.get("types")}
    out = {"species": {}, "moves": {}, "abilities": ABILITIES}
    for path in sorted(dexlib.SPECIES_DIR.glob("*.yaml")):
        d = yaml.safe_load(path.read_text(encoding="utf-8"))
        if not d.get("types") or dexlib.bst(d) is None or d["name"] in off:
            continue
        st = d["base_stats"]
        def dist(s):
            tshare = len(set(s["types"]) & set(d["types"]))
            if tshare == 0:
                return 1e9
            return sum((s["stats"].get(k, 0) - st.get(k, 0)) ** 2 for k in STAT) ** 0.5 + (0 if set(s["types"]) == set(d["types"]) else 60)
        best = min(off, key=lambda n: dist(off[n]))
        out["species"][d["name"]] = best
    for m in (yaml.safe_load((ROOT / "data" / "custom_moves.yaml").read_text(encoding="utf-8")) or {}).get("moves") or []:
        cat = str(m.get("category") or "status").title()
        spread = "all" in str(m.get("target") or "").lower()
        cands = [(n, v) for n, v in ref["moves"].items() if v.get("type") == m.get("type") and v.get("category") == cat]
        if not cands:
            continue
        best = min(cands, key=lambda nv: abs((nv[1].get("power") or 0) - (m.get("power") or 0)) + (0 if (nv[1].get("target") in ("allAdjacentFoes", "allAdjacent")) == spread else 30))
        out["moves"][m["name"]] = MOVES.get(m["name"], best[0])
    json.dump(out, open(sys.argv[1], "w"), indent=1, ensure_ascii=False)
    print(len(out["species"]), "species,", len(out["moves"]), "moves,", len(ABILITIES), "abilities")
    for k in list(out["species"])[:12]:
        print(" ", k, "->", out["species"][k])
    print(" ", out["moves"])


if __name__ == "__main__":
    main()
