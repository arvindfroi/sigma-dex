#!/usr/bin/env python3
"""Movepool helper (30 Nov 2026): moves a Pokemon of ours could learn that would make it play better, and that fit it.

    python scripts/movepool_doctor.py raymon aminimonk ...      # the given Pokemon, printed
    python scripts/movepool_doctor.py --weak BALANCE.json        # the ones the balance test found weak for their stats
    python scripts/movepool_doctor.py --json site/movepool.json  # every Pokemon of ours, for the website's edit form

Two models agree on each suggestion:
- would it fit? the learnset model (scripts/learnset_predictor.py), trained on every official learnset plus the learnsets
  the group made, scores how likely a Pokemon like this learns the move;
- would it be used? the set predictor (scripts/set_predictor.py) scores how often players would pick it in battle.
A move scores high only when both are high: a move this kind of Pokemon gets, and one that would make it into its sets.
It also names the gaps in a movepool (no strong attack of its own type, nothing to heal a bulky Pokemon, types it hits
for little), and a move that fills a gap counts more. It only suggests; nothing is written into the species files.
"""
import argparse
import datetime
import json
import math

import numpy as np
import yaml

import dexlib
import learnset_predictor as lp
import moveset_data as md
import set_predictor as sp
from dexlib import ROOT

# kept in the repo so the website build does not refit it (2 minutes) on every sync; refit when the move list changes
MODEL2 = ROOT / "data" / "engine" / "learnset_model_group.npz"

# moves whose worth is not their power: a weaker attack of a type the Pokemon already has may still be suggested
UTILITY = {"U-turn", "Volt Switch", "Flip Turn", "Knock Off", "Rapid Spin", "Mortal Spin", "Fake Out", "Sucker Punch", "Extreme Speed",
           "Parting Shot", "Foul Play", "Seismic Toss", "Night Shade", "Body Press", "Freeze-Dry", "Scald", "Nuzzle", "Bullet Punch",
           "Aqua Jet", "Ice Shard", "Mach Punch", "Shadow Sneak", "Vacuum Wave", "Quick Attack", "Accelerock", "First Impression",
           "Drain Punch", "Giga Drain", "Leech Life", "Horn Leech", "Draining Kiss", "Bitter Blade", "Triple Axel", "Weather Ball"}
HEAL = {"Recover", "Roost", "Slack Off", "Soft-Boiled", "Milk Drink", "Synthesis", "Moonlight", "Morning Sun", "Shore Up",
        "Strength Sap", "Wish", "Heal Order", "Rest", "Jungle Healing", "Lunar Blessing", "Life Dew"}
PROTECT = {"Protect", "Detect", "King's Shield", "Spiky Shield", "Baneful Bunker", "Silk Trap", "Burning Bulwark", "Obstruct"}


def learnset_model(ref, species, moves, egg):
    if MODEL2.exists():
        z = np.load(MODEL2, allow_pickle=True)
        if list(z["moves"]) == moves:
            return {k: z[k] for k in ("b", "move", "tt", "mt", "me", "ef")}
    mine = {k: v for k, v in lp.ours(ref).items() if v["group"] and v["n"] >= 15}
    species.update(mine)
    names = sorted(species)
    D = lp.build(ref, species, moves, egg, names)
    D["w"] = np.concatenate([np.full(len(moves), 3.0 if n.startswith("our:") else 1.0) for n in names])
    P = lp.fit(D, len(moves), len(egg))
    MODEL2.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(MODEL2, moves=np.array(moves), **P)
    return P


def side_of(mon):
    """the attacking side it is built for: physical, special or both"""
    if abs(mon["atk"] - mon["spa"]) <= 10:
        return {"Physical", "Special"}
    return {"Physical"} if mon["atk"] > mon["spa"] else {"Special"}


def boosts_side(m, side):
    b = m.get("self_boosts") or m.get("boosts") or {}
    if m.get("category") != "Status" or not isinstance(b, dict):
        return False
    keys = {"Physical": "atk", "Special": "spa"}
    return any((b.get(keys[s]) or 0) > 0 for s in side)


def strong(m):
    return m.get("category") in ("Physical", "Special") and (m.get("power") or 0) >= 75 and not m.get("recharge") and not m.get("charge")


class Doctor:
    def __init__(self):
        self.ref, self.species, self.moves, self.egg = lp.data()
        self.P = learnset_model(self.ref, self.species, self.moves, self.egg)
        self.ourdata = lp.ours(self.ref)
        self.setmodel = json.loads(sp.MODEL.read_text(encoding="utf-8"))
        # signature moves (fewer than 4 official Pokemon learn them: Psycho Boost, Aeroblast ...) and Tera Blast (no Terastal)
        # are not suggested: they belong to someone else
        learners = {mv: 0 for mv in self.moves}
        for n, s_ in self.species.items():
            if not n.startswith("our:"):
                for mv in lp.learned(s_):
                    if mv in learners:
                        learners[mv] += 1
        # Hidden Power: its type is random in the game, so it is no plan for a movepool
        self.skip = {mv for mv, c in learners.items() if c < 4} | {"Tera Blast", "Hidden Power"}

    def advise(self, sid, top=8):
        key = "our:" + sid
        if key not in self.ourdata:
            return None
        ref = self.ref
        self.species[key] = self.ourdata[key]
        D = lp.build(ref, self.species, self.moves, self.egg, [key])
        fit_score = lp.score(self.P, D)
        d = yaml.safe_load((dexlib.SPECIES_DIR / (sid + ".yaml")).read_text(encoding="utf-8"))
        o = self.ourdata[key]
        have = {m for _, m in o["level_up"]} | set(o["tm_hm"]) | set(o["tutor"]) | set(o["egg"])
        mon = sp.mon_feats(d.get("base_stats") or {}, d.get("types") or [])
        types, side = mon["types"], side_of(mon)
        cover = sp.stab_cover(types)
        info = {m: ref["moves"][m] for m in have if m in ref["moves"]}
        attacks = [(m, x) for m, x in info.items() if x.get("category") in ("Physical", "Special") and (x.get("power") or 0) > 0]

        # the gaps of its movepool
        gaps, fills = [], {}
        if not any(x["type"] in types and x["category"] in side and strong(x) for _, x in attacks):
            gaps.append("No strong %s attack of its own type (%s)." % ("/".join(sorted(side)).lower(), "/".join(types)))
            fills["stab"] = True
        bulky = mon["bulk"] >= 2.6 or mon["hp"] + mon["def"] + mon["spd"] >= 280
        if bulky and not any(m in HEAL for m in have):
            gaps.append("Bulky, but nothing to heal itself.")
            fills["heal"] = True
        if not any(boosts_side(x, side) for x in info.values()) and mon["off"] >= 0.6:
            gaps.append("No move that raises its %s." % ("Attack" if side == {"Physical"} else "Sp. Atk" if side == {"Special"} else "attacks"))
            fills["boost"] = True
        best = {t: max([md.effectiveness(x["type"], [t]) for _, x in attacks] or [1.0]) for t in md.TYPES}
        holes = [t for t in md.TYPES if best[t] < 1]
        if holes:
            gaps.append("Its attacks hit %s for little." % ", ".join(holes))
        fills["holes"] = set(holes)

        rows = []
        for i, mv in enumerate(self.moves):
            if mv in have or mv in sp.NEVER or mv in self.skip or (mv in PROTECT and have & PROTECT):
                continue
            fits = 1 / (1 + math.exp(-fit_score[i]))
            if fits < 0.15:
                continue
            m = ref["moves"][mv]
            cat, typ, pw = m.get("category"), m.get("type"), m.get("power") or 0
            dmg = cat in ("Physical", "Special") and pw > 0
            # a weaker copy of an attack it has (same type and side, less power) adds nothing
            if dmg and mv not in UTILITY and any(x["type"] == typ and x["category"] == cat and (x.get("power") or 0) >= pw for _, x in attacks):
                continue
            used = []
            for kind in ("singles", "doubles"):
                K = self.setmodel["kinds"][kind]
                x = (np.array(sp.move_vec(m, mv, mon, cover)) - np.array(K["mu"])) / np.array(K["sd"])
                used.append(sp.sigmoid(float(x @ np.array(K["b"])) + K["move_bias"].get(mv, 0.0)))
            u = sum(used) / 2
            why, bonus = [], 1.0
            if dmg and typ in types:
                why.append("STAB")
                if fills.get("stab") and cat in side and strong(m):
                    bonus = 1.8
            if dmg and cat in side:
                newly = [t for t in fills["holes"] if md.effectiveness(typ, [t]) >= 1]
                if newly:
                    why.append("hits " + ", ".join(newly[:4]))
                    bonus = max(bonus, 1.2 + 0.1 * len(newly))
            if mv in HEAL:
                why.append("heals")
                if fills.get("heal"):
                    bonus = max(bonus, 1.8)
            if boosts_side(m, side):
                why.append("boosts")
                if fills.get("boost"):
                    bonus = max(bonus, 1.5)
            if (m.get("priority") or 0) > 0 and dmg:
                why.append("priority")
            if m.get("switch"):
                why.append("pivot")
            if mv == "Trick Room":
                why.append("Trick Room")
            if u < 0.08 and bonus == 1.0:
                continue            # it fits, but hardly anyone would pick it
            rows.append((fits * u * bonus, mv, fits, u, why))
        rows.sort(reverse=True)
        picked = []
        for row in rows:
            m = ref["moves"][row[1]]
            # nor two attacks of one type and side in the list: the stronger (or more used) one is enough
            if m.get("category") in ("Physical", "Special") and row[1] not in UTILITY and any(
                    ref["moves"][p[1]].get("type") == m.get("type") and ref["moves"][p[1]].get("category") == m.get("category")
                    and p[1] not in UTILITY for p in picked):
                continue
            picked.append(row)
            if len(picked) == top:
                break
        out = [{"move": mv, "type": ref["moves"][mv].get("type"), "cat": ref["moves"][mv].get("category"),
                "power": ref["moves"][mv].get("power") or None, "fits": round(100 * f), "used": round(100 * u), "why": why}
               for _, mv, f, u, why in picked]
        return {"name": d.get("name"), "types": types, "bst": dexlib.bst(d), "gaps": gaps, "add": out}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("species", nargs="*")
    ap.add_argument("--weak", help="balance json from scripts/sim_analyze.py --json: take the ones weak for their stats")
    ap.add_argument("--json", help="write advice for every Pokemon of ours to this file (the website reads site/movepool.json)")
    ap.add_argument("--top", type=int, default=8)
    args = ap.parse_args()
    doc = Doctor()
    if args.json:
        out = {}
        for sid in sorted(k[4:] for k in doc.ourdata):
            a = doc.advise(sid, args.top)
            if a:
                out[sid] = {"gaps": a["gaps"], "add": a["add"]}
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        open(args.json, "w", encoding="utf-8").write(json.dumps({"generated": stamp, "species": out}, ensure_ascii=False, separators=(",", ":")))
        print("movepool advice for %d Pokemon -> %s" % (len(out), args.json))
        return
    targets = list(args.species)
    if args.weak:
        res = json.load(open(args.weak))
        for kind in res.values():
            for x in kind["table"]:
                if x.get("for_stats") is not None and x["for_stats"] < -0.35 and x["sid"] not in targets:
                    targets.append(x["sid"])
    for sid in targets:
        a = doc.advise(sid, args.top)
        if not a:
            print("== %s: no base stats or types yet" % sid)
            continue
        print("== %s (%s, BST %s)" % (a["name"], "/".join(a["types"]), a["bst"]))
        for g in a["gaps"]:
            print("   gap: " + g)
        for r in a["add"]:
            print("   %-16s %-8s %-8s %3s  fits %2d %%  would be used %2d %%  %s" % (r["move"], r["type"], r["cat"], r["power"] or "-", r["fits"], r["used"], ", ".join(r["why"])))


if __name__ == "__main__":
    main()
