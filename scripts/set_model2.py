#!/usr/bin/env python3
"""Set suggester v2, the moves part (1 Dec 2026, Arvind: "set suggester og movepool creator må bli bedre og bedre ... vi bør
også ha med mye mer variabler"): which of its moves a Pokemon's sets use, learned from Smogon's Pokemon Champions usage
(the same data as scripts/set_predictor.py) by gradient boosted trees with many more variables.

    python scripts/set_model2.py test     # 5 folds by Pokemon, top-4 moves vs the real top 4 (set_predictor.py: 33 % / 47 %)
    python scripts/set_model2.py train    # -> data/engine/set_model2.pkl (set_predictor.py predict uses it when it is there)

Besides set_predictor's 46 move features: the Pokemon's six stats, types and abilities (and whether one powers the move),
the move's type, power, accuracy, priority and flags, and - what players really decide on - the move next to the rest of
its movepool: is it the strongest of its type for it, its strongest attack overall, how many attacks of that type and
side it has, how many setup / recovery / pivot moves, and how often the move is used by all other Pokemon (never its own).
"""
import argparse
import json
import pickle
import sys
from collections import Counter, defaultdict

import numpy as np

import learnset_model2 as lm2
import moveset_data as md
import set_predictor as sp
from dexlib import ROOT

MODEL = ROOT / "data" / "engine" / "set_model2.pkl"
TYPES = md.TYPES
FLAGS = ["contact", "punch", "bite", "sound", "slicing", "wind", "pulse", "bullet"]


def eff_power(m, mon):
    if m.get("category") not in ("Physical", "Special"):
        return 0.0
    pw = float(m.get("power") or 60)
    mh = m.get("multihit")
    if isinstance(mh, list):
        pw *= 3.1 if mh[1] >= 5 else mh[0]
    elif isinstance(mh, int):
        pw *= mh
    acc = m.get("accuracy") or 100
    acc = 100 if acc is True or acc > 100 else acc
    if m.get("recharge") or m.get("charge"):
        pw *= 0.5
    side = mon["phys"] if m["category"] == "Physical" else 1 - mon["phys"]
    return pw * acc / 100 * (1.5 if m.get("type") in mon["types"] else 1.0) * (0.4 + side)


def rows_for_mon(ref, learn, mon, abilities, prior):
    """one row per learnable move: set_predictor's features + the extra ones"""
    cover = sp.stab_cover(mon["types"])
    names = sorted(learn)
    infos = [ref["moves"][n] for n in names]
    pw = np.array([eff_power(m, mon) for m in infos])
    by_type = defaultdict(list)
    for i, m in enumerate(infos):
        if pw[i] > 0:
            by_type[(m["type"], m["category"])].append(pw[i])
    best_all = pw.max() if len(pw) else 1.0
    setup = sum(1 for m in infos if m.get("category") == "Status" and m.get("target") in ("self", "adjacentAllyOrSelf") and any((v or 0) > 0 for v in (m.get("boosts") or {}).values()))
    heal = sum(1 for n, m in zip(names, infos) if m.get("heal") or n in ("Rest", "Wish", "Strength Sap"))
    pivot = sum(1 for m in infos if m.get("switch"))
    n_att = int((pw > 0).sum())
    stats = [mon["hp"], mon["atk"], mon["def"], mon["spa"], mon["spd"], mon["spe"]]
    X = []
    for i, (n, m) in enumerate(zip(names, infos)):
        base = sp.move_vec(m, n, mon, cover)
        same = by_type.get((m.get("type"), m.get("category")), [])
        f = set(m.get("flags") or [])
        extra = [
            *stats, mon["bulk"], mon["phys"], *[float(t in mon["types"]) for t in TYPES],
            float(TYPES.index(m["type"])) if m.get("type") in TYPES else -1.0,
            float(m.get("power") or 0), float(101 if (m.get("accuracy") in (True, None)) else m.get("accuracy")), float(m.get("priority") or 0),
            *[float(x in f) for x in FLAGS],
            pw[i], pw[i] / max(best_all, 1e-6), float(pw[i] > 0 and pw[i] >= max(same or [0])), float(pw[i] > 0 and pw[i] >= best_all),
            float(len(same)), float(n_att), float(setup), float(heal), float(pivot), float(len(names)),
            lm2.ability_boost(abilities, m, mon["types"]),
            prior.get(n, 0.0),
        ]
        X.append(base + extra)
    return names, np.array(X, np.float32)


def collect(kind):
    """the training rows: every Champions Pokemon with enough sets, its learnable moves, how often each is used"""
    ref = md.load()
    dex = sp.pokedex()
    month, battles, used_formats, usage = sp.load_usage()
    names = sp.species_in(kind, usage, ref, dex)
    by_id = {sp.nid(m): m for m in ref["moves"]}
    out = []
    for name in names:
        u = usage[kind][name]
        total = u["n"]["n"]
        info = sp.official_info(ref, dex, name)
        used = {by_id[k]: x / total for k, x in u["Moves"].items() if k in by_id}
        out.append({"name": name, "info": info, "used": used})
    return ref, out


def priors_from(items):
    """how often each move is used, over the given Pokemon (that can learn it), as (sum, count) so one can be left out"""
    s, c = Counter(), Counter()
    for it in items:
        for mv in it["info"]["learn"]:
            c[mv] += 1
            s[mv] += min(1.0, it["used"].get(mv, 0.0))
    return s, c


def build(ref, items, prior_of):
    X, y, g = [], [], []
    for gi, it in enumerate(items):
        info = it["info"]
        mon = sp.mon_feats(info["stats"], info["types"])
        names, Xm = rows_for_mon(ref, info["learn"], mon, info.get("abilities") or [], prior_of(it))
        X.append(Xm)
        y += [min(1.0, it["used"].get(n, 0.0)) for n in names]
        g += [gi] * len(names)
    return np.vstack(X), np.array(y, np.float32), np.array(g)


def leave_one_out(s, c):
    """the prior for a training Pokemon: the usage sums without its own sets"""
    def prior_of(it):
        out = {}
        for mv in it["info"]["learn"]:
            own = min(1.0, it["used"].get(mv, 0.0))
            n = c[mv] - 1
            out[mv] = (s[mv] - own) / n if n > 0 else 0.0
        return out
    return prior_of


def fixed(s, c):
    return lambda it: {mv: s[mv] / c[mv] for mv in it["info"]["learn"] if c[mv]}


def fit(X, y):
    from sklearn.ensemble import HistGradientBoostingRegressor
    reg = HistGradientBoostingRegressor(max_iter=500, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=30, l2_regularization=1.0,
                                        early_stopping=True, validation_fraction=0.1, n_iter_no_change=30, random_state=0)
    reg.fit(X, y)
    return reg


def cmd_test(args):
    for kind in ("singles", "doubles"):
        ref, items = collect(kind)
        rng = np.random.default_rng(0)                 # the same folds as set_predictor.py train
        fold = rng.integers(0, 5, len(items))
        hits = Counter()
        for k in range(5):
            tr = [it for i, it in enumerate(items) if fold[i] != k]
            te = [it for i, it in enumerate(items) if fold[i] == k]
            s_, c_ = priors_from(tr)
            Xtr, ytr, _ = build(ref, tr, leave_one_out(s_, c_))
            Xte, yte, gte = build(ref, te, fixed(s_, c_))
            model = fit(Xtr, ytr)
            sc = model.predict(Xte)
            for gi in range(len(te)):
                rows = np.nonzero(gte == gi)[0]
                real = set(rows[np.argsort(-yte[rows])[:4]])
                mine = rows[np.argsort(-sc[rows])[:4]]
                hits["model"] += len(real & set(mine))
                hits["used"] += int((yte[mine] >= 0.1).sum())
                hits["n"] += 4
            print("  %s fold %d: %.1f %%" % (kind, k + 1, 100 * hits["model"] / hits["n"]), file=sys.stderr)
        print("%s: top-4 moves right on unseen Pokemon %.1f %% (set_predictor.py: %s); its picks that players use (10 %%+): %.1f %%" % (
            kind, 100 * hits["model"] / hits["n"], "33 %" if kind == "singles" else "47 %", 100 * hits["used"] / hits["n"]))


def cmd_train(args):
    out = {}
    for kind in ("singles", "doubles"):
        ref, items = collect(kind)
        s_, c_ = priors_from(items)
        X, y, _ = build(ref, items, leave_one_out(s_, c_))
        out[kind] = {"model": fit(X, y), "prior_sum": dict(s_), "prior_count": dict(c_)}
    with open(MODEL, "wb") as f:
        pickle.dump(out, f)
    print("->", MODEL)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("test")
    sub.add_parser("train")
    args = ap.parse_args()
    {"test": cmd_test, "train": cmd_train}[args.cmd](args)


if __name__ == "__main__":
    main()
