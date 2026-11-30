#!/usr/bin/env python3
"""Set suggester v2, the rest of a set (1 Dec 2026, Arvind: "testet du med ulike ability og slik? ... kan du gjøre det
bedre?"): which ability, item, nature and EV role players pick, learned from Smogon's Pokemon Champions usage (the same
data as scripts/set_predictor.py and scripts/set_model2.py) by gradient boosted trees, and tested like the moves: 5 folds
by Pokemon, every guess made for Pokemon the model never saw, with the moves the move model guesses for them (not their
real moves).

    python scripts/set_parts2.py test     # set_predictor.py's old way against the trees, on unseen Pokemon
    python scripts/set_parts2.py train    # -> data/engine/set_parts2.pkl (set_predictor.py predict uses it)

Variables:
- ability: Showdown's own rating of the ability (data/engine/showdown_ratings.json) and how it compares with the Pokemon's
  other abilities, which slot it is in (hidden or not), how often other Pokemon that can have it pick it, what kind of
  effect it has (Showdown's event handlers: on entering, on being hit, power of moves, speed ...), how many of the
  Pokemon's strong attacks it powers (Iron Fist and punches, Technician and weak moves ...), and the Pokemon's stats.
- item: the item itself, how often other Pokemon hold it, the Pokemon's stats, types and weaknesses, whether it can still
  evolve, its abilities and its (guessed) moves: status moves, setup, recovery, pivoting, priority, contact, weather,
  screens, moves that lower its own stats, recoil, Trick, Protect.
- nature and EV role: the stats, how fast it is among all Pokemon, its guessed moves (physical / special / setup / Trick
  Room / priority) and speed or power abilities.
"""
import argparse
import json
import pickle
import sys
from collections import Counter, defaultdict

import numpy as np

import learnset_model2 as lm2
import moveset_data as md
import set_model2 as sm2
import set_predictor as sp
from dexlib import ROOT

MODEL = ROOT / "data" / "engine" / "set_parts2.pkl"
RATINGS = ROOT / "data" / "engine" / "showdown_ratings.json"
TYPES = md.TYPES
AB_ON = ["onStart", "onDamagingHit", "onBasePower", "onModifyMove", "onTryHit", "onEnd", "onModifyAtk", "onResidual", "onModifySpA",
         "onUpdate", "onTryBoost", "onSetStatus", "onDamage", "onSourceModifyDamage", "onImmunity", "onSourceAfterFaint", "onModifySpe",
         "onTryAddVolatile", "onModifyType", "onSwitchIn", "onSwitchOut", "onModifyPriority", "onWeather", "onModifyDef", "onModifySpD"]
SPEED_ABILITIES = {"Swift Swim", "Chlorophyll", "Sand Rush", "Slush Rush", "Unburden", "Speed Boost", "Quick Feet", "Surge Surfer"}
ORB = {"Guts", "Poison Heal", "Quick Feet", "Marvel Scale", "Toxic Boost", "Flame Orb", "Magic Guard"}
NATURES = sorted(sp.NATURE_UP) + ["Hardy", "Serious", "Docile", "Bashful", "Quirky"]
ROLES = list(sp.ROLES)
_R = None


def ratings():
    global _R
    if _R is None:
        _R = json.loads(RATINGS.read_text(encoding="utf-8"))
    return _R


def norm(c):
    t = sum(c.values())
    return {k: v / t for k, v in c.items()} if t else {}


# ---------------------------------------------------------------- data
def collect(kind):
    """every Champions Pokemon with enough sets: what it is, which abilities it can have and what players picked"""
    ref, items = sm2.collect(kind)
    dex = sp.pokedex()
    month, battles, used_formats, usage = sp.load_usage()
    game = sp.game_items()
    item_by_id = {sp.nid(i): i for i in game}
    for it in items:
        u = usage[kind][it["name"]]
        e = dex.get(sp.nid(it["name"])) or {}
        offered = []
        for key, a in (e.get("abilities") or {}).items():
            if a and a not in [x for x, _ in offered]:
                offered.append((a, key))
        if not offered:
            offered = [(a, str(i)) for i, a in enumerate(dict.fromkeys(it["info"]["abilities"]))]
        atot = sum(u["Abilities"].values()) or 1
        it["offered"] = offered
        it["ab"] = {a: u["Abilities"].get(sp.nid(a), 0) / atot for a, _ in offered}
        ic = Counter()
        for k, x in u["Items"].items():
            if k in item_by_id:
                ic[item_by_id[k]] += x
        it["items"] = norm(ic)
        nat, rol = Counter(), Counter()
        for text, x in u["Spreads"].items():
            nat[text.split(":")[0]] += x
            r = sp.spread_role(text)
            if r:
                rol[r] += x
        it["nat"], it["roles"] = norm(nat), norm(rol)
        it["mon"] = sp.mon_feats(it["info"]["stats"], it["info"]["types"])
        it["real_moves"] = [m for m, _ in sorted(it["used"].items(), key=lambda x: -x[1])[:4]]
    speeds = sorted(it["mon"]["spe"] for it in items)
    return ref, items, game, speeds


def strong_attacks(ref, learn):
    return [ref["moves"][m] for m in learn if ref["moves"][m].get("category") in ("Physical", "Special") and (ref["moves"][m].get("power") or 0) >= 60]


def mon_vec(it, speeds):
    m = it["mon"]
    pct = np.searchsorted(speeds, m["spe"]) / max(1, len(speeds))
    return [m["hp"], m["atk"], m["def"], m["spa"], m["spd"], m["spe"], m["phys"], m["bulk"], m["bst"], float(it["info"]["nfe"]), pct]


def move_facts(ref, moves):
    infos = [ref["moves"].get(m) or {} for m in moves]
    att = [i for i in infos if i.get("category") in ("Physical", "Special")]
    st = [i for i in infos if i.get("category") == "Status"]
    setup = [i for i in st if i.get("target") in ("self", "adjacentAllyOrSelf") and any((v or 0) > 0 for v in (i.get("boosts") or {}).values())]
    b = lambda k: float(any((i.get("boosts") or {}).get(k, 0) > 0 for i in setup))
    names = set(moves)
    return [
        float(len(st)), float(sum(i.get("category") == "Physical" for i in att)), float(sum(i.get("category") == "Special" for i in att)),
        float(bool(setup)), b("atk"), b("spa"), b("spe"), b("def") + b("spd"),
        float(any(i.get("heal") for i in infos) or bool(names & {"Rest", "Wish", "Strength Sap"})),
        float(any(i.get("switch") for i in infos)), float(any((i.get("priority") or 0) > 0 for i in att)),
        float(sum("contact" in (i.get("flags") or []) for i in att) >= 2), float(any(i.get("weather") for i in infos)),
        float(any(i.get("side") in sp.SCREENS for i in infos)), float(any(any((v or 0) < 0 for v in (i.get("self_boosts") or {}).values()) for i in att)),
        float(any(i.get("recoil") for i in att)), float(any(i.get("pseudo") == "trickroom" for i in infos)),
        float(bool(names & {"Trick", "Switcheroo"})), float(bool(names & {"Protect", "Detect"})), float(bool(names & {"Acrobatics", "Knock Off"})),
        float(any(i.get("hazard") or i.get("side") in sp.HAZARDS for i in infos)), float(any(i.get("charge") for i in att)),
    ]


# ---------------------------------------------------------------- abilities
def ability_rows(ref, it, speeds, prior):
    R = ratings()["abilities"]
    offered = it["offered"]
    rt = [R.get(a, {}).get("rating", np.nan) for a, _ in offered]
    best = np.nanmax(rt) if not all(np.isnan(rt)) else np.nan
    strong = strong_attacks(ref, it["info"]["learn"])
    rows = []
    for i, ((a, key), r) in enumerate(zip(offered, rt)):
        others = [x for j, x in enumerate(rt) if j != i and not np.isnan(x)]
        on = set(R.get(a, {}).get("on") or [])
        pm, pc = prior.get(a, (np.nan, 0))
        boost = [lm2.ability_boost([a], m, it["mon"]["types"]) for m in strong]
        rows.append([r, r - best, (r - max(others)) if others else 0.0, float(len(offered)), float(key == "H"), float(i), pm, float(pc),
                     float(sum(boost)), float(np.mean(boost)) if boost else 0.0, *[float(h in on) for h in AB_ON], *mon_vec(it, speeds)])
    return np.array(rows, np.float32)


def ability_prior(items):
    s, c = Counter(), Counter()
    for it in items:
        for a, _ in it["offered"]:
            c[a] += 1
            s[a] += it["ab"].get(a, 0.0)
    return s, c


def ab_prior_of(s, c, leave_out=None):
    def f(it):
        out = {}
        for a, _ in it["offered"]:
            own = it["ab"].get(a, 0.0) if leave_out else 0.0
            n = c[a] - (1 if leave_out else 0)
            out[a] = ((s[a] - own) / n, n) if n > 0 else (np.nan, 0)
        return out
    return f


def fit_reg(X, y, w=None, cat=None):
    from sklearn.ensemble import HistGradientBoostingRegressor
    reg = HistGradientBoostingRegressor(max_iter=400, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=20, l2_regularization=1.0,
                                        categorical_features=cat, random_state=0)
    reg.fit(X, y, sample_weight=w)
    return reg


def fit_clf(X, y, w):
    from sklearn.ensemble import HistGradientBoostingClassifier
    clf = HistGradientBoostingClassifier(max_iter=300, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=10, l2_regularization=1.0, random_state=0)
    clf.fit(X, y, sample_weight=w)
    return clf


# ---------------------------------------------------------------- items
def item_mon_vec(ref, it, speeds, moves):
    m = it["mon"]
    types = m["types"]
    ab = {a for a, _ in it["offered"]}
    weak = [t for t in TYPES if md.effectiveness(t, types) > 1]
    return [*mon_vec(it, speeds), *[float(t in types) for t in TYPES], float(md.effectiveness("Ground", types) > 1), float(len(weak)),
            float(bool(ab & ORB)), float("Unburden" in ab), float("Klutz" in ab), float(bool(ab & {"Magic Guard", "Poison Heal"})),
            *move_facts(ref, moves)]


def item_rows(ref, it, speeds, moves, game, prior):
    base = item_mon_vec(ref, it, speeds, moves)
    I = ratings()["items"]
    rows = []
    for k, name in enumerate(game):
        pm, pc = prior.get(name, (0.0, 0))
        info = I.get(name, {})
        rows.append([float(k), pm, float(pc), float(info.get("choice", False)), float(info.get("berry", False)), *base])
    return np.array(rows, np.float32)


def item_prior(items, game):
    s, c = Counter(), Counter()
    for it in items:
        if not it["items"]:
            continue
        for g in game:
            c[g] += 1
            s[g] += it["items"].get(g, 0.0)
    return s, c


def item_prior_of(s, c, leave_out=False):
    def f(it):
        out = {}
        for g in c:
            own = it["items"].get(g, 0.0) if leave_out and it["items"] else 0.0
            n = c[g] - (1 if leave_out and it["items"] else 0)
            out[g] = ((s[g] - own) / n, n) if n > 0 else (0.0, 0)
        return out
    return f


JUNK = {"Iron Ball", "Lagging Tail", "Sticky Barb", "Full Incense", "Ring Target"}


def item_allowed(ref, it, moves, name):
    """set_predictor.py's rules that do not depend on the role"""
    infos = [ref["moves"].get(m) or {} for m in moves]
    types = it["mon"]["types"]
    ab = {a for a, _ in it["offered"]}
    if name in JUNK or sp.NOT_BATTLE.search(name):
        return False
    if name.startswith("Choice") and any(i.get("category") == "Status" for i in infos):
        return False
    if name == "Eviolite" and not it["info"]["nfe"] or name == "Black Sludge" and "Poison" not in types:
        return False
    if name == "Air Balloon" and not md.effectiveness("Ground", types) > 1:
        return False
    if name == "Light Clay" and not any(i.get("side") in sp.SCREENS for i in infos):
        return False
    if name in sp.WEATHER_ROCK and not any(i.get("weather") for i in infos):
        return False
    if name in ("Toxic Orb", "Flame Orb") and not ab & ORB:
        return False
    if name == "White Herb" and not any(any((v or 0) < 0 for v in (i.get("self_boosts") or {}).values()) for i in infos):
        return False
    return True


# ---------------------------------------------------------------- nature and role
def spread_vec(ref, it, speeds, moves):
    ab = {a for a, _ in it["offered"]}
    R = ratings()["abilities"]
    on = set().union(*[set(R.get(a, {}).get("on") or []) for a in ab]) if ab else set()
    return [*mon_vec(it, speeds), *move_facts(ref, moves), float(bool(ab & SPEED_ABILITIES)), float("onModifyAtk" in on), float("onModifySpA" in on),
            float(bool(ab & {"Huge Power", "Pure Power"})), float(bool(ab & {"Intimidate", "Regenerator"}))]


def class_rows(items, key, vec, classes):
    X, y, w = [], [], []
    for it, v in items:
        for c, share in it[key].items():
            if c in classes and share >= 0.01:
                X.append(v)
                y.append(classes.index(c))
                w.append(share)
    return np.array(X, np.float32), np.array(y), np.array(w)


# ---------------------------------------------------------------- the old way (set_predictor.py), fitted on the training folds
def old_ability(train, it):
    pick, offered = Counter(), Counter()
    for t in train:
        for a in set(t["info"]["abilities"]):
            offered[sp.nid(a)] += 1
            pick[sp.nid(a)] += t["ab"].get(a, 0.0)
    rate = {a: pick[a] / offered[a] for a in offered if offered[a] >= 2}
    return max(it["offered"], key=lambda x: rate.get(sp.nid(x[0]), 0.3))[0]


def old_item_model(ref, train, game):
    IX, IY = [], []
    for t in train:
        if not t["items"]:
            continue
        IX.append(sp.item_vec(t["mon"], t["info"]["nfe"], t["real_moves"], ref["moves"]))
        IY.append(np.array([t["items"].get(g, 0.0) for g in game]))
    IX, IY = np.array(IX), np.array(IY)
    keep = IY.sum(0) > 0
    IB = np.zeros((len(sp.ITEM_FEATS), len(game)))
    IB[:, keep] = sp.softmax_fit(IX, IY[:, keep], np.ones(len(IX)))
    IB[0, ~keep] = -8.0
    return IB


def old_role_model(train):
    RX, RY = [], []
    for t in train:
        if t["roles"]:
            RX.append(sp.role_vec(t["mon"]))
            RY.append(np.array([t["roles"].get(r, 0.0) for r in ROLES]))
    return sp.softmax_fit(np.array(RX), np.array(RY), np.ones(len(RX)))


# ---------------------------------------------------------------- test
def guessed_moves(ref, train, test):
    """the moves the set model v2 (trained on the training folds) guesses for the test Pokemon: its 4 best"""
    s_, c_ = sm2.priors_from(train)
    X, y, _ = sm2.build(ref, train, sm2.leave_one_out(s_, c_))
    mm = sm2.fit(X, y)
    out = {}
    for it in test:
        info = it["info"]
        names, Xm = sm2.rows_for_mon(ref, info["learn"], it["mon"], info.get("abilities") or [], sm2.fixed(s_, c_)(it))
        sc = mm.predict(Xm)
        out[it["name"]] = [names[i] for i in np.argsort(-sc)[:4]]
    return out


def cmd_test(args):
    for kind in ("singles", "doubles"):
        ref, items, game, speeds = collect(kind)
        rng = np.random.default_rng(0)                         # the same folds as set_model2.py and set_predictor.py
        fold = rng.integers(0, 5, len(items))
        H = Counter()
        for k in range(5):
            tr = [it for i, it in enumerate(items) if fold[i] != k]
            te = [it for i, it in enumerate(items) if fold[i] == k]
            gm = guessed_moves(ref, tr, te)
            # abilities
            s_, c_ = ability_prior(tr)
            X = np.vstack([ability_rows(ref, t, speeds, ab_prior_of(s_, c_, True)(t)) for t in tr])
            y = np.concatenate([[t["ab"].get(a, 0.0) for a, _ in t["offered"]] for t in tr])
            am = fit_reg(X, y)
            for t in te:
                if len(t["offered"]) < 2 or not sum(t["ab"].values()):
                    continue
                real = max(t["ab"], key=t["ab"].get)
                sc = am.predict(ability_rows(ref, t, speeds, ab_prior_of(s_, c_)(t)))
                new = t["offered"][int(np.argmax(sc))][0]
                R = ratings()["abilities"]
                H["ab_n"] += 1
                H["ab_new"] += new == real
                H["ab_old"] += old_ability(tr, t) == real
                H["ab_rating"] += max(t["offered"], key=lambda x: R.get(x[0], {}).get("rating", 0))[0] == real
                H["ab_slot0"] += t["offered"][0][0] == real
                H["ab_new_used"] += t["ab"].get(new, 0) >= 0.1
            # items
            s_, c_ = item_prior(tr, game)
            X, y, cat = [], [], [0]
            for t in tr:
                if t["items"]:
                    X.append(item_rows(ref, t, speeds, t["real_moves"], game, item_prior_of(s_, c_, True)(t)))
                    y.append([t["items"].get(g, 0.0) for g in game])
            im = fit_reg(np.vstack(X), np.concatenate(y), cat=cat)
            IB = old_item_model(ref, tr, game)
            for t in te:
                if not t["items"]:
                    continue
                mv = gm[t["name"]]
                real = max(t["items"], key=t["items"].get)
                ok = [item_allowed(ref, t, mv, g) for g in game]
                sc = im.predict(item_rows(ref, t, speeds, mv, game, item_prior_of(s_, c_)(t)))
                sc = np.where(ok, sc, -9)
                old = np.array(sp.item_vec(t["mon"], t["info"]["nfe"], mv, ref["moves"])) @ IB
                old = np.where(ok, old, -99)
                new_i, old_i = game[int(np.argmax(sc))], game[int(np.argmax(old))]
                top3 = [game[i] for i in np.argsort(-sc)[:3]]
                H["it_n"] += 1
                H["it_new"] += new_i == real
                H["it_old"] += old_i == real
                H["it_new3"] += real in top3
                H["it_new_used"] += t["items"].get(new_i, 0) >= 0.1
                H["it_old_used"] += t["items"].get(old_i, 0) >= 0.1
            # nature and role
            trv = [(t, spread_vec(ref, t, speeds, t["real_moves"])) for t in tr]
            Xn, yn, wn = class_rows(trv, "nat", None, NATURES)
            nm = fit_clf(Xn, yn, wn)
            Xr, yr, wr = class_rows(trv, "roles", None, ROLES)
            rm = fit_clf(Xr, yr, wr)
            RB = old_role_model(tr)
            for t in te:
                if not t["nat"] or not t["roles"]:
                    continue
                v = np.array([spread_vec(ref, t, speeds, gm[t["name"]])], np.float32)
                real_n, real_r = max(t["nat"], key=t["nat"].get), max(t["roles"], key=t["roles"].get)
                new_n = NATURES[nm.classes_[int(np.argmax(nm.predict_proba(v)[0]))]]
                new_r = ROLES[rm.classes_[int(np.argmax(rm.predict_proba(v)[0]))]]
                old_r = ROLES[int(np.argmax(np.array(sp.role_vec(t["mon"])) @ RB))]
                old_n = sp.ev_spread(old_r, t["mon"])[0]
                H["sp_n"] += 1
                H["nat_new"] += new_n == real_n
                H["nat_old"] += old_n == real_n
                H["role_new"] += new_r == real_r
                H["role_old"] += old_r == real_r
                H["nat_new_used"] += t["nat"].get(new_n, 0) >= 0.1
                H["nat_old_used"] += t["nat"].get(old_n, 0) >= 0.1
            print("  %s fold %d done" % (kind, k + 1), file=sys.stderr)
        p = lambda a, n: "%.1f %%" % (100 * H[a] / max(1, H[n]))
        print("%s, unseen Pokemon (guessed moves):" % kind)
        print("  ability right (of %d with a choice): trees %s, old %s, best Showdown rating %s, first slot %s; trees' pick used by 10 %%+: %s" % (
            H["ab_n"], p("ab_new", "ab_n"), p("ab_old", "ab_n"), p("ab_rating", "ab_n"), p("ab_slot0", "ab_n"), p("ab_new_used", "ab_n")))
        print("  item right (of %d): trees %s (real one in its top 3: %s), old %s; pick held by 10 %%+: trees %s, old %s" % (
            H["it_n"], p("it_new", "it_n"), p("it_new3", "it_n"), p("it_old", "it_n"), p("it_new_used", "it_n"), p("it_old_used", "it_n")))
        print("  nature right (of %d): trees %s, old %s; used by 10 %%+: trees %s, old %s. EV role right: trees %s, old %s" % (
            H["sp_n"], p("nat_new", "sp_n"), p("nat_old", "sp_n"), p("nat_new_used", "sp_n"), p("nat_old_used", "sp_n"),
            p("role_new", "sp_n"), p("role_old", "sp_n")))


def cmd_train(args):
    """only the ability trees: in the test above they beat the old way (singles 76 % vs 66 %, doubles 74 % vs 69 %); for the
    item, the nature and the EV role no variant was clearly better than set_predictor.py's own models, so those stay"""
    out = {}
    for kind in ("singles", "doubles"):
        ref, items, game, speeds = collect(kind)
        s_, c_ = ability_prior(items)
        X = np.vstack([ability_rows(ref, t, speeds, ab_prior_of(s_, c_, True)(t)) for t in items])
        y = np.concatenate([[t["ab"].get(a, 0.0) for a, _ in t["offered"]] for t in items])
        out[kind] = {"ability": fit_reg(X, y), "ab_sum": dict(s_), "ab_count": dict(c_), "speeds": speeds}
    with open(MODEL, "wb") as f:
        pickle.dump(out, f)
    print("->", MODEL)


def ability_scores(M, kind, ref, offered, info, mon):
    """our Pokemon: the trees' share for each official ability it can have (None for our own abilities)"""
    K = M[kind]
    it = {"offered": offered, "info": info, "mon": mon}
    s_, c_ = Counter(K["ab_sum"]), Counter(K["ab_count"])
    sc = K["ability"].predict(ability_rows(ref, it, K["speeds"], ab_prior_of(s_, c_)(it)))
    R = ratings()["abilities"]
    return [float(min(1.0, max(0.0, v))) if a in R else None for (a, _), v in zip(offered, sc)]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("test")
    sub.add_parser("train")
    args = ap.parse_args()
    {"test": cmd_test, "train": cmd_train}[args.cmd](args)


if __name__ == "__main__":
    main()
