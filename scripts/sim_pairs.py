#!/usr/bin/env python3
"""Pair synergy matrix (1 Dec 2026, Arvind: "Jeg mente mer synergi mellom spesifikke pokemon. Det bør jo være en matrise
tilgjengelig vi kan bruke?").

    python scripts/sim_pairs.py singles.jsonl [doubles.jsonl] [--site site/battle_balance.json]

Battles from scripts/sim/run.js with random teams of our fully evolved Pokemon only (pools_final.json, ~120), so every
pair is on a team together about a thousand times. One logistic regression explains who won with each Pokemon's own
strength AND one number for every pair on the same team ("synergy": how much more the two win together than their own
strengths say). The pair numbers are pulled towards 0 (ridge); how strongly is chosen on held-out battles, and the
held-out log-loss with and without the pairs says whether the matrix predicts anything at all. SE per pair from the
diagonal of the curvature. Effects in win-chance points (logit x 25).
"""
import argparse
import json
from itertools import combinations

import numpy as np
from scipy import sparse
from scipy.optimize import minimize


def load(path):
    rows = []
    for line in open(path, encoding="utf-8"):
        r = json.loads(line)
        if r.get("winner") in ("A", "B"):
            rows.append(r)
    return rows


def design(rows, ids, with_pairs):
    ix = {s: i for i, s in enumerate(ids)}
    n = len(ids)
    pair_ix = {}
    if with_pairs:
        for a, b in combinations(range(n), 2):
            pair_ix[(a, b)] = len(pair_ix)
    cols = n + len(pair_ix) + 1
    data, ri, ci = [], [], []
    for i, r in enumerate(rows):
        for side, sign in (("a", 1.0), ("b", -1.0)):
            mem = sorted({ix[k.split("#")[0]] for k in r[side] if k.split("#")[0] in ix})
            for m in mem:
                data.append(sign); ri.append(i); ci.append(m)
            if with_pairs:
                for a, b in combinations(mem, 2):
                    data.append(sign); ri.append(i); ci.append(n + pair_ix[(a, b)])
        data.append(1.0); ri.append(i); ci.append(cols - 1)
    X = sparse.csr_matrix((data, (ri, ci)), shape=(len(rows), cols))
    y = np.array([r["winner"] == "A" for r in rows], float)
    return X, y, pair_ix


def fit(X, y, reg):
    def f(w):
        z = X @ w
        p = 1 / (1 + np.exp(-z))
        loss = np.sum(np.logaddexp(0, z) - y * z) + 0.5 * np.sum(reg * w * w)
        g = X.T @ (p - y) + reg * w
        return loss, g
    res = minimize(f, np.zeros(X.shape[1]), jac=True, method="L-BFGS-B", options={"maxiter": 3000})
    return res.x


def logloss(X, y, w):
    z = X @ w
    return float(np.mean(np.logaddexp(0, z) - y * z))


def members(rows, ids):
    """two sparse 0/1 matrices (battles x Pokemon): who was on side A, who on side B"""
    ix = {s: i for i, s in enumerate(ids)}
    mats = []
    for side in ("a", "b"):
        ri, ci = [], []
        for i, r in enumerate(rows):
            for m in {ix[k.split("#")[0]] for k in r[side] if k.split("#")[0] in ix}:
                ri.append(i); ci.append(m)
        mats.append(sparse.csr_matrix((np.ones(len(ri)), (ri, ci)), shape=(len(rows), len(ids))))
    return mats


def fit_lowrank(MA, MB, y, k, lam_main=1.0, lam_u=30.0, seed=1):
    """own strengths + synergy(i, j) = u_i . u_j (k hidden 'role' numbers per Pokemon): far fewer numbers than one per pair,
    so patterns shared by many pairs (two that cover each other's weaknesses, two that both need the same thing) can show"""
    n = MA.shape[1]
    rng = np.random.default_rng(seed)
    Xm = (MA - MB).tocsr()

    def unpack(w):
        return w[:n], w[n:n + n * k].reshape(n, k), w[-1]

    def pairsum(M, U):
        S = M @ U
        return 0.5 * (np.sum(S * S, 1) - M @ np.sum(U * U, 1)), S

    def f(w):
        b, U, c = unpack(w)
        pa, SA = pairsum(MA, U)
        pb, SB = pairsum(MB, U)
        z = Xm @ b + pa - pb + c
        p = 1 / (1 + np.exp(-z))
        r = p - y
        loss = np.sum(np.logaddexp(0, z) - y * z) + 0.5 * lam_main * np.sum(b * b) + 0.5 * lam_u * np.sum(U * U)
        gb = Xm.T @ r + lam_main * b
        gU = (MA.T @ (r[:, None] * SA) - (MA.T @ r)[:, None] * U) - (MB.T @ (r[:, None] * SB) - (MB.T @ r)[:, None] * U) + lam_u * U
        return loss, np.r_[gb, gU.ravel(), np.sum(r)]
    w0 = np.r_[np.zeros(n), 0.01 * rng.standard_normal(n * k), 0.0]
    res = minimize(f, w0, jac=True, method="L-BFGS-B", options={"maxiter": 4000})
    return res.x, (lambda w: unpack(w))


def lowrank_check(rows, ids, test, lam_main=1.0):
    """held-out log-loss of the hidden-role model for a few sizes; returns the best and its full fit"""
    MA, MB = members(rows, ids)
    y = np.array([r["winner"] == "A" for r in rows], float)
    tr, te = ~test, test
    out = {}
    for k in (1, 2, 3, 4):
        for lam_u in (10.0, 30.0, 100.0):
            w, unpack = fit_lowrank(MA[tr], MB[tr], y[tr], k, lam_main, lam_u)
            b, U, c = unpack(w)
            S_a, S_b = MA[te] @ U, MB[te] @ U
            pa = 0.5 * (np.sum(S_a * S_a, 1) - MA[te] @ np.sum(U * U, 1))
            pb = 0.5 * (np.sum(S_b * S_b, 1) - MB[te] @ np.sum(U * U, 1))
            z = (MA[te] - MB[te]) @ b + pa - pb + c
            out[(k, lam_u)] = float(np.mean(np.logaddexp(0, z) - y[te] * z))
    best = min(out, key=out.get)
    w, unpack = fit_lowrank(MA, MB, y, best[0], lam_main, best[1])
    return best, out, unpack(w)


def analyse(rows, lam_main=1.0, lams=(10.0, 30.0, 100.0, 300.0)):
    ids = sorted({k.split("#")[0] for r in rows for k in r["a"] + r["b"]})
    n = len(ids)
    rng = np.random.default_rng(1)
    test = rng.random(len(rows)) < 0.2
    Xa, y, pair_ix = design(rows, ids, True)
    Xm, _, _ = design(rows, ids, False)
    tr, te = ~test, test
    # main effects only, as the baseline
    wm = fit(Xm[tr], y[tr], np.r_[np.full(n, lam_main), 0])
    base = logloss(Xm[te], y[te], wm)
    scores = {}
    for lam in lams:
        reg = np.r_[np.full(n, lam_main), np.full(len(pair_ix), lam), 0]
        w = fit(Xa[tr], y[tr], reg)
        scores[lam] = logloss(Xa[te], y[te], w)
    best = min(scores, key=scores.get)
    reg = np.r_[np.full(n, lam_main), np.full(len(pair_ix), best), 0]
    w = fit(Xa, y, reg)                                   # the final fit on every battle
    z = Xa @ w
    p = 1 / (1 + np.exp(-z))
    curv = np.asarray(Xa.multiply(Xa).T @ (p * (1 - p))).ravel() + reg
    se = 1 / np.sqrt(curv)
    counts = np.asarray(abs(Xa).sum(axis=0)).ravel()
    gam, gse, gn = w[n:n + len(pair_ix)], se[n:n + len(pair_ix)], counts[n:n + len(pair_ix)]
    return {"ids": ids, "strength": [round(float(v), 4) for v in w[:n]], "lambda": best, "heldout_logloss_main": round(base, 5),
            "heldout_logloss_pairs": {str(k): round(v, 5) for k, v in scores.items()},
            "pairs_help": scores[best] < base, "battles": len(rows),
            "pair": [round(float(v) * 25, 2) for v in gam], "pair_se": [round(float(v) * 25, 2) for v in gse], "pair_n": [int(v) for v in gn]}


def fit_matrix(ids, pool, coefs, doubles):
    """how well two fit, from the team effects that WERE measured (scripts/sim_synergy.py, win points per unit): for a
    pair, every measured team column of {A, B} minus the same for A alone and B alone (overlapping coverage, a weakness
    both share, a weather setter with a user, Trick Room with a slow partner), times its measured effect. Each Pokemon
    with its most likely set. Same order as the measured pairs (itertools.combinations of ids)."""
    import sim_synergy as sy
    sets = {p["sid"]: max(p["sets"], key=lambda s: s.get("chance", 0)) for p in pool}
    facts = sy.species_facts(pool)
    moves = sy.move_table()
    alone = {i: sy.team_features([(i, sets[i])], facts, moves, doubles) for i in ids if i in sets}
    out = []
    for a, b in combinations(ids, 2):
        if a not in alone or b not in alone:
            out.append(0.0)
            continue
        both = sy.team_features([(a, sets[a]), (b, sets[b])], facts, moves, doubles)
        out.append(sum(c * (both[k] - alone[a][k] - alone[b][k]) for k, c in coefs.items()))
    # compared with an average partner: almost every pair overlaps a little in coverage, so the raw numbers are nearly all
    # below 0; what helps team building is better or worse than usual
    mean = float(np.mean(out)) if out else 0.0
    return [round(v - mean, 2) for v in out]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--site")
    ap.add_argument("--pools", help="pools_final.json: the sets, for the 'fits together' matrix from the measured team effects (needs --site with synergy)")
    args = ap.parse_args()
    out = {}
    site = json.load(open(args.site, encoding="utf-8")) if args.site else None
    pools = json.load(open(args.pools, encoding="utf-8")) if args.pools else None
    for path in args.files:
        rows = load(path)
        kind = rows[0]["kind"]
        res = analyse(rows)
        if pools and site and (site["kinds"].get(kind) or {}).get("synergy"):
            coefs = {x["feature"]: x["points"] for x in site["kinds"][kind]["synergy"] if abs(x["z"]) >= 1.96}
            res["fit"] = fit_matrix(res["ids"], pools[kind], coefs, kind == "doubles")
            res["fit_from"] = sorted(coefs)
        out[kind] = res
        ids, g, s = res["ids"], np.array(res["pair"]), np.array(res["pair_se"])
        pairs = list(combinations(ids, 2))
        order = np.argsort(-g)
        print("== %s: %d battles, %d Pokemon, %d pairs (median %d together); ridge %g" % (kind, res["battles"], len(ids), len(pairs), int(np.median(res["pair_n"])), res["lambda"]))
        print("   held-out log-loss: own strength only %.5f, with pairs %s -> pairs %s" % (res["heldout_logloss_main"], res["heldout_logloss_pairs"], "HELP" if res["pairs_help"] else "do not help"))
        sure = np.abs(g) > 1.96 * s
        print("   pairs sure (|synergy| > 1.96 SE): %d of %d (%.1f %%; by chance alone ~5 %%)" % (sure.sum(), len(g), 100 * sure.mean()))
        print("   best:", ", ".join("%s+%s %+.1f" % (pairs[i][0], pairs[i][1], g[i]) for i in order[:10]))
        print("   worst:", ", ".join("%s+%s %+.1f" % (pairs[i][0], pairs[i][1], g[i]) for i in order[-6:]))
    if args.site:
        for kind, res in out.items():
            site["kinds"].setdefault(kind, {})["pairs"] = res
            if res.get("fit"):
                f = np.array(res["fit"])
                pairs = list(combinations(res["ids"], 2))
                o = np.argsort(-f)
                print("   %s fits best (from measured team effects %s): %s" % (kind, ", ".join(res["fit_from"]), ", ".join("%s+%s %+.1f" % (pairs[i][0], pairs[i][1], f[i]) for i in o[:8])))
        json.dump(site, open(args.site, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        print("added to", args.site)


if __name__ == "__main__":
    main()
