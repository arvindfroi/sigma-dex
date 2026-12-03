#!/usr/bin/env python3
"""Learnset model v2 (1 Dec 2026, Arvind: "jeg vil ikke at vi tar inspirasjon de 3 nærmeste pokemon, men på alle
eksisterende pokemon. vi bør også ha med mye mer variabler"): which moves a Pokemon learns, learned from EVERY official
Pokemon (and the group's own learnsets), with many more variables, by gradient boosted trees (sklearn).

    python scripts/learnset_model2.py test        # 5 folds, whole evolution lines held out; compared with today's methods
    python scripts/learnset_model2.py test-ours   # how well it guesses the group's own learnsets (lines never seen)
    python scripts/learnset_model2.py train       # all official + the group's lines -> data/engine/learnset_model2.pkl
    python scripts/learnset_model2.py score sid.. # our Pokemon: P(learns) for every move

One row per (Pokemon, move). Variables:
- the Pokemon: its types, the six stats, BST, which attack side, egg groups, abilities (as what they do to moves),
  height, weight, colour, catch rate, stage in its line, line length, final stage, legendary, baby, genderless;
- the move: type, physical/special/status, power, accuracy, PP, priority, 16 flags (punch, bite, sound, slicing ...),
  stat changes for itself and the foe, healing, draining, recoil, status, weather, terrain, switching, multi-hit,
  self-KO, charge, recharge, target, a TM in Origin, a tutor in Origin;
- the two together: same type (STAB), the move on its better attack side, power on that side, the move hits a type
  the Pokemon is weak to (coverage), an ability that powers the move (Iron Fist and punches, Strong Jaw and bites ...);
- what ALL other Pokemon do (worked out without the Pokemon's own line): how many learn the move; how many of its
  types, egg groups, colour, abilities, stage learn it; how often its types learn moves of the move's type; and the
  share of every other Pokemon that learns it, weighted by how alike they are (stats, types, egg groups, size) -
  all Pokemon count, the alike ones more, none is copied.
The trees learn which of these matter and how they combine.
"""
import argparse
import json
import math
import pickle
import sys
from collections import defaultdict

import numpy as np

import learnset_predictor as lp
import moveset_data as md
from dexlib import ROOT

TYPES = md.TYPES
FLAGS = ["contact", "punch", "bite", "sound", "slicing", "wind", "dance", "powder", "bullet", "pulse", "heal", "reflectable",
         "snatch", "nonsky", "protect", "defrost"]
COLORS = ["Black", "Blue", "Brown", "Gray", "Green", "Pink", "Purple", "Red", "White", "Yellow"]
TARGETS = ["normal", "self", "allAdjacentFoes", "allAdjacent", "adjacentAlly", "adjacentAllyOrSelf", "any", "allySide", "foeSide", "all",
           "randomNormal", "scripted", "allies", "adjacentFoe"]
MODEL = ROOT / "data" / "engine" / "learnset_model2.pkl"


def ability_boost(abilities, m, types):
    """an ability of the Pokemon that powers or uses this move"""
    a = {x.lower().replace(" ", "") for x in abilities if x}
    f = set(m.get("flags") or [])
    t, cat, pw = m.get("type"), m.get("category"), m.get("power") or 0
    sb = m.get("self_boosts") or {}
    rules = [
        ("ironfist", "punch" in f), ("strongjaw", "bite" in f), ("megalauncher", "pulse" in f), ("sharpness", "slicing" in f),
        ("punkrock", "sound" in f), ("liquidvoice", "sound" in f), ("technician", 0 < pw <= 60), ("sheerforce", bool(m.get("secondary"))),
        ("serenegrace", bool(m.get("secondary"))), ("reckless", bool(m.get("recoil"))), ("rockhead", bool(m.get("recoil"))),
        ("skilllink", bool(m.get("multihit"))), ("toughclaws", "contact" in f), ("noguard", (m.get("accuracy") or 100) is not True and (m.get("accuracy") or 100) < 100),
        ("compoundeyes", (m.get("accuracy") or 100) is not True and (m.get("accuracy") or 100) < 100), ("hustle", cat == "Physical"),
        ("hugepower", cat == "Physical"), ("purepower", cat == "Physical"), ("guts", m.get("abbr") == "Facade"), ("toxicboost", m.get("abbr") == "Facade"),
        ("prankster", cat == "Status"), ("contrary", isinstance(sb, dict) and any((v or 0) < 0 for v in sb.values())),
        ("aerilate", t == "Normal" and cat != "Status"), ("pixilate", t == "Normal" and cat != "Status"), ("refrigerate", t == "Normal" and cat != "Status"),
        ("galvanize", t == "Normal" and cat != "Status"), ("drizzle", t in ("Water",) or m.get("abbr") in ("Thunder", "Hurricane")),
        ("drought", t == "Fire" or m.get("abbr") in ("Solar Beam", "Solar Blade", "Weather Ball")), ("swiftswim", m.get("weather") == "RainDance"),
        ("chlorophyll", m.get("weather") == "sunnyday"), ("sandrush", m.get("weather") == "Sandstorm"), ("slushrush", m.get("weather") in ("hail", "snow")),
        ("speedboost", m.get("abbr") in ("Protect", "Detect")), ("moxie", cat == "Physical"), ("adaptability", t in types and cat != "Status"),
        ("unburden", m.get("abbr") == "Acrobatics"), ("magicguard", bool(m.get("recoil")) or m.get("abbr") == "Life Orb"),
    ]
    return float(any(k in a and ok for k, ok in rules))


def species_table(ref, species):
    """per Pokemon: extra facts from Showdown's pokedex (height, weight, colour) next to what moveset_data gives"""
    import set_predictor as sp
    pdx = sp.pokedex()                       # Showdown's pokedex, fetched into .cache/sets when it is not there (GitHub)
    by_num = defaultdict(list)
    for k, e in pdx.items():
        by_num[e.get("num")].append(e)
    for n, s in species.items():
        if n.startswith("our:"):
            continue
        e = pdx.get(md._norm(n) if hasattr(md, "_norm") else "".join(c for c in n.lower() if c.isalnum()))
        if not e:
            cands = by_num.get(s.get("num")) or []
            e = cands[0] if cands else {}
        s.setdefault("height", e.get("heightm"))
        s.setdefault("weight", e.get("weightkg"))
        s.setdefault("color", e.get("color"))


def move_table(ref, moves):
    tms = {m for m, v in ref["moves"].items() if v.get("tm")}
    tutors = set()
    tut = ref.get("tutors") or {}
    if isinstance(tut, dict):
        tutors = set(tut.keys())
    elif isinstance(tut, list):
        tutors = {t.get("move") if isinstance(t, dict) else t for t in tut}
    rows = []
    for name in moves:
        m = ref["moves"][name]
        f = set(m.get("flags") or [])
        b = m.get("self_boosts") or m.get("boosts") if m.get("target") == "self" else m.get("self_boosts") or {}
        fb = m.get("foe_boosts") or (m.get("boosts") if m.get("target") != "self" else {}) or {}
        b = b if isinstance(b, dict) else {}
        fb = fb if isinstance(fb, dict) else {}
        acc = m.get("accuracy")
        rows.append([TYPES.index(m["type"]), {"Physical": 0, "Special": 1}.get(m.get("category"), 2), float(m.get("power") or 0),
                     101.0 if acc is True or acc is None else float(acc), float(m.get("pp") or 0), float(m.get("priority") or 0)]
                    + [float(x in f) for x in FLAGS]
                    + [float(sum(v for v in b.values() if v and v > 0)), float(sum(v for v in b.values() if v and v < 0)),
                       float(sum(v for v in fb.values() if v and v < 0)), float(bool(m.get("heal"))), float(bool(m.get("drain"))),
                       float(bool(m.get("recoil"))), float(bool(m.get("status"))), float(bool(m.get("volatile"))), float(bool(m.get("secondary"))),
                       float(bool(m.get("switch"))), float(bool(m.get("side"))), float(bool(m.get("weather"))), float(bool(m.get("terrain"))),
                       float(bool(m.get("multihit"))), float(bool(m.get("self_ko"))), float(bool(m.get("recharge"))), float(bool(m.get("charge"))),
                       float(bool(m.get("ohko"))), float(TARGETS.index(m.get("target")) if m.get("target") in TARGETS else len(TARGETS)),
                       float(name in tms), float(name in tutors)])
    return np.array(rows, np.float32)


MOVE_COLS = (["mtype", "mcat", "power", "accuracy", "pp", "priority"] + ["flag_" + f for f in FLAGS] +
             ["self_up", "self_down", "foe_down", "heal", "drain", "recoil", "status", "volatile", "secondary", "switch", "side", "weather",
              "terrain", "multihit", "self_ko", "recharge", "charge", "ohko", "target", "tm", "tutor"])


def species_vec(s, egg):
    st = s.get("stats") or {}
    g = lambda k: float(st.get(k) or 0)
    atk, spa = g("attack"), g("sp_attack")
    eg = set(s.get("egg_groups") or [])
    h, w = s.get("height"), s.get("weight")
    cr = s.get("catch_rate")
    return ([float(t in (s.get("types") or [])) for t in TYPES] + [g(k) for k in ("hp", "attack", "defense", "sp_attack", "sp_defense", "speed")]
            + [float(s.get("bst") or 0), atk - spa, float(atk >= spa)] + [float(e in eg) for e in egg]
            + [float(s.get("stage") or 0), float(s.get("line_length") or 1), float(bool(s.get("final", True))), float(bool(s.get("legendary"))),
               float(bool(s.get("baby"))), float(bool(s.get("genderless"))),
               math.log1p(float(h)) if isinstance(h, (int, float)) else np.nan, math.log1p(float(w)) if isinstance(w, (int, float)) else np.nan,
               float(COLORS.index(s["color"].title())) if isinstance(s.get("color"), str) and s["color"].title() in COLORS else np.nan,
               float(cr) if isinstance(cr, (int, float)) else np.nan])


def learned_matrix(species, names, moves):
    mi = {m: i for i, m in enumerate(moves)}
    Y = np.zeros((len(names), len(moves)), np.float32)
    for r, n in enumerate(names):
        for mv in lp.learned(species[n]):
            if mv in mi:
                Y[r, mi[mv]] = 1
    return Y


def abilities_of(s):
    a = list(s.get("abilities") or [])
    if isinstance(s.get("abilities"), dict):
        a = [v for v in s["abilities"].values() if v]
    if s.get("hidden"):
        a.append(s["hidden"])
    return [x for x in a if x]


def kernel_feats(s):
    st = s.get("stats") or {}
    return np.array([float(st.get(k) or 0) / 40 for k in ("hp", "attack", "defense", "sp_attack", "sp_defense", "speed")]
                    + [3.0 * (t in (s.get("types") or [])) for t in TYPES] + [1.5 * (e in (s.get("egg_groups") or [])) for e in EGG_ALL]
                    + [math.log1p(float(s.get("weight") or 0)) if isinstance(s.get("weight"), (int, float)) else 3.0], np.float32)


EGG_ALL = []


def priors(species, src_names, Ysrc, tgt_names, moves, mtype):
    """what every Pokemon in src (never the target's own line) does, as features for the targets (per target x move)"""
    M = len(moves)
    pop = Ysrc.mean(0)
    out = {}
    def group_rate(key_fn):
        sums, counts = defaultdict(lambda: np.zeros(M, np.float32)), defaultdict(int)
        for r, n in enumerate(src_names):
            for k in key_fn(species[n]):
                sums[k] += Ysrc[r]
                counts[k] += 1
        rate = {k: (sums[k] + 2 * pop) / (counts[k] + 2) for k in sums}   # pulled towards the overall rate when a group is small
        res = np.zeros((len(tgt_names), M), np.float32)
        for r, n in enumerate(tgt_names):
            ks = [k for k in key_fn(species[n]) if k in rate]
            res[r] = np.mean([rate[k] for k in ks], 0) if ks else pop
        return res
    out["p_all"] = np.tile(pop, (len(tgt_names), 1))
    out["p_type"] = group_rate(lambda s: s.get("types") or [])
    out["p_egg"] = group_rate(lambda s: s.get("egg_groups") or [])
    out["p_color"] = group_rate(lambda s: [s.get("color")] if s.get("color") else [])
    out["p_ability"] = group_rate(abilities_of)
    out["p_stage"] = group_rate(lambda s: [(int(s.get("stage") or 0), bool(s.get("final", True)), bool(s.get("legendary")))])
    # its types x the move's type: how often Pokemon of its types learn moves of that type
    tt = np.zeros((len(TYPES), len(TYPES)), np.float32)
    cnt = np.zeros(len(TYPES), np.float32)
    for r, n in enumerate(src_names):
        for t in species[n].get("types") or []:
            ti = TYPES.index(t)
            cnt[ti] += 1
            for j in range(len(TYPES)):
                sel = mtype == j
                if sel.any():
                    tt[ti, j] += Ysrc[r, sel].mean()
    tt = tt / np.maximum(cnt[:, None], 1)
    res = np.zeros((len(tgt_names), M), np.float32)
    for r, n in enumerate(tgt_names):
        ti = [TYPES.index(t) for t in species[n].get("types") or [] if t in TYPES]
        if ti:
            res[r] = tt[ti].mean(0)[mtype]
    out["p_typemovetype"] = res
    # every Pokemon, weighted by how alike it is (a soft average over ALL of them, not a copy of the nearest few)
    Fs = np.stack([kernel_feats(species[n]) for n in src_names])
    Ft = np.stack([kernel_feats(species[n]) for n in tgt_names])
    d2 = ((Ft[:, None, :] - Fs[None, :, :]) ** 2).sum(-1)
    for name, h in (("p_alike", 0.5), ("p_alike_wide", 2.0)):
        scale = np.median(d2, 1, keepdims=True) * h + 1e-6
        W = np.exp(-d2 / scale)
        out[name] = (W @ Ysrc) / W.sum(1, keepdims=True)
    return out


PRIOR_COLS = ["p_all", "p_type", "p_egg", "p_color", "p_ability", "p_stage", "p_typemovetype", "p_alike", "p_alike_wide"]


def rows_for(species, names, moves, MT, pri, egg, ref):
    """feature matrix (len(names) * M rows)"""
    M = len(moves)
    mtype = MT[:, 0].astype(int)
    blocks = []
    for r, n in enumerate(names):
        s = species[n]
        sv = np.array(species_vec(s, egg), np.float32)
        types = s.get("types") or []
        st = s.get("stats") or {}
        phys = float(st.get("attack") or 0) >= float(st.get("sp_attack") or 0)
        weak = [t for t in TYPES if md.effectiveness(t, types) > 1]
        abil = abilities_of(s)
        stab = np.array([TYPES[t] in types for t in mtype], np.float32)
        side = np.where(MT[:, 1] == (0 if phys else 1), 1.0, np.where(MT[:, 1] == 2, 0.5, 0.0)).astype(np.float32)
        cover = np.array([float(any(md.effectiveness(TYPES[t], [w]) > 1 for w in weak)) for t in mtype], np.float32)
        ab = np.array([ability_boost(abil, ref["moves"][mv], types) for mv in moves], np.float32)
        inter = np.stack([stab, side, MT[:, 2] * side, MT[:, 2] * stab, cover, ab], 1)
        P = np.stack([pri[c][r] for c in PRIOR_COLS], 1)
        blocks.append(np.hstack([np.tile(sv, (M, 1)), MT, inter, P]))
    return np.vstack(blocks).astype(np.float32)


def data():
    ref, species, moves, egg = lp.data()
    species_table(ref, species)
    EGG_ALL[:] = egg
    MT = move_table(ref, moves)
    return ref, species, moves, egg, MT


def inner_priors(species, names, Y, moves, MT, k=5, seed=3):
    """priors for training Pokemon, each from the OTHER lines only (so the trees never see a Pokemon's own answer)"""
    lines = sorted({species[n].get("root") or n for n in names})
    rng = np.random.default_rng(seed)
    fold = dict(zip(lines, rng.integers(0, k, len(lines))))
    out = {c: np.zeros((len(names), len(moves)), np.float32) for c in PRIOR_COLS}
    for f in range(k):
        tgt = [i for i, n in enumerate(names) if fold[species[n].get("root") or n] == f]
        src = [i for i, n in enumerate(names) if fold[species[n].get("root") or n] != f]
        if not tgt:
            continue
        pr = priors(species, [names[i] for i in src], Y[src], [names[i] for i in tgt], moves, MT[:, 0].astype(int))
        for c in PRIOR_COLS:
            out[c][tgt] = pr[c]
    return out


def fit_trees(X, y, w=None):
    from sklearn.ensemble import HistGradientBoostingClassifier
    clf = HistGradientBoostingClassifier(max_iter=600, learning_rate=0.08, max_leaf_nodes=63, min_samples_leaf=40, l2_regularization=1.0,
                                         early_stopping=True, validation_fraction=0.1, n_iter_no_change=20, random_state=0,
                                         categorical_features=None)
    clf.fit(X, y, sample_weight=w)
    return clf


def topk_share(scores, Y):
    out = []
    for i in range(len(Y)):
        want = Y[i] > 0
        K = int(want.sum())
        if K >= 5:
            out.append(want[np.argsort(-scores[i])[:K]].mean())
    return out


def cmd_test(args):
    ref, species, moves, egg, MT = data()
    names = sorted(n for n in species if not n.startswith("our:"))
    lines = sorted({species[n].get("root") or n for n in names})
    rng = np.random.default_rng(0)                 # the same folds as learnset_predictor.py test
    fold_of = dict(zip(lines, rng.integers(0, 5, len(lines))))
    M = len(moves)
    res = defaultdict(list)
    for k in range(args.folds):
        tr = [n for n in names if fold_of[species[n].get("root") or n] != k]
        te = [n for n in names if fold_of[species[n].get("root") or n] == k]
        Ytr, Yte = learned_matrix(species, tr, moves), learned_matrix(species, te, moves)
        ptr = inner_priors(species, tr, Ytr, moves, MT)
        pte = priors(species, tr, Ytr, te, moves, MT[:, 0].astype(int))
        Xtr, Xte = rows_for(species, tr, moves, MT, ptr, egg, ref), rows_for(species, te, moves, MT, pte, egg, ref)
        clf = fit_trees(Xtr, Ytr.ravel())
        sc = clf.predict_proba(Xte)[:, 1].reshape(len(te), M)
        res["v2 trees (all variables)"] += topk_share(sc, Yte)
        res["soft average over all Pokemon (p_alike)"] += topk_share(pte["p_alike"], Yte)
        res["same types / egg groups rate"] += topk_share(0.5 * pte["p_type"] + 0.5 * pte["p_egg"], Yte)
        print("fold %d: v2 %.1f %% so far (%d Pokemon), %d trees" % (k + 1, 100 * np.mean(res["v2 trees (all variables)"]), len(res["v2 trees (all variables)"]), clf.n_iter_), file=sys.stderr)
    print("Share of a Pokemon's real learnset found in its top-K guesses (K = its real number of moves), lines never seen:")
    for label, v in res.items():
        print("  %-42s %.1f %%  (%d Pokemon)" % (label, 100 * np.mean(v), len(v)))
    print("  (learnset_predictor.py test, same folds: model 58.5 %, 5 most similar 60.8 %, model + 15 similar 63.3 %)")


def ours_species(ref):
    import yaml
    import dexlib
    mine = lp.ours(ref)
    for key, v in mine.items():
        d = yaml.safe_load((dexlib.SPECIES_DIR / (key[4:] + ".yaml")).read_text(encoding="utf-8")) or {}
        ab = d.get("abilities") or {}
        v["abilities"] = [ab.get("primary"), ab.get("secondary")]
        v["hidden"] = ab.get("hidden")
        v["height"], v["weight"] = d.get("height_m"), d.get("weight_kg")
        v["color"] = d.get("body_color")
        v["catch_rate"] = d.get("catch_rate")
        v["genderless"] = d.get("gender") == "genderless"
        v["final"] = not any(isinstance(e, dict) and e.get("into") for e in d.get("evolutions") or [])
    return mine


def cmd_test_ours(args):
    ref, species, moves, egg, MT = data()
    mine = {k: v for k, v in ours_species(ref).items() if v["group"] and v["n"] >= 15}
    species.update(mine)
    lines = sorted({v["root"] for v in mine.values()})
    rng = np.random.default_rng(1)                 # the same folds as learnset_predictor.py test-ours
    fold_of = dict(zip(lines, rng.integers(0, 5, len(lines))))
    off = sorted(n for n in species if not n.startswith("our:"))
    M = len(moves)
    res = defaultdict(list)
    for k in range(5):
        te = [n for n, v in mine.items() if fold_of[v["root"]] == k]
        tr = off + [n for n, v in mine.items() if fold_of[v["root"]] != k]
        Ytr, Yte = learned_matrix(species, tr, moves), learned_matrix(species, te, moves)
        ptr = inner_priors(species, tr, Ytr, moves, MT)
        pte = priors(species, tr, Ytr, te, moves, MT[:, 0].astype(int))
        Xtr, Xte = rows_for(species, tr, moves, MT, ptr, egg, ref), rows_for(species, te, moves, MT, pte, egg, ref)
        w = np.concatenate([np.full(M, 3.0 if n.startswith("our:") else 1.0, np.float32) for n in tr])
        clf = fit_trees(Xtr, Ytr.ravel(), w)
        sc = clf.predict_proba(Xte)[:, 1].reshape(len(te), M)
        res["v2 trees"] += topk_share(sc, Yte)
        res["soft average over all (p_alike)"] += topk_share(pte["p_alike"], Yte)
        print("fold %d done" % (k + 1), file=sys.stderr)
    print("Share of the group's own learnsets found in the top-K guesses, lines never seen:")
    for label, v in res.items():
        print("  %-34s %.1f %%  (%d Pokemon)" % (label, 100 * np.mean(v), len(v)))
    print("  (learnset_predictor.py test-ours: official only 64.0 %, official + the group's lines 65.6 %)")


def train_all():
    ref, species, moves, egg, MT = data()
    mine = ours_species(ref)
    species.update(mine)
    group = {k for k, v in mine.items() if v["group"] and v["n"] >= 15}
    tr = sorted(n for n in species if not n.startswith("our:")) + sorted(group)
    Ytr = learned_matrix(species, tr, moves)
    ptr = inner_priors(species, tr, Ytr, moves, MT)
    Xtr = rows_for(species, tr, moves, MT, ptr, egg, ref)
    w = np.concatenate([np.full(len(moves), 3.0 if n.startswith("our:") else 1.0, np.float32) for n in tr])
    clf = fit_trees(Xtr, Ytr.ravel(), w)
    return {"clf": clf, "moves": moves, "train": tr, "Ytr": Ytr}, (ref, species, moves, egg, MT)


def score_ours(model, ctx, sids):
    """P(learns) for every move, for our Pokemon (their own learnset is never used for their own score)"""
    ref, species, moves, egg, MT = ctx
    out = {}
    for sid in sids:
        key = "our:" + sid
        if key not in species:
            continue
        root = species[key].get("root")
        src = [i for i, n in enumerate(model["train"]) if (species[n].get("root") or n) != root]
        pr = priors(species, [model["train"][i] for i in src], model["Ytr"][src], [key], moves, MT[:, 0].astype(int))
        X = rows_for(species, [key], moves, MT, pr, egg, ref)
        out[sid] = model["clf"].predict_proba(X)[:, 1]
    return out


def load_or_train():
    """the saved model when it was made for today's move list, else a new one (a few minutes) that is saved for next time.
    A line of the group renamed or removed since: the trees stay, its rows leave the "what other Pokemon do" numbers."""
    ctx = data()
    ref, species, moves, egg, MT = ctx
    species.update(ours_species(ref))
    if MODEL.exists():
        with open(MODEL, "rb") as f:
            model = pickle.load(f)
        if list(model.get("moves") or []) == list(moves):
            keep = [i for i, n in enumerate(model["train"]) if n in species]
            if len(keep) < len(model["train"]):
                model["train"] = [model["train"][i] for i in keep]
                model["Ytr"] = model["Ytr"][keep]
            return model, ctx
    model, _ = train_all()
    MODEL.parent.mkdir(parents=True, exist_ok=True)
    with open(MODEL, "wb") as f:
        pickle.dump(model, f)
    return model, ctx


SCORES = ROOT / ".cache" / "learnset_scores_v2.npz"     # kept between syncs by actions/cache (.github/workflows/dex.yml)


def cached_scores(model, ctx, sids):
    """score_ours, but a Pokemon whose data did not change since the last run keeps its saved row (the sync runs every 15
    minutes; scoring all ~200 takes minutes on GitHub). A new model (other trees) starts the file again."""
    import hashlib
    import yaml
    import dexlib
    ref, species, moves, egg, MT = ctx
    stamp = "%d-%d-%s" % (model["clf"].n_iter_, len(model["train"]), hashlib.sha1("|".join(moves).encode()).hexdigest()[:10])
    old = {}
    if SCORES.exists():
        z = np.load(SCORES, allow_pickle=True)
        if str(z["stamp"]) == stamp:
            old = {sid: (h, row) for sid, h, row in zip(z["ids"], z["hashes"], z["P"])}
    def digest(sid):
        d = yaml.safe_load((dexlib.SPECIES_DIR / (sid + ".yaml")).read_text(encoding="utf-8")) or {}
        keep = {k: d.get(k) for k in ("types", "base_stats", "abilities", "egg_groups", "learnset", "height_m", "weight_kg", "body_color",
                                      "catch_rate", "gender", "evolutions")}
        return hashlib.sha1(json.dumps(keep, sort_keys=True, default=str).encode()).hexdigest()[:16]
    hashes = {sid: digest(sid) for sid in sids if "our:" + sid in species}
    todo = [sid for sid in hashes if sid not in old or old[sid][0] != hashes[sid]]
    fresh = score_ours(model, ctx, todo) if todo else {}
    out = {sid: (fresh[sid] if sid in fresh else old[sid][1]) for sid in hashes if sid in fresh or sid in old}
    ids = sorted(out)
    SCORES.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(SCORES, stamp=np.array(stamp), ids=np.array(ids), hashes=np.array([hashes[i] for i in ids]),
                        P=np.stack([np.asarray(out[i], np.float32) for i in ids]) if ids else np.zeros((0, len(moves)), np.float32))
    print("learnset model v2: %d Pokemon scored again, %d kept" % (len(todo), len(out) - len(todo)), file=sys.stderr)
    return out


SUGGESTIONS = ROOT / "site" / "moveset_suggestions.json"
# reasons of moveset_fill.py that are about the Pokemon's own line or its design (kept); "same move as <official>" and
# "similar official Pokemon" are the copy-the-nearest way and are replaced by this model
KEEP_REASON = ("before it evolves", "a bit later", "can learn it too", "design", "wish", "notes", "named")


def move_habits(ref):
    """from every official learnset: per move how many learn it, how many by level-up / egg, the usual level per class, and
    how many of those that learn it by level-up have it from the start (level 1), per class and overall"""
    import dex_audit
    n, n_lv, n_egg = defaultdict(int), defaultdict(int), defaultdict(int)
    lv = defaultdict(list)
    at1 = defaultdict(lambda: [0, 0])          # (move, class) and (move, None) -> [learned at level 1, learned by level-up]
    for name, s in ref["species"].items():
        if not s.get("obtainable", True):
            continue
        k = dex_audit.klass(s.get("stage") or 0, s.get("line_length") or 1, s.get("final", True), s.get("legendary"))
        for mv in lp.learned(s):
            n[mv] += 1
        first = {}
        for L, mv in s.get("level_up") or []:
            first[mv] = min(first.get(mv, 999), L or 0)
            if L and L > 1:
                lv[(mv, k)].append(L)
                lv[(mv, None)].append(L)
        for mv, L in first.items():
            n_lv[mv] += 1
            for key in ((mv, k), (mv, None)):
                at1[key][1] += 1
                at1[key][0] += int(L <= 1)
        for mv in set(s.get("egg") or []):
            n_egg[mv] += 1
    return n, n_lv, n_egg, lv, at1


def cmd_suggest(args):
    """the website's Moveset suggestions from this model: run after `moveset_fill.py suggest` (whose themes, flags and
    line/design reasons stay); "fill" and "fresh" are remade from the model's chances over ALL Pokemon.

    3 Dec 2026 (Arvind on Wondertusk: "ingen levelup moves"): Fill gaps used to take the 16 likeliest moves of all kinds,
    and the likeliest are always TMs (Protect, Rest ...), so a Pokemon without moves got no level-up at all. Now each kind
    has its own room, up to the usual size of an official learnset of its class (level-up 14-16, TM 51-63, tutor 17-21,
    egg 6-11), and level-up is built as a real level-up list: what Pokemon like this learn BY LEVEL-UP, a weak / middle /
    strong attack of each own type on its attack side, levels where official Pokemon of its class learn them, the usual
    number at level 1, stronger moves of a type later, no two new moves on one level."""
    import datetime
    import dex_audit
    import set_predictor as sp
    model, ctx = load_or_train()
    ref, species, moves, egg, MT = ctx
    info = ref["moves"]
    sugg = json.loads(SUGGESTIONS.read_text(encoding="utf-8"))
    ours_t = dex_audit.our_table()
    only = set(getattr(args, "species", None) or [])
    sids = [sid for sid in sugg["species"] if "our:" + sid in species and sid in ours_t and (not only or sid in only)]
    P = cached_scores(model, ctx, sids)
    n, n_lv, n_egg, lv, at1 = move_habits(ref)
    tms = {m for m, v in info.items() if v.get("tm")}
    tutors = set((ref.get("tutors") or {}).keys())
    # how big an official learnset of each class is (median per kind), and how many moves it has at level 1
    sizes = defaultdict(lambda: defaultdict(list))
    for name, s in ref["species"].items():
        if s.get("obtainable", True) and s.get("stats"):
            k = dex_audit.klass(s.get("stage") or 0, s.get("line_length") or 1, s.get("final", True), s.get("legendary"))
            lu = s.get("level_up") or []
            sizes[k]["level_up"].append(len({m for _, m in lu}))
            sizes[k]["tm_hm"].append(len(s.get("tm_hm") or []))
            sizes[k]["tutor"].append(len(s.get("tutor") or []))
            sizes[k]["egg"].append(len(s.get("egg") or []))
            sizes[k]["lv1"].append(len({m for L, m in lu if (L or 0) <= 1}))
    import moveset_fill
    # never handed out (sp.NEVER, and moveset_fill's too strong / too special ones: Spore, Shell Smash, Extreme Speed ...);
    # the classic TMs nearly every Pokemon gets (Return, Attract ...) only as TMs, never by level-up
    TM_ONLY = {"Return", "Frustration", "Hidden Power", "Secret Power", "Attract", "Swagger", "Captivate", "Natural Gift",
               "Snatch", "Embargo", "Recycle", "Psych Up", "Fling"}
    never = set(sp.NEVER) | (set(moveset_fill.NEVER_ADD) - TM_ONLY)
    mi = {m: i for i, m in enumerate(moves)}
    n_off = sum(1 for s in ref["species"].values() if s.get("obtainable", True))
    ATTACK = ("Physical", "Special")

    def place(mv, k, stage):
        if mv in tms:
            return "tm_hm", None
        lv_share = n_lv[mv] / n[mv] if n[mv] else 0
        egg_share = n_egg[mv] / n[mv] if n[mv] else 0
        if mv not in tutors and lv_share < 0.15 and egg_share < 0.3:
            return None, None              # a TM in later games only (Confide, Round ...): not something to hand out here
        if lv_share >= 0.4 or mv not in tutors:
            if stage == 0 and egg_share >= 0.5 and lv_share < 0.4:
                return "egg", None
            return "level_up", None
        return "tutor", None

    def lv_share(mv):
        return n_lv[mv] / n[mv] if n[mv] else 0.0

    def level_of(mv, k):
        """the level official Pokemon of this class learn it at (level 1 when most of them have it from the start)"""
        a1, tot = at1[(mv, k)] if at1.get((mv, k)) and at1[(mv, k)][1] >= 5 else (at1.get((mv, None)) or (0, 0))
        weak = info[mv].get("category") not in ATTACK or (info[mv].get("power") or 0) <= 60
        if weak and n_lv[mv] >= 20 and tot and a1 / tot >= 0.5:    # no Hammer Arm or rare field move at level 1
            return 1
        levels = lv.get((mv, k)) or lv.get((mv, None)) or []
        pw = info[mv].get("power") or 40
        return int(np.median(levels)) if levels else int(min(60, max(5, pw / 2)))

    def attack_side(d):
        st = d.get("base_stats") or {}
        a, s = st.get("attack") or 0, st.get("sp_attack") or 0
        return "Physical" if a >= s + 15 else "Special" if s >= a + 15 else None

    def step(m):
        """the step of the same-type ladder an attack is: weak (up to 60 power), middle (65-80), strong (85+, 85 %+ sure)"""
        x = info.get(m) or {}
        if x.get("category") not in ATTACK or (x.get("priority") or 0) > 0 or x.get("recharge") or x.get("self_ko") \
                or x.get("charge") or x.get("variable_power") or x.get("ohko"):
            return None
        pw, acc = x.get("power") or 0, x.get("accuracy") or 100
        if pw < 20:
            return None
        return "weak" if pw <= 60 else "middle" if pw < 85 else "strong" if acc >= 85 else None

    def ok(mv):
        return mv in mi and mv not in never and n[mv] >= 4

    def level_up(p, d, k, have, have_lv, taken, budget, cap_lv, why):
        """new level-up moves (see cmd_suggest): returns [[level, move, reason], ...]"""
        types = d.get("types") or []
        side = attack_side(d)
        on_side = lambda m: side is None or info[m].get("category") == side
        score = {}
        for mv in moves:
            if mv in have or mv in taken or not ok(mv) or mv in TM_ONLY or lv_share(mv) < 0.1:
                continue
            s = p[mi[mv]] * lv_share(mv)
            if info[mv].get("category") in ATTACK and not on_side(mv):
                s *= 0.75
            score[mv] = s
        picked = {}
        for mv in sorted(score, key=lambda m: -score[m]):
            if len(picked) >= budget or score[mv] < 0.03:
                break
            picked[mv] = "%s; %d %% of the official Pokemon that learn it get it by level-up" % (why(mv), round(100 * lv_share(mv)))
        # Game Freak's ladder: a weak, a middle and a strong attack of each own type by level-up, on its attack side
        # (a move it has as TM or tutor may come by level-up too)
        for t in types:
            steps = {step(m) for m in list(have_lv) + list(picked) if info.get(m, {}).get("type") == t and on_side(m)}
            for st_ in ("weak", "middle", "strong"):
                if st_ in steps:
                    continue
                cands = [m for m in moves if m not in have_lv and m not in taken and m not in picked and ok(m) and info[m].get("type") == t
                         and step(m) == st_ and on_side(m) and lv_share(m) >= 0.1]
                if not cands:
                    continue
                best = max(cands, key=lambda m: p[mi[m]] * (0.5 + lv_share(m)))
                picked[best] = "a %s %s attack by level-up, like Game Freak gives every Pokemon of its type (%s)" % (st_, t, why(best))
        if not picked:
            return []
        lvls = {m: level_of(m, k) for m in picked}
        # the usual number of moves at level 1 for its class: the weakest stay there, the others go to their next usual level
        room1 = max(1, int(np.median(sizes[k]["lv1"]) if sizes[k]["lv1"] else 2) - sum(1 for L in have_lv.values() if (L or 0) <= 1))
        first = sorted((m for m in picked if lvls[m] == 1), key=lambda m: (info[m].get("category") in ATTACK, info[m].get("power") or 0))
        for m in first[room1:]:
            later = lv.get((m, k)) or lv.get((m, None)) or []
            lvls[m] = int(np.median(later)) if later else 5
        # a stronger attack of a type comes after a weaker one of that type and side (weak, then middle, then strong;
        # moves of one step keep their own order)
        rank = lambda m: (lambda pw: 0 if pw <= 60 else 1 if pw < 85 else 2)(info[m].get("power") or 0)
        groups = defaultdict(list)
        for m in picked:
            if info[m].get("category") in ATTACK and lvls[m] > 1 and not (info[m].get("priority") or 0) > 0:
                groups[(info[m]["type"], info[m]["category"])].append(m)
        for g in groups.values():
            for m, L in zip(sorted(g, key=lambda m: (rank(m), lvls[m])), sorted(lvls[m] for m in g)):
                lvls[m] = L
        # no two new moves on one level, and none on a level the Pokemon already learns something
        used = {L for L in have_lv.values() if L and L > 1}
        out = []
        for m in sorted(picked, key=lambda m: (lvls[m], info[m].get("power") or 0)):
            L = max(1, min(cap_lv, lvls[m]))
            if L > 1:
                for dL in (0, 1, 2, 3, -1, 4, -2, 5, 6, -3):
                    if 1 < L + dL <= cap_lv and L + dL not in used:
                        L += dL
                        break
                used.add(L)
            out.append([L, m, picked[m]])
        return out

    def others(p, k, stage, have, taken, room, threshold, extra_ok, why):
        """TM/HM, tutor and egg moves, likeliest first, up to the usual number for its class (`room`); a few more above 80 %"""
        out = {"tm_hm": [], "tutor": [], "egg": []}
        extra = 0
        for i in np.argsort(-p):
            mv = moves[i]
            if p[i] < threshold:
                break
            if mv in have or mv in taken or not ok(mv):
                continue
            key, _ = place(mv, k, stage)
            if key not in out:
                continue                       # level-up moves come from level_up()
            if room[key] > 0:
                room[key] -= 1
            elif extra < extra_ok and p[i] >= 0.8:
                extra += 1
            else:
                continue
            out[key].append([mv, why(mv)])
            taken.add(mv)
        return out

    def kept(e, part):
        out = {"level_up": [], "tm_hm": [], "tutor": [], "egg": []}
        for key, items in (e.get(part) or {}).items():
            for it in items:
                r = it[2] if key == "level_up" else it[1]
                if any(x in r for x in KEEP_REASON):
                    out[key].append(it)
        return out

    changed = 0
    for sid in sids:
        e = sugg["species"][sid]
        if e.get("skipped") or sid not in P:
            continue
        o = ours_t[sid]
        d, k, stage = o["d"], o["klass"], o["stage"]
        ls = d.get("learnset") or {}
        lv_rows = {x["move"]: x.get("level") for x in ls.get("level_up") or [] if isinstance(x, dict) and x.get("move")}
        other_rows = {key: set(ls.get(key) or []) for key in ("tm_hm", "tutor", "egg")}
        have = set(lv_rows) | set().union(*other_rows.values())
        p = P[sid]
        why = lambda mv, p=p: "a Pokemon like this learns it %d %% of the time (learned from all %d official Pokemon and your group's)" % (
            round(100 * p[mi[mv]]), n_off)
        want = {key: int(np.median(v)) for key, v in sizes[k].items()}
        cap_lv = 90 if k == "legendary" else 70
        no_egg = stage > 0 or k == "legendary" or str(d.get("gender") or "").lower() == "genderless" or \
            "undiscovered" in [str(g).lower() for g in d.get("egg_groups") or []]

        def build(base_lv, base_other, part, threshold, lv_extra, extra_ok):
            base_all = set(base_lv) | set().union(*base_other.values())
            taken = {it[1] if key == "level_up" else it[0] for key, items in part.items() for it in items}
            lv_have = dict(base_lv)
            lv_have.update({it[1]: it[0] for it in part["level_up"]})
            budget = max(0, want["level_up"] + lv_extra - len(lv_have))
            part["level_up"] += level_up(p, d, k, base_all, lv_have, taken, budget, cap_lv, why)
            taken |= {it[1] for it in part["level_up"]}
            room = {key: max(0, want[key] - len(base_other[key]) - len(part[key])) for key in ("tm_hm", "tutor", "egg")}
            if no_egg:
                room["egg"] = 0
            for key, items in others(p, k, stage, base_all, taken, room, threshold, extra_ok, why).items():
                part[key] += items
            part["level_up"].sort(key=lambda it: (it[0] or 0, it[1]))
            return part

        # Fill gaps: what it lacks next to everything it has now (TMs etc. only when the model is fairly sure)
        e["fill"] = build(lv_rows, other_rows, kept(e, "fill"), 0.5, 0, 6)
        # New proposal: the designers' moves stay; Claude's are replaced by the model's best (a full proposal when Claude
        # added nothing)
        claude = e.get("claude") or {}
        claude_set = set(claude.get("level_up") or []) | set(claude.get("tm_hm") or []) | set(claude.get("tutor") or []) | set(claude.get("egg") or [])
        base_lv = {m: L for m, L in lv_rows.items() if m not in claude_set}
        base_other = {key: {m for m in v if m not in claude_set} for key, v in other_rows.items()}
        e["fresh"] = build(base_lv, base_other, kept(e, "fresh"), 0.25, 2, 0)
        e["inspired"] = []
        e["model"] = "v2"
        changed += 1
    if only:
        for sid in sids:
            e = sugg["species"][sid]
            for part in ("fill", "fresh"):
                f = e.get(part) or {}
                print("== %s %s: %s" % (e.get("name"), part, ", ".join("%s %d" % (k_, len(v)) for k_, v in f.items())))
                print("   level-up: " + ", ".join("%s %s" % (it[0], it[1]) for it in f.get("level_up") or []))
                print("   TM: " + ", ".join(it[0] for it in f.get("tm_hm") or []))
                print("   tutor: " + ", ".join(it[0] for it in f.get("tutor") or []) + " | egg: " + ", ".join(it[0] for it in f.get("egg") or []))
        return
    sugg["generated"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    sugg["model"] = {"name": "learnset model v2", "official": n_off, "test_official": 67.0, "test_group": 75.0}
    SUGGESTIONS.write_text(json.dumps(sugg, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print("moveset suggestions from the v2 model for %d Pokemon -> %s" % (changed, SUGGESTIONS))


def cmd_train(args):
    model, ctx = train_all()
    MODEL.parent.mkdir(parents=True, exist_ok=True)
    with open(MODEL, "wb") as f:
        pickle.dump(model, f)
    print("-> %s (%d trees)" % (MODEL, model["clf"].n_iter_))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("test")
    t.add_argument("--folds", type=int, default=5)
    sub.add_parser("test-ours")
    sub.add_parser("train")
    sg = sub.add_parser("suggest")
    sg.add_argument("species", nargs="*", help="only print these (nothing is written)")
    args = p.parse_args()
    {"test": cmd_test, "test-ours": cmd_test_ours, "train": cmd_train, "suggest": cmd_suggest}[args.cmd](args)


if __name__ == "__main__":
    main()
