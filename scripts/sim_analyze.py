#!/usr/bin/env python3
"""Which of our Pokemon win too much? Reads the battles of scripts/sim/run.js and fits every Pokemon's share in winning.

    python scripts/sim_analyze.py singles.jsonl [doubles.jsonl ...] [--json OUT.json]

Each battle is two random teams of six. A logistic regression explains who won from which Pokemon each side had (+1 on side
A, -1 on side B): a Pokemon's number ("strength", in log-odds) is how much it adds to its team's chance to win when
everything else is the same. 0 = average; +0.4 means a team with it beats an otherwise equal team about 60 % of the time.
Also shown: how often its team won (raw), how often it was still standing at the end, and how many battles it was in.
"Possibly too strong" = strength more than two standard deviations above the average of all, and sure of it (the
confidence interval does not cross that line); the same below for "possibly too weak".
"""
import argparse
import json
import math
from collections import Counter, defaultdict

import numpy as np


def species_facts():
    import yaml
    import dexlib
    bst, names = {}, {}
    for path in dexlib.SPECIES_DIR.glob("*.yaml"):
        d = yaml.safe_load(path.read_text(encoding="utf-8"))
        names[path.stem] = d.get("name") or path.stem
        if dexlib.bst(d) is not None:
            bst[path.stem] = dexlib.bst(d)
    return bst, names


BST, NAMES = species_facts()


def load(paths):
    rows = []
    for p in paths:
        with open(p, encoding="utf-8") as f:
            for line in f:
                r = json.loads(line)
                if r.get("winner") in ("A", "B"):
                    rows.append(r)
    return rows


def fit(rows, key=lambda k: k.split("#")[0], lam=1.0):
    names = sorted({key(k) for r in rows for k in r["a"] + r["b"]})
    ix = {n: i for i, n in enumerate(names)}
    n, m = len(rows), len(names)
    X = np.zeros((n, m))
    y = np.zeros(n)
    for i, r in enumerate(rows):
        for k in r["a"]:
            X[i, ix[key(k)]] += 1
        for k in r["b"]:
            X[i, ix[key(k)]] -= 1
        y[i] = r["winner"] == "A"
    X = np.hstack([X, np.ones((n, 1))])            # side A/B bias
    w = np.zeros(m + 1)
    for _ in range(60):                              # Newton steps with a small ridge
        p = 1 / (1 + np.exp(-X @ w))
        g = X.T @ (p - y) + lam * np.r_[w[:-1], 0]
        H = (X * (p * (1 - p))[:, None]).T @ X + lam * np.diag(np.r_[np.ones(m), 0])
        step = np.linalg.solve(H, g)
        w -= step
        if np.abs(step).max() < 1e-7:
            break
    se = np.sqrt(np.diag(np.linalg.inv(H)))
    return names, w[:-1], se[:-1], w[-1]


def table(rows):
    names, beta, se, bias = fit(rows)
    app, win, alive = Counter(), Counter(), Counter()
    for r in rows:
        for side, order, fainted in (("A", r.get("aorder"), r.get("af")), ("B", r.get("border"), r.get("bf"))):
            keys = r["a"] if side == "A" else r["b"]
            for k in keys:
                sid = k.split("#")[0]
                app[sid] += 1
                win[sid] += r["winner"] == side
        # who was standing at the end: the fainted flags follow the final order of species names
        for keys, order, fainted in ((r["a"], r.get("aorder"), r.get("af")), (r["b"], r.get("border"), r.get("bf"))):
            if order and fainted:
                standing = {nm for nm, f in zip(order, fainted) if not f}
                alive.update(k.split("#")[0] + "@" + nm for k in keys for nm in standing)
    mu, sd = beta.mean(), beta.std()
    # strength against its base stat total: everyone fights at the same level, so a high total wins more anyway; what
    # stands out is a Pokemon much stronger (or weaker) than Pokemon with the same total ("for its stats")
    bst = np.array([BST.get(n, np.nan) for n in names])
    ok = ~np.isnan(bst)
    a, b = np.polyfit(bst[ok], beta[ok], 1)
    resid = beta - (a * bst + b)
    rsd = np.nanstd(resid[ok])
    out = []
    for i, n in enumerate(names):
        flag = "too strong?" if beta[i] - 1.96 * se[i] > mu + 2 * sd else "too weak?" if beta[i] + 1.96 * se[i] < mu - 2 * sd else ""
        rflag = "" if np.isnan(resid[i]) else "strong for its stats" if resid[i] - 1.96 * se[i] > 2 * rsd else \
            "weak for its stats" if resid[i] + 1.96 * se[i] < -2 * rsd else ""
        out.append({"sid": n, "name": NAMES.get(n, n), "bst": None if np.isnan(bst[i]) else int(bst[i]), "strength": round(float(beta[i]), 3),
                    "se": round(float(se[i]), 3), "for_stats": None if np.isnan(resid[i]) else round(float(resid[i]), 3), "battles": app[n],
                    "team_won": round(win[n] / app[n], 3) if app[n] else None, "flag": flag, "stats_flag": rflag})
    return sorted(out, key=lambda x: -x["strength"]), {"battles": len(rows), "mean": float(mu), "sd": float(sd), "side_a_bias": float(bias),
                                                       "per_100_bst": float(a * 100), "resid_sd": float(rsd)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--json")
    args = ap.parse_args()
    rows = load(args.files)
    kinds = defaultdict(list)
    for r in rows:
        kinds[r["kind"]].append(r)
    result = {}
    for kind, rs in kinds.items():
        t, info = table(rs)
        result[kind] = {"info": info, "table": t}
        print("== %s: %d battles (ties left out), strength sd %.3f" % (kind, info["battles"], info["sd"]))
        print("   strongest:", ", ".join("%s %+.2f%s" % (x["sid"], x["strength"], " (" + x["flag"] + ")" if x["flag"] else "") for x in t[:15]))
        print("   weakest:  ", ", ".join("%s %+.2f%s" % (x["sid"], x["strength"], " (" + x["flag"] + ")" if x["flag"] else "") for x in t[-10:]))
        r = sorted([x for x in t if x["for_stats"] is not None], key=lambda x: -x["for_stats"])
        print("   +100 BST = %+.2f strength; strongest for their stats:" % info["per_100_bst"],
              ", ".join("%s (BST %d) %+.2f%s" % (x["name"], x["bst"], x["for_stats"], " *" if x["stats_flag"] else "") for x in r[:12]))
        print("   weakest for their stats:", ", ".join("%s (BST %d) %+.2f%s" % (x["name"], x["bst"], x["for_stats"], " *" if x["stats_flag"] else "") for x in r[-8:]))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(result, f, indent=1)


if __name__ == "__main__":
    main()
