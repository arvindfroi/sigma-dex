#!/usr/bin/env python3
"""Our dex as a Pokemon Showdown mod, for the balance simulations (scripts/sim/).

    python scripts/sim_export.py OUT_DIR     # -> OUT_DIR/mod/ (the "sigma" mod) and OUT_DIR/pools.json (random-battle sets)

Then, where Pokemon Showdown is installed (npm install pokemon-showdown@0.11.11):
    node scripts/sim/setup.js OUT_DIR SHOWDOWN_DIR     # copies the mod in and adds the two formats
    node scripts/sim/run.js ...                          # see run.js

What goes in: every species with types and base stats (name, types, stats, abilities, height, weight, gender), Origin
HeartGold's changes to official moves (data/engine/origin.yaml), our own moves (data/custom_moves.yaml; their effects are
written in scripts/sim/mod/moves.js) and abilities (scripts/sim/mod/abilities.js). The sets come from the moveset predictor
(site/sets.json, scripts/set_predictor.py): every Pokemon of ours with a set, with its 1-3 sets and how likely each is.
"""
import json
import re
import shutil
import sys

import yaml

import dexlib
from dexlib import ROOT

STAT_KEYS = {"hp": "hp", "attack": "atk", "defense": "def", "sp_attack": "spa", "sp_defense": "spd", "speed": "spe"}


def toid(s):
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


def main():
    out = ROOT / sys.argv[1] if not sys.argv[1].startswith("/") else __import__("pathlib").Path(sys.argv[1])
    mod = out / "mod"
    mod.mkdir(parents=True, exist_ok=True)
    pokedex, names = {}, {}
    for path in sorted(dexlib.SPECIES_DIR.glob("*.yaml")):
        d = yaml.safe_load(path.read_text(encoding="utf-8"))
        stats = d.get("base_stats") or {}
        if not d.get("types") or dexlib.bst(d) is None:
            continue
        ab = d.get("abilities") or {}
        abilities = {k: ab.get(slot) for k, slot in (("0", "primary"), ("1", "secondary"), ("H", "hidden")) if ab.get(slot)}
        g = d.get("gender")
        entry = {"num": 3000 + int(d.get("dex") or 0), "name": d["name"], "types": d["types"],
                 "baseStats": {STAT_KEYS[k]: int(v) for k, v in stats.items() if k in STAT_KEYS},
                 "abilities": abilities or {"0": "No Ability"}, "heightm": float(d.get("height_m") or 1), "weightkg": float(d.get("weight_kg") or 30),
                 "gen": 9, "eggGroups": ["Undiscovered"]}
        if g == "genderless":
            entry["gender"] = "N"
        elif isinstance(g, (int, float)):
            if g in (0, 100):
                entry["gender"] = "M" if g == 100 else "F"
            else:
                entry["genderRatio"] = {"M": g / 100, "F": 1 - g / 100}
        pokedex[toid(d["name"])] = entry
        names[path.stem] = d["name"]
    moves = (yaml.safe_load((ROOT / "data" / "custom_moves.yaml").read_text(encoding="utf-8")) or {}).get("moves") or []
    custom_moves = {}
    for m in moves:
        target = {"all opponents": "allAdjacentFoes", "all": "allAdjacent", "user": "self", "self": "self"}.get(str(m.get("target") or "").lower(), "normal")
        cat = str(m.get("category") or "status").title()
        custom_moves[toid(m["name"])] = {"name": m["name"], "type": m.get("type"), "category": cat, "basePower": int(m.get("power") or 0),
                                         "accuracy": m.get("accuracy"), "pp": int(m.get("pp") or 10), "priority": int(m.get("priority") or 0),
                                         "target": "self" if cat == "Status" and target == "normal" and "protect" in str(m.get("effect", "")).lower() else target,
                                         "contact": bool(m.get("contact"))}
    changes = {}
    for name, ch in ((yaml.safe_load((ROOT / "data" / "engine" / "origin.yaml").read_text(encoding="utf-8")) or {}).get("move_changes") or {}).items():
        changes[toid(name)] = {{"power": "basePower"}.get(k, k): v for k, v in ch.items() if k in ("power", "accuracy", "type", "category")}
    abilities = {toid(a["name"]): a["name"] for a in ((yaml.safe_load((ROOT / "data" / "custom_abilities.yaml").read_text(encoding="utf-8")) or {}).get("abilities") or [])
                 if isinstance(a, dict) and a.get("name")}
    # abilities of ours that are not described in data/custom_abilities.yaml (Weather Switch, Smoked Up ...): in the mod they
    # exist but do nothing, so the server accepts the teams; listed in "undescribed"
    official = {toid(a) for a in json.loads((ROOT / "data" / "engine" / "showdown.json").read_text(encoding="utf-8"))["abilities"]}
    undescribed = sorted({a for e in pokedex.values() for a in e["abilities"].values()
                          if toid(a) not in official and toid(a) not in abilities and a != "No Ability"})
    for a in undescribed:
        abilities[toid(a)] = a
    (mod / "generated.json").write_text(json.dumps({"pokedex": pokedex, "custom_moves": custom_moves, "move_changes": changes,
                                                    "custom_abilities": abilities, "undescribed": undescribed}, ensure_ascii=False, indent=1), encoding="utf-8")
    for f in (ROOT / "scripts" / "sim" / "mod").glob("*.js"):
        shutil.copy(f, mod / f.name)
    # the sets: Showdown ids for moves, items, abilities; EVs in Showdown's keys
    sets = json.loads((ROOT / "site" / "sets.json").read_text(encoding="utf-8"))["species"]
    pools = {"singles": [], "doubles": []}
    for sid, kinds in sorted(sets.items()):
        if sid not in names or toid(names[sid]) not in pokedex:
            continue
        for kind in pools:
            ss = [s for s in kinds[kind]["sets"] if len(s["moves"]) == 4]
            if not ss:
                continue
            pools[kind].append({"sid": sid, "species": names[sid], "sets": [
                {"moves": s["moves"], "item": s["item"], "ability": s["ability"] or "No Ability", "nature": s["nature"], "role": s["role"],
                 "evs": {STAT_KEYS[k]: v for k, v in s["evs"].items()}, "ivs": {STAT_KEYS[k]: v for k, v in (s.get("ivs") or {}).items()},
                 "chance": s["chance"]} for s in ss]})
    (out / "pools.json").write_text(json.dumps(pools, ensure_ascii=False, indent=1), encoding="utf-8")
    print("%d species, %d custom moves, %d move changes, %d custom abilities (%d without a description: %s); pools: %d singles, %d doubles -> %s" % (
        len(pokedex), len(custom_moves), len(changes), len(abilities), len(undescribed), ", ".join(undescribed), len(pools["singles"]), len(pools["doubles"]), out))


if __name__ == "__main__":
    main()
