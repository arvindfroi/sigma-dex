#!/usr/bin/env python3
"""Learnset predictor: which moves a Pokemon should be able to learn at all (level-up, TM, tutor or egg), learned from
every official Pokemon's learnset in Origin HeartGold. The set predictor (set_predictor.py) only knows the moves players
pick for battle; this one guesses the whole movepool.

    python scripts/learnset_predictor.py test     # train on 4/5 of the evolution lines, test on the rest (5 times)
    python scripts/learnset_predictor.py train    # train on all -> .cache/learnset_model.npz
    python scripts/learnset_predictor.py show leafaxer   # our Pokemon: the moves it most likely should learn

Arvind, 30 Nov 2026: "hvis det tar så kort tid så trener vi også en til å predicte hele movesets bedre og ikke bare de som en
pokemon bruker i kampen".

The model is a logistic regression over every (Pokemon, move) pair (about 870 000 pairs). Besides what the move is (type,
category, power, flags such as punch/bite/sound) and what the Pokemon is (stats, stage, legendary), it learns
- how common each move is in learnsets (Protect, Rest ... nearly everyone);
- which move types each Pokemon type learns (Water Pokemon learn Ice moves) - a weight for every pair of types;
- which moves each Pokemon type and each egg group learns (Field Pokemon learn Dig);
- which move flags each egg group gets (Human-Like learns punches).
The test keeps whole evolution lines out, so the model never saw the line it is tested on.

Result (30 Nov 2026, all 1025 official Pokemon, share of the real learnset found in the top-K guesses):
    model alone 58.5 %, most common moves 47.5 %, copy the 5 most similar Pokemon (stats + types) 60.8 %,
    15 most similar weighted 62.3 %, model + 15 similar 63.3 %.
So the learned model alone does not beat "copy similar Pokemon" (what moveset_fill.py does, with more clues), and the
blend adds about 2.5 points. Not wired into moveset_fill.py.
Superseded 1 Dec 2026 by scripts/learnset_model2.py (trees with many more variables: 67.0 % / 75.0 % on the group's).
"""
import argparse
import json
import sys
from collections import defaultdict

import numpy as np

import moveset_data as md
from dexlib import ROOT

TYPES = md.TYPES
FLAGS = ["contact", "punch", "bite", "sound", "slicing", "wind", "dance", "powder", "bullet", "pulse"]
MODEL = ROOT / ".cache" / "learnset_model.npz"


def data():
    ref = md.load()
    species = {n: s for n, s in ref["species"].items() if s.get("obtainable", True) and s.get("stats") and s.get("types")}
    moves = sorted(m for m, v in ref["moves"].items() if v.get("type") in TYPES)
    egg = sorted({g for s in species.values() for g in (s.get("egg_groups") or [])})
    return ref, species, moves, egg


def learned(s):
    out = {m for _, m in s.get("level_up") or []}
    for k in ("tm_hm", "tutor", "egg"):
        out.update(s.get(k) or [])
    return out


def build(ref, species, moves, egg, names):
    """dense features + index arrays for the gathered weights, one row per (Pokemon, move)"""
    mi = {m: i for i, m in enumerate(moves)}
    M = len(moves)
    mv = [ref["moves"][m] for m in moves]
    mtype = np.array([TYPES.index(v["type"]) for v in mv])
    cat = np.array([{"Physical": 0, "Special": 1}.get(v.get("category"), 2) for v in mv])
    power = np.array([min(float(v.get("power") or 0), 150) / 100 for v in mv])
    acc = np.array([min(float(v.get("accuracy") or 100), 100) / 100 for v in mv])
    status = (cat == 2).astype(float)
    flags = np.array([[float(f in (v.get("flags") or [])) for f in FLAGS] for v in mv])
    tm = np.array([float(bool(v.get("tm"))) for v in mv])
    rows = defaultdict(list)
    for name in names:
        s = species[name]
        st = s["stats"]
        g = lambda k: float(st.get(k) or 0) / 100
        atk, spa = g("attack"), g("sp_attack")
        phys = atk / max(0.01, atk + spa)
        bst = float(s.get("bst") or 0) / 600
        stab = np.isin(mtype, [TYPES.index(t) for t in s["types"]]).astype(float)
        fit = np.where(cat == 0, phys - 0.5, np.where(cat == 1, 0.5 - phys, 0))
        stage = float(s.get("stage") or 0)
        leg = float(bool(s.get("legendary")))
        dense = np.stack([np.ones(M), stab, fit, power, power * bst, power * stage, power * leg, status, status * bst, acc, tm,
                          stab * power, np.full(M, bst), np.full(M, stage), np.full(M, leg), fit * power], 1)
        rows["X"].append(dense)
        have = learned(s)
        rows["y"].append(np.array([float(m in have) for m in moves]))
        rows["move"].append(np.arange(M))
        t = [TYPES.index(x) for x in s["types"]]
        rows["t1"].append(np.full(M, t[0]))
        rows["t2"].append(np.full(M, t[1] if len(t) > 1 else t[0]))
        e = [egg.index(x) for x in (s.get("egg_groups") or []) if x in egg] or [-1]
        rows["e1"].append(np.full(M, e[0]))
        rows["e2"].append(np.full(M, e[1] if len(e) > 1 else e[0]))
        rows["mtype"].append(mtype)
        rows["flags"].append(flags)
    return {k: np.concatenate(v) for k, v in rows.items()}


def fit(D, n_moves, n_egg, steps=700, lr=0.05, lam=1e-4):
    X, y = D["X"].astype(np.float32), D["y"]
    sw = D.get("w", np.ones(len(y)))
    nf = X.shape[1]
    P = {"b": np.zeros(nf), "move": np.zeros(n_moves), "tt": np.zeros((18, 18)), "mt": np.zeros((n_moves, 18)),
         "me": np.zeros((n_moves, n_egg + 1)), "ef": np.zeros((n_egg + 1, len(FLAGS)))}
    S = {k: [np.zeros_like(v), np.zeros_like(v)] for k, v in P.items()}
    t1, t2, e1, e2, mv, mty, fl = D["t1"], D["t2"], D["e1"], D["e2"], D["move"], D["mtype"], D["flags"]
    same2 = (t1 != t2).astype(float)
    e2w = (e1 != e2).astype(float)
    n = len(y)
    for t in range(1, steps + 1):
        z = X @ P["b"] + P["move"][mv] + P["tt"][t1, mty] + same2 * P["tt"][t2, mty] + P["mt"][mv, t1] + same2 * P["mt"][mv, t2] \
            + P["me"][mv, e1] + e2w * P["me"][mv, e2] + (fl * P["ef"][e1]).sum(1)
        p = 1 / (1 + np.exp(-z))
        r = (p - y) * sw / sw.sum()
        G = {"b": X.T @ r, "move": np.bincount(mv, r, n_moves), "tt": np.zeros((18, 18)), "mt": np.zeros((n_moves, 18)),
             "me": np.zeros((n_moves, n_egg + 1)), "ef": np.zeros((n_egg + 1, len(FLAGS)))}
        np.add.at(G["tt"], (t1, mty), r)
        np.add.at(G["tt"], (t2, mty), r * same2)
        np.add.at(G["mt"], (mv, t1), r)
        np.add.at(G["mt"], (mv, t2), r * same2)
        np.add.at(G["me"], (mv, e1), r)
        np.add.at(G["me"], (mv, e2), r * e2w)
        np.add.at(G["ef"], e1, fl * r[:, None])
        for k in P:
            g = G[k] + lam * P[k] * (10 if k in ("mt", "me") else 1)
            m_, v_ = S[k]
            m_ *= 0.9
            m_ += 0.1 * g
            v_ *= 0.999
            v_ += 0.001 * g * g
            P[k] -= lr * (m_ / (1 - 0.9 ** t)) / (np.sqrt(v_ / (1 - 0.999 ** t)) + 1e-8)
    return P


def score(P, D):
    t1, t2, e1, e2, mv, mty, fl = D["t1"], D["t2"], D["e1"], D["e2"], D["move"], D["mtype"], D["flags"]
    same2 = (t1 != t2).astype(float)
    e2w = (e1 != e2).astype(float)
    return D["X"] @ P["b"] + P["move"][mv] + P["tt"][t1, mty] + same2 * P["tt"][t2, mty] + P["mt"][mv, t1] + same2 * P["mt"][mv, t2] \
        + P["me"][mv, e1] + e2w * P["me"][mv, e2] + (fl * P["ef"][e1]).sum(1)


EGG_NAMES = {"human_like": "Human-Like", "water_1": "Water 1", "water_2": "Water 2", "water_3": "Water 3", "amorphous": "Amorphous",
             "undiscovered": "Undiscovered", "field": "Field", "monster": "Monster", "bug": "Bug", "flying": "Flying", "fairy": "Fairy",
             "grass": "Grass", "mineral": "Mineral", "dragon": "Dragon", "ditto": "Ditto"}


def ours(ref):
    """our species as the model sees official ones; `group` = the learnsets the group made or changed (data/claude_moves.json)"""
    import yaml
    import dexlib
    cm = json.loads((dexlib.ROOT / "data" / "claude_moves.json").read_text(encoding="utf-8"))
    leg = yaml.safe_load((dexlib.ROOT / "data" / "legendaries.yaml").read_text(encoding="utf-8")) or {}
    legs = set(leg.get("legendary") or []) | set(leg.get("mythical") or [])
    data = {sid: yaml.safe_load((dexlib.SPECIES_DIR / (sid + ".yaml")).read_text(encoding="utf-8")) for sid in
            (p.stem for p in dexlib.SPECIES_DIR.glob("*.yaml"))}
    prevo = {}
    for sid, d in data.items():
        for e in d.get("evolutions") or []:
            if isinstance(e, dict) and e.get("into") in data:
                prevo[e["into"]] = sid
    out = {}
    for sid, d in data.items():
        st = d.get("base_stats") or {}
        if not d.get("types") or dexlib.bst(d) is None:
            continue
        ls = d.get("learnset") or {}
        stage, x = 0, sid
        while x in prevo:
            stage, x = stage + 1, prevo[x]
        root = x
        rec = cm.get(sid)
        group = rec is None or dexlib.group_edited(sid, d, cm) or bool((rec or {}).get("_group"))
        out["our:" + sid] = {"stats": st, "types": d["types"], "egg_groups": [EGG_NAMES.get(e, str(e).title()) for e in d.get("egg_groups") or []],
                             "bst": dexlib.bst(d), "stage": stage, "legendary": sid in legs, "root": "our:" + root,
                             "level_up": [[e.get("level"), e.get("move")] for e in ls.get("level_up") or [] if isinstance(e, dict)],
                             "tm_hm": ls.get("tm_hm") or [], "tutor": ls.get("tutor") or [], "egg": ls.get("egg") or [],
                             "group": group, "n": sum(len(ls.get(k) or []) for k in ("level_up", "tm_hm", "tutor", "egg"))}
    return out


def cmd_test_ours(args):
    """How well it guesses the learnsets the group made, trained on official only vs official + the group's other lines."""
    ref, species, moves, egg = data()
    mine = {k: v for k, v in ours(ref).items() if v["group"] and v["n"] >= 15}
    species.update(mine)
    lines = sorted({v["root"] for v in mine.values()})
    rng = np.random.default_rng(1)
    fold_of = dict(zip(lines, rng.integers(0, 5, len(lines))))
    off = sorted(n for n in species if not n.startswith("our:"))
    M = len(moves)
    res = defaultdict(list)
    for k in range(5):
        te = [n for n, v in mine.items() if fold_of[v["root"]] == k]
        tr_ours = [n for n, v in mine.items() if fold_of[v["root"]] != k]
        Dte = build(ref, species, moves, egg, te)
        Y = Dte["y"].reshape(len(te), M)
        for label, names in (("official only", off), ("official + the group's lines (x3 weight)", off + tr_ours)):
            D = build(ref, species, moves, egg, names)
            D["w"] = np.concatenate([np.full(M, 3.0 if n.startswith("our:") else 1.0) for n in names])
            P = fit(D, M, len(egg))
            sc = score(P, Dte).reshape(len(te), M)
            for i in range(len(te)):
                want = Y[i] > 0
                K = int(want.sum())
                if K >= 5:
                    res[label].append(want[np.argsort(-sc[i])[:K]].mean())
        print("fold %d done (%d of our Pokemon)" % (k + 1, len(te)), file=sys.stderr)
    print("Share of the group's own learnsets found in the top-K guesses, lines never seen:")
    for label, v in res.items():
        print("  %-44s %.1f %%  (%d Pokemon)" % (label, 100 * np.mean(v), len(v)))


def cmd_test(args):
    ref, species, moves, egg = data()
    names = sorted(species)
    lines = sorted({species[n].get("root") or n for n in names})
    rng = np.random.default_rng(0)
    fold_of = dict(zip(lines, rng.integers(0, 5, len(lines))))
    M = len(moves)
    res = defaultdict(list)
    for k in range(5):
        tr = [n for n in names if fold_of[species[n].get("root") or n] != k]
        te = [n for n in names if fold_of[species[n].get("root") or n] == k]
        Dtr, Dte = build(ref, species, moves, egg, tr), build(ref, species, moves, egg, te)
        P = fit(Dtr, M, len(egg))
        sc = score(P, Dte).reshape(len(te), M)
        Y = Dte["y"].reshape(len(te), M)
        # baselines: how common a move is in the training learnsets; and the 5 most similar training Pokemon (stats + types),
        # each move scored by how many of them learn it (the "copy a similar official Pokemon" idea of moveset_fill.py)
        pop = build(ref, species, moves, egg, tr)["y"].reshape(len(tr), M)
        common = pop.mean(0)
        feat = lambda n: np.concatenate([[species[n]["stats"].get(x, 0) / 100 for x in ("hp", "attack", "defense", "sp_attack", "sp_defense", "speed")],
                                         [2.0 * (t in species[n]["types"]) for t in TYPES]])
        Ftr = np.array([feat(n) for n in tr])
        for i, n in enumerate(te):
            want = Y[i] > 0
            K = int(want.sum())
            if K < 5:
                continue
            d = ((Ftr - feat(n)) ** 2).sum(1)
            order = np.argsort(d)
            near = pop[order[:5]].mean(0) + 1e-3 * common
            w = np.exp(-d[order[:15]] / max(1e-6, d[order[:15]].mean()))
            near15 = (pop[order[:15]] * w[:, None]).sum(0) / w.sum() + 1e-3 * common
            prob = 1 / (1 + np.exp(-sc[i]))
            for label, s in (("model", sc[i]), ("most common moves", common), ("5 most similar Pokemon", near),
                             ("15 similar, weighted", near15), ("model + 15 similar", 0.5 * prob + 0.5 * near15),
                             ("model + 5 similar", 0.5 * prob + 0.5 * near)):
                top = np.argsort(-s)[:K]
                res[label].append(want[top].mean())
        print("fold %d done (%d Pokemon tested)" % (k + 1, len(te)), file=sys.stderr)
    print("Share of a Pokemon's real learnset found in its top-K guesses (K = its real number of moves), lines never seen:")
    for label, v in res.items():
        print("  %-24s %.1f %%  (%d Pokemon)" % (label, 100 * np.mean(v), len(v)))


def cmd_train(args):
    ref, species, moves, egg = data()
    D = build(ref, species, moves, egg, sorted(species))
    P = fit(D, len(moves), len(egg))
    MODEL.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(MODEL, moves=np.array(moves), egg=np.array(egg), **P)
    print("-> %s" % MODEL)


def cmd_show(args):
    import yaml
    import dexlib
    ref, species, moves, egg = data()
    z = np.load(MODEL)
    P = {k: z[k] for k in ("b", "move", "tt", "mt", "me", "ef")}
    for sid in args.species:
        d = yaml.safe_load((dexlib.SPECIES_DIR / (sid + ".yaml")).read_text(encoding="utf-8"))
        stats = d.get("base_stats") or {}
        fake = {"stats": stats, "types": d.get("types") or [], "egg_groups": [{"human_like": "Human-Like", "water_1": "Water 1", "water_2": "Water 2",
                "water_3": "Water 3", "amorphous": "Amorphous", "undiscovered": "Undiscovered"}.get(e, str(e).title()) for e in d.get("egg_groups") or []],
                "bst": sum(v for v in stats.values() if isinstance(v, int)), "stage": 0, "legendary": False, "level_up": [], "tm_hm": [], "tutor": [], "egg": []}
        species["__ours"] = fake
        D = build(ref, species, moves, egg, ["__ours"])
        s = score(P, D)
        have = {e["move"] for e in ((d.get("learnset") or {}).get("level_up") or []) if isinstance(e, dict)}
        for k in ("tm_hm", "tutor", "egg"):
            have.update((d.get("learnset") or {}).get(k) or [])
        top = [moves[i] for i in np.argsort(-s)[:60]]
        print("== %s (%s): top 60 guesses, * = already in its learnset" % (d.get("name"), "/".join(d.get("types") or [])))
        print("  " + ", ".join(m + ("*" if m in have else "") for m in top))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("test")
    sub.add_parser("test-ours")
    sub.add_parser("train")
    sp = sub.add_parser("show")
    sp.add_argument("species", nargs="+")
    args = p.parse_args()
    {"test": cmd_test, "test-ours": cmd_test_ours, "train": cmd_train, "show": cmd_show}[args.cmd](args)


if __name__ == "__main__":
    main()
