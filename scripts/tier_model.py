#!/usr/bin/env python3
"""Tier model: our Pokemon's Smogon-style tier, learned from the official Pokemon's real tiers (1 Dec 2026, Arvind: "Jeg
vil bare at våres tierlist skal være accurate og nøyaktig").

Until now a Pokemon's tier came from one number, its strength in the simulated battles (scripts/sim_analyze.py), and that
number follows Smogon's tier order only so-so (rank correlation ~0.5). Here a model learns where Smogon puts an official
Pokemon (Ubers 7, OU 6, UU 5, RU 4, NU 3, PU 2, ZU 1; Smogon's Gen 9 sets per tier, data.pkmn.cc) from everything but the
name: its battle-test strength (and how sure that is), stats, types, how many types hit it hard / it resists, its best
ability (Showdown's rating), and what its movepool can do (strong same-type attacks, coverage, recovery, setup, priority,
hazards, pivoting). Then it places ours the same way.

How sure: every official Pokemon is also predicted by a model that never saw it (or its family). For one of ours, the 60
official Pokemon whose such predictions are closest to its own show how far the real tier falls from a prediction like
it; that gives its chance of each tier, the most likely one, and the narrowest run of tiers that holds 80 %. The test
checks that a shown chance matches how often it is right. (A first try, 40 refits on resamples with "sure" at 70 % of
the draws, was overconfident: tiers it called 70-90 % sure were right only 44 % of the time on unseen Pokemon.)

Rule written BEFORE the first result (1 Dec 2026): on official Pokemon it never saw (5 folds by evolution family), the
model's rank correlation with Smogon's tier must be at least 0.05 higher than the battle strength's alone; otherwise the
tier list stays as it is.

    python scripts/tier_model.py test SIM.json POOLS_OFFICIAL.json         # SIM.json = sim_analyze.py --json
    python scripts/tier_model.py site SIM.json POOLS_OFFICIAL.json         # -> site/battle_balance.json singles tiers
"""
import argparse
import json
import sys
from collections import Counter

import numpy as np

import moveset_data as md
import set_predictor as sp
import set_parts2 as sp2
import team_model as tm
from dexlib import ROOT

TIERS = ["ZU", "PU", "NU", "RU", "UU", "OU", "Ubers"]          # rank 1 .. 7
RANK = {t: i + 1 for i, t in enumerate(TIERS)}
TYPES = md.TYPES


def features(info, strength, se):
    """one Pokemon: battle strength + what it is (no name)"""
    m = sp.mon_feats(info["stats"], info["types"])
    w = tm.weakness(info["types"])
    R = sp2.ratings()["abilities"]
    rt = [R[a]["rating"] for a in info["abilities"] if a in R]
    mi = tm.mon_info(info["stats"], info["types"], info["abilities"], info["learn"])
    ref = tm.ref_moves()
    stab = [sm for n in info["learn"] for sm in [ref.get(n) or {}] if sm.get("type") in info["types"] and sm.get("category") in ("Physical", "Special")]
    best_stab = max([float(sm.get("power") or 0) * (m["phys"] if sm["category"] == "Physical" else 1 - m["phys"]) for sm in stab] or [0])
    return [strength, se, m["hp"], m["atk"], m["def"], m["spa"], m["spd"], m["spe"], m["bst"], m["phys"], m["bulk"], m["off"],
            float((w >= 2).sum()), float((w >= 4).sum()), float((w <= 0.5).sum()), float((w == 0).sum()), float(len(info["types"])),
            max(rt) if rt else np.nan, best_stab, float((mi["cover"] >= 2).sum()),
            *[mi["roles"][k] for k in ("recovery", "setup", "priority", "rocks", "spikes", "removal", "pivot", "trickroom", "wish", "knock", "burn", "para")],
            *[float(t in info["types"]) for t in TYPES]]


def official_rows(sim, pools_official):
    ref = md.load()
    dex = sp.pokedex()
    tier = {e["sid"]: e["tier"] for e in pools_official["singles"]}
    species = {e["sid"]: e["species"] for e in pools_official["singles"]}
    rows = []
    for x in sim["singles"]["table"]:
        sid = x["sid"]
        if sid not in tier or tier[sid] not in RANK:
            continue
        oi = sp.official_info(ref, dex, species[sid])
        if not oi:
            continue
        rows.append({"sid": sid, "family": tm.family(dex, species[sid]), "y": RANK[tier[sid]], "x": features(oi, x["strength"], x["se"]),
                     "strength": x["strength"]})
    return rows


def our_rows(sim):
    import yaml
    import dexlib
    species = {p.stem: yaml.safe_load(p.read_text(encoding="utf-8")) or {} for p in sorted(dexlib.SPECIES_DIR.glob("*.yaml"))}
    prevo = {e["into"]: sid for sid, d in species.items() for e in d.get("evolutions") or [] if isinstance(e, dict) and e.get("into") in species}
    out = []
    for x in sim["singles"]["table"]:
        sid = x["sid"]
        d = species.get(sid)
        if not d or not d.get("types") or dexlib.bst(d) is None:
            continue
        ab = d.get("abilities") or {}
        info = {"stats": d["base_stats"], "types": d["types"], "abilities": [ab.get(k) for k in ("primary", "secondary", "hidden") if isinstance(ab, dict) and ab.get(k)],
                "learn": set(sp.our_learnable(sid, species, prevo))}
        out.append({"sid": sid, "x": features(info, x["strength"], x["se"]), "strength": x["strength"], "se": x["se"]})
    return out


def fit(X, y):
    from sklearn.ensemble import HistGradientBoostingRegressor
    return HistGradientBoostingRegressor(max_iter=300, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=12, l2_regularization=1.0,
                                         random_state=0).fit(X, y)


def spearman(a, b):
    ra, rb = np.argsort(np.argsort(a)), np.argsort(np.argsort(b))
    return float(np.corrcoef(ra, rb)[0, 1])


def folds(off, seed):
    """5 folds by evolution family, so a Pokemon's relatives are never in training when it is tested"""
    fams = sorted({r["family"] for r in off})
    return dict(zip(fams, np.random.default_rng(seed).integers(0, 5, len(fams))))


def oof(off, fold, cols=slice(None)):
    """each official Pokemon's prediction from a model that never saw it or its family"""
    pred = np.zeros(len(off))
    for k in range(5):
        tr = [i for i, r in enumerate(off) if fold[r["family"]] != k]
        te = [i for i, r in enumerate(off) if fold[r["family"]] == k]
        m = fit(np.array([off[i]["x"] for i in tr])[:, cols], np.array([off[i]["y"] for i in tr]))
        pred[te] = m.predict(np.array([off[i]["x"] for i in te])[:, cols])
    return pred


NEIGH = 60          # how many official Pokemon with a similar predicted rank give the spread of the real tier


def tier_probs(p, ref_p, ref_y):
    """chance of each tier for a predicted rank p: how the real tiers of the official Pokemon with the nearest predictions
    (made without seeing them) fell around their prediction"""
    idx = np.argsort(np.abs(ref_p - p))[:NEIGH]
    v = np.clip(np.round(p + (ref_y[idx] - ref_p[idx])), 1, 7).astype(int)
    c = Counter(TIERS[i - 1] for i in v)
    return {t: c[t] / len(idx) for t in TIERS}


def likely(P, cover=0.8):
    """the middle tier (half the chance at or below it), its chance, and the narrowest run of neighbouring tiers around it
    that holds at least 80 %. The middle, not the most likely: the most likely pulls everyone into the tiers with the most
    official Pokemon (OU, ZU) and left UU empty, while the middle keeps the order of the predictions."""
    cum = np.cumsum([P[t] for t in TIERS])
    top = TIERS[int(np.searchsorted(cum, 0.5 - 1e-9))]
    lo = hi = TIERS.index(top)
    while sum(P[TIERS[i]] for i in range(lo, hi + 1)) < cover - 1e-9:
        down = P[TIERS[lo - 1]] if lo > 0 else -1
        up = P[TIERS[hi + 1]] if hi < 6 else -1
        if up >= down:
            hi += 1
        else:
            lo -= 1
    return top, P[top], TIERS[lo], TIERS[hi]


def cmd_test(args):
    sim = json.load(open(args.sim))
    off = official_rows(sim, json.load(open(args.pools)))
    y = np.array([r["y"] for r in off])
    res = Counter()
    first = None
    for seed in range(3):                      # three different fold splits, so one lucky split does not decide
        fold = folds(off, seed)
        pred = oof(off, fold)
        pred_f = oof(off, fold, slice(2, None))   # without the battle strength
        if first is None:
            first = (fold, pred)
        res["model"] += spearman(pred, y) / 3
        res["no_battle"] += spearman(pred_f, y) / 3
        res["battle_only"] += spearman(np.array([r["strength"] for r in off]), y) / 3
        res["exact"] += float(np.mean(np.clip(np.round(pred), 1, 7) == y)) / 3
        res["within1"] += float(np.mean(np.abs(np.clip(np.round(pred), 1, 7) - y) <= 1)) / 3
    print("%d official Pokemon with a Smogon tier (%s)" % (len(off), dict(Counter(TIERS[r["y"] - 1] for r in off))))
    print("rank correlation with Smogon's tier on unseen Pokemon: model %.3f, battle strength alone %.3f, model without battles %.3f" % (
        res["model"], res["battle_only"], res["no_battle"]))
    print("model's tier exactly right %.0f %%, within one tier %.0f %%" % (100 * res["exact"], 100 * res["within1"]))
    passed = res["model"] >= res["battle_only"] + 0.05
    print("Rule (model >= battle strength + 0.05): %s" % ("PASSED - use the model" if passed else "not passed - keep the battle strength tiers"))
    calibrate(off, *first)
    return passed


def calibrate(off, fold, pred):
    """Does the shown chance mean what it says? Each official Pokemon gets its tier chances from the OTHER folds only."""
    y = np.array([r["y"] for r in off])
    rows = []
    for i, r in enumerate(off):
        other = np.array([fold[q["family"]] != fold[r["family"]] for q in off])
        P = tier_probs(pred[i], pred[other], y[other])
        top, p, lo, hi = likely(P)
        truth = TIERS[y[i] - 1]
        rows.append((p, top == truth, TIERS.index(lo) <= y[i] - 1 <= TIERS.index(hi), TIERS.index(hi) - TIERS.index(lo) + 1))
    print("Shown chance vs reality on %d unseen official Pokemon:" % len(rows))
    for lo_, hi_ in ((0.0, 0.35), (0.35, 0.5), (0.5, 1.01)):
        g = [q for q in rows if lo_ <= q[0] < hi_]
        if g:
            print("  shown %2.0f-%3.0f %%: %3d Pokemon, said %2.0f %% on average, right %2.0f %%" % (
                100 * lo_, min(100, 100 * hi_), len(g), 100 * np.mean([q[0] for q in g]), 100 * np.mean([q[1] for q in g])))
    print("  the 80 %% range held the real tier for %.0f %% (on average %.1f tiers wide)" % (
        100 * np.mean([q[2] for q in rows]), np.mean([q[3] for q in rows])))


def tier_of(v):
    return TIERS[int(np.clip(np.round(v), 1, 7)) - 1]


def cmd_site(args):
    sim = json.load(open(args.sim))
    pools = json.load(open(args.pools))
    off = official_rows(sim, pools)
    ours = our_rows(sim)
    X = np.array([r["x"] for r in off])
    y = np.array([r["y"] for r in off])
    ref_p = np.mean([oof(off, folds(off, seed)) for seed in range(3)], axis=0)    # predictions made without seeing each one
    full = fit(X, y).predict(np.array([r["x"] for r in ours]))
    site = ROOT / "site" / "battle_balance.json"
    B = json.loads(site.read_text(encoding="utf-8"))
    K = B["kinds"]["singles"]
    by = {r["sid"]: i for i, r in enumerate(ours)}
    examples = {}
    for r in off:
        examples.setdefault(TIERS[r["y"] - 1], []).append(r)
    names = {e["sid"]: e["species"] for e in pools["singles"]}
    K["tiers"] = [{"tier": t, "from": RANK[t] - 0.5,
                   "say": "Smogon's " + t + (" or lower: there is nothing below ZU to learn from, so unevolved ones that would be below it land here too" if t == "ZU" else ""),
                   "official": [names.get(x["sid"], x["sid"][4:]) for x in sorted(examples.get(t, []), key=lambda r: -r["strength"])][:6],
                   "official_n": len(examples.get(t, []))}
                  for t in TIERS[::-1]]
    shown = Counter()
    for mm in K["mons"]:
        for k in ("t_or", "sure"):
            mm.pop(k, None)
        i = by.get(mm["sid"])
        if i is None:
            continue
        P = tier_probs(full[i], ref_p, y)
        top, p, lo, hi = likely(P)
        mm["t"] = top
        mm["rank"] = round(float(full[i]), 2)
        mm["chance"] = round(p, 2)
        mm["range"] = [lo, hi] if lo != hi else [top]
        shown[top] += 1
    K["tier_method"] = "model"
    K["tier_model"] = {"test": args.test_line or "", "neigh": NEIGH}
    site.write_text(json.dumps(B, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("tiers of ours:", dict(shown), "| mean chance %.0f %%" % (100 * np.mean([m["chance"] for m in K["mons"] if "chance" in m])))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["test", "site"])
    ap.add_argument("sim")
    ap.add_argument("pools")
    ap.add_argument("--test-line")
    args = ap.parse_args()
    {"test": cmd_test, "site": cmd_site}[args.cmd](args)


if __name__ == "__main__":
    main()
