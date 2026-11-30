#!/usr/bin/env python3
"""Movepool doctor (30 Nov 2026): moves a Pokemon of ours could learn that would make it play better, and that fit it.

    python scripts/movepool_doctor.py raymon aminimonk ...      # the given Pokemon
    python scripts/movepool_doctor.py --weak BALANCE.json        # the ones the balance test found weak for their stats

Two models agree on each suggestion:
- would it fit? the learnset model (scripts/learnset_predictor.py), trained on every official learnset plus the learnsets
  the group made, scores how likely a Pokemon like this learns the move;
- would it be used? the set predictor (scripts/set_predictor.py) scores how often players would pick it in battle.
A move scores high only when both are high: a move this kind of Pokemon gets, and one that would make it into its sets.
It only suggests; nothing is written into the species files.
"""
import argparse
import json
import math

import numpy as np
import yaml

import dexlib
import learnset_predictor as lp
import moveset_data as md
import set_predictor as sp
from dexlib import ROOT

MODEL2 = ROOT / ".cache" / "learnset_model_group.npz"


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


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("species", nargs="*")
    ap.add_argument("--weak", help="balance json from scripts/sim_analyze.py --json: take the ones weak for their stats")
    ap.add_argument("--top", type=int, default=6)
    args = ap.parse_args()
    targets = list(args.species)
    if args.weak:
        res = json.load(open(args.weak))
        for kind in res.values():
            for x in kind["table"]:
                if x.get("for_stats") is not None and x["for_stats"] < -0.35 and x["sid"] not in targets:
                    targets.append(x["sid"])
    ref, species, moves, egg = lp.data()
    P = learnset_model(ref, species, moves, egg)
    ourdata = lp.ours(ref)
    setmodel = json.loads(sp.MODEL.read_text(encoding="utf-8"))
    # signature moves (fewer than 4 official Pokemon learn them: Psycho Boost, Aeroblast ...) and Tera Blast (no Terastal) are
    # not suggested: they belong to someone else
    learners = {mv: 0 for mv in moves}
    for n, s_ in species.items():
        if not n.startswith("our:"):
            for mv in lp.learned(s_):
                if mv in learners:
                    learners[mv] += 1
    SKIP = {mv for mv, c in learners.items() if c < 4} | {"Tera Blast"}
    for sid in targets:
        key = "our:" + sid
        if key not in ourdata:
            print("== %s: no base stats or types yet" % sid)
            continue
        species[key] = ourdata[key]
        D = lp.build(ref, species, moves, egg, [key])
        fit_score = lp.score(P, D)
        d = yaml.safe_load((dexlib.SPECIES_DIR / (sid + ".yaml")).read_text(encoding="utf-8"))
        have = {m for _, m in ourdata[key]["level_up"]} | set(ourdata[key]["tm_hm"]) | set(ourdata[key]["tutor"]) | set(ourdata[key]["egg"])
        mon = sp.mon_feats(d.get("base_stats") or {}, d.get("types") or [])
        cover = sp.stab_cover(mon["types"])
        rows = []
        for i, mv in enumerate(moves):
            if mv in have or mv in sp.NEVER or mv in SKIP:
                continue
            fits = 1 / (1 + math.exp(-fit_score[i]))
            if fits < 0.15:
                continue
            used = []
            for kind in ("singles", "doubles"):
                K = setmodel["kinds"][kind]
                x = (np.array(sp.move_vec(ref["moves"][mv], mv, mon, cover)) - np.array(K["mu"])) / np.array(K["sd"])
                used.append(sp.sigmoid(float(x @ np.array(K["b"])) + K["move_bias"].get(mv, 0.0)))
            u = sum(used) / 2
            rows.append((fits * u, mv, fits, u))
        rows.sort(reverse=True)
        print("== %s (%s, BST %s): moves that would fit it and that it would use" % (d.get("name"), "/".join(d.get("types") or []), dexlib.bst(d)))
        for score, mv, fits, u in rows[:args.top]:
            m = ref["moves"][mv]
            print("   %-16s %-8s %-8s %3s  fits %2d %%  would be used %2d %%" % (mv, m.get("type"), m.get("category"), m.get("power") or "-", 100 * fits, 100 * u))


if __name__ == "__main__":
    main()
