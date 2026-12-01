#!/usr/bin/env python3
"""Partner model: which Pokemon players put on the same team (1 Dec 2026, Arvind: "Hva med selve team comp å velge 6
mons for et lag som passer godt sammen og generell teambuilding hjelp").

Data: Smogon's Pokemon Champions usage (the same monthly files as scripts/set_predictor.py): for every Pokemon, how often
each other Pokemon was on its team ("Teammates"), weighted by player rating. Singles = Champions OU + BSS (~195,000
battles), doubles = Champions VGC (~1.9 million battles). For a pair A, B the target is the lift: how much more often they
are together than if teams were random (log2; 0 = by chance, +1 = twice as often).

What the model sees is everything but the names: both Pokemon's stats, types, what hits them hard, their abilities' kind
(weather, terrain, Intimidate, Regenerator ...), what their movepools can do (hazards, hazard removal, pivoting, Trick
Room, Tailwind, Fake Out, redirection, screens, setup, recovery, priority ...), and the pair: weaknesses they share, how
many of one's weaknesses the other resists, weather setter + weather user, Trick Room setter + slow partner, speed gap.

Rule written BEFORE the first result (1 Dec 2026): on Pokemon it never saw (5 folds by evolution family), for each unseen
Pokemon its candidate partners are ranked by the model and by a hand rule (resists each other's weaknesses, shares few,
weather and Trick Room fits); the model is used by the team helper if its mean rank correlation with the real lift is at
least 0.05 higher than the hand rule's AND it finds more of the real top 10 partners. Otherwise the hand rule is used.

    python scripts/team_model.py test       # the folds and the comparison
    python scripts/team_model.py train      # -> data/engine/team_model.pkl
    python scripts/team_model.py predict    # -> site/partners.json (our Pokemon, singles and doubles)
"""
import argparse
import json
import pickle
import re
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np

import moveset_data as md
import set_predictor as sp
from dexlib import ROOT

MODEL = ROOT / "data" / "engine" / "team_model.pkl"
OUT = ROOT / "site" / "partners.json"
TYPES = md.TYPES
FORMATS = {"singles": re.compile(r"^gen9champions(ou|bss\w*)$"), "doubles": re.compile(r"^gen9champions(vgc\w*)$")}
WEATHER_SET = {"rain": {"Drizzle", "Primordial Sea"}, "sun": {"Drought", "Desolate Land", "Orichalcum Pulse"}, "sand": {"Sand Stream"},
               "snow": {"Snow Warning"}}
WEATHER_USE = {"rain": {"Swift Swim", "Rain Dish", "Hydration", "Dry Skin"}, "sun": {"Chlorophyll", "Solar Power", "Protosynthesis", "Flower Gift", "Leaf Guard"},
               "sand": {"Sand Rush", "Sand Force", "Sand Veil"}, "snow": {"Slush Rush", "Ice Body", "Snow Cloak"}}
WEATHER_MOVE = {"rain": "Rain Dance", "sun": "Sunny Day", "sand": "Sandstorm", "snow": "Snowscape"}
TERRAIN = {"Electric Surge", "Psychic Surge", "Grassy Surge", "Misty Surge", "Hadron Engine"}
MOVES = {
    "rocks": {"Stealth Rock"}, "spikes": {"Spikes", "Toxic Spikes", "Sticky Web"}, "removal": {"Rapid Spin", "Defog", "Mortal Spin", "Tidy Up", "Court Change"},
    "pivot": {"U-turn", "Volt Switch", "Flip Turn", "Parting Shot", "Teleport", "Chilly Reception", "Shed Tail"}, "trickroom": {"Trick Room"},
    "tailwind": {"Tailwind"}, "fakeout": {"Fake Out"}, "redirect": {"Follow Me", "Rage Powder", "Ally Switch"},
    "screens": {"Reflect", "Light Screen", "Aurora Veil"}, "setup": {"Swords Dance", "Nasty Plot", "Dragon Dance", "Calm Mind", "Quiver Dance",
    "Shell Smash", "Bulk Up", "Iron Defense", "Coil", "Shift Gear", "Victory Dance", "Tidy Up"},
    "recovery": {"Recover", "Roost", "Slack Off", "Soft-Boiled", "Synthesis", "Moonlight", "Morning Sun", "Shore Up", "Milk Drink", "Strength Sap"},
    "wish": {"Wish"}, "knock": {"Knock Off"}, "burn": {"Will-O-Wisp"}, "para": {"Thunder Wave", "Glare", "Nuzzle"}, "sleep": {"Spore", "Sleep Powder", "Yawn"},
    "priority": {"Extreme Speed", "Sucker Punch", "Aqua Jet", "Ice Shard", "Bullet Punch", "Mach Punch", "Shadow Sneak", "Grassy Glide", "Jet Punch", "Quick Attack"},
    "spread": {"Earthquake", "Rock Slide", "Heat Wave", "Dazzling Gleam", "Hyper Voice", "Blizzard", "Muddy Water", "Discharge", "Surf", "Make It Rain", "Bleakwind Storm"},
    "protect": {"Protect", "Detect", "Spiky Shield", "King's Shield", "Baneful Bunker", "Silk Trap", "Burning Bulwark"},
    "helping": {"Helping Hand"}, "taunt": {"Taunt", "Encore"}, "phaze": {"Roar", "Whirlwind", "Dragon Tail", "Circle Throw"},
}
ROLE_KEYS = list(MOVES)
_REF = None


def ref_moves():
    global _REF
    if _REF is None:
        _REF = md.load()["moves"]
    return _REF


def nid(s):
    return sp.nid(s)


def weakness(types):
    return np.array([md.effectiveness(t, types) for t in TYPES], float)


def mon_info(stats, types, abilities, learn):
    """everything the model knows about one Pokemon (no name)"""
    m = sp.mon_feats(stats, types)
    ab = set(a for a in abilities if a)
    learn = set(learn)
    w = weakness(types)
    roles = {k: float(bool(v & learn)) for k, v in MOVES.items()}
    sets = {k: float(bool(v & ab)) for k, v in WEATHER_SET.items()}
    uses = {k: float(bool(WEATHER_USE[k] & ab)) for k in WEATHER_USE}
    for k, mv in WEATHER_MOVE.items():
        sets[k] = max(sets[k], 0.5 * float(mv in learn))
    R = ref_moves()
    att_types = {i.get("type") for n in learn for i in [R.get(n) or {}] if i.get("category") in ("Physical", "Special") and (i.get("power") or 0) >= 60}
    cover = np.array([max([md.effectiveness(a, [t]) for a in att_types] or [1]) for t in TYPES], float)
    vec = [m["hp"], m["atk"], m["def"], m["spa"], m["spd"], m["spe"], m["bst"], m["phys"], m["bulk"], *[float(t in types) for t in TYPES],
           *w, *[roles[k] for k in ROLE_KEYS], *[sets[k] for k in WEATHER_SET], *[uses[k] for k in WEATHER_USE],
           float(bool(ab & TERRAIN)), float("Intimidate" in ab), float("Regenerator" in ab), float("Levitate" in ab),
           float((cover >= 2).sum()), float(len(learn))]
    return {"vec": np.array(vec, np.float32), "weak": w, "types": list(types), "spe": m["spe"], "roles": roles, "sets": sets, "uses": uses,
            "cover": cover}


def pair_vec(a, b):
    shared = float(((a["weak"] >= 2) & (b["weak"] >= 2)).sum())
    a_covers_b = float(((b["weak"] >= 2) & (a["weak"] <= 0.5)).sum())
    b_covers_a = float(((a["weak"] >= 2) & (b["weak"] <= 0.5)).sum())
    weather = max(max(a["sets"][k] * b["uses"][k], b["sets"][k] * a["uses"][k]) for k in WEATHER_SET)
    tr = max(a["roles"]["trickroom"] * float(b["spe"] <= 60), b["roles"]["trickroom"] * float(a["spe"] <= 60))
    both_cover = float(((a["cover"] >= 2) | (b["cover"] >= 2)).sum())
    return np.concatenate([a["vec"], b["vec"], np.abs(a["vec"][:9] - b["vec"][:9]),
                           [shared, a_covers_b, b_covers_a, a_covers_b + b_covers_a, weather, tr, abs(a["spe"] - b["spe"]), both_cover,
                            float(bool(set(a["types"]) & set(b["types"])))]]).astype(np.float32)


def hand_rule(a, b):
    """the baseline: cover each other's weaknesses, share few, weather and Trick Room fits"""
    return (float(((b["weak"] >= 2) & (a["weak"] <= 0.5)).sum()) + float(((a["weak"] >= 2) & (b["weak"] <= 0.5)).sum())
            - 1.5 * float(((a["weak"] >= 2) & (b["weak"] >= 2)).sum()) - 0.5 * float(bool(set(a["types"]) & set(b["types"])))
            + 2 * max(max(a["sets"][k] * b["uses"][k], b["sets"][k] * a["uses"][k]) for k in WEATHER_SET)
            + 1.5 * max(a["roles"]["trickroom"] * float(b["spe"] <= 60), b["roles"]["trickroom"] * float(a["spe"] <= 60)))


# ---------------------------------------------------------------- data
def load_pairs(kind):
    """{(A, B): (log2 lift, expected count)} and each Pokemon's team weight, summed over the kind's formats"""
    month, names = sp.latest_month()
    W = defaultdict(float)
    T = defaultdict(float)
    for fmt in names:
        if not FORMATS[kind].match(fmt):
            continue
        data = json.loads(sp.fetch(sp.STATS_URL + "%s/chaos/%s-1500.json" % (month, fmt), "%s_%s-1500.json" % (month, fmt)))["data"]
        for a, v in data.items():
            W[a] += sum(v["Abilities"].values())
            for b, x in (v.get("Teammates") or {}).items():
                T[(a, b)] += x
    N = sum(W.values()) / 6.0
    out = {}
    for (a, b), x in T.items():
        if a < b and W[a] > 0 and W[b] > 0:
            exp = W[a] * W[b] / N
            y = (T[(a, b)] + T.get((b, a), x)) / 2
            if exp >= 8:
                out[(a, b)] = (float(np.log2((y + 1) / (exp + 1))), exp)
    return out, W


def official_infos(names):
    ref = md.load()
    dex = sp.pokedex()
    out = {}
    for n in names:
        oi = sp.official_info(ref, dex, n)
        if oi and oi["learn"]:
            out[n] = mon_info(oi["stats"], oi["types"], oi["abilities"], oi["learn"])
            out[n]["family"] = family(dex, n)
    return out


def family(dex, name):
    e = dex.get(nid(name)) or {}
    base = e.get("baseSpecies") or name
    e = dex.get(nid(base)) or e
    seen = set()
    while e.get("prevo") and e["prevo"] not in seen:
        seen.add(e["prevo"])
        e = dex.get(nid(e["prevo"])) or {}
    return nid(e.get("name") or base)


def fit(X, y, w):
    from sklearn.ensemble import HistGradientBoostingRegressor
    m = HistGradientBoostingRegressor(max_iter=400, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=40, l2_regularization=1.0, random_state=0)
    return m.fit(X, y, sample_weight=w)


def spearman(a, b):
    ra, rb = np.argsort(np.argsort(a)), np.argsort(np.argsort(b))
    return float(np.corrcoef(ra, rb)[0, 1]) if len(a) > 2 else np.nan


def cmd_test(args):
    for kind in ("singles", "doubles"):
        pairs, W = load_pairs(kind)
        infos = official_infos({n for p in pairs for n in p})
        pairs = {p: v for p, v in pairs.items() if p[0] in infos and p[1] in infos}
        fams = sorted({i["family"] for i in infos.values()})
        fold = dict(zip(fams, np.random.default_rng(0).integers(0, 5, len(fams))))
        res = defaultdict(list)
        for k in range(5):
            test_mons = {n for n, i in infos.items() if fold[i["family"]] == k}
            train = [(p, v) for p, v in pairs.items() if p[0] not in test_mons and p[1] not in test_mons]
            X = np.vstack([pair_vec(infos[a], infos[b]) for (a, b), _ in train] + [pair_vec(infos[b], infos[a]) for (a, b), _ in train])
            y = np.array([v[0] for _, v in train] * 2)
            w = np.sqrt(np.array([v[1] for _, v in train] * 2))
            model = fit(X, y, w)
            by_mon = defaultdict(list)
            for (a, b), v in pairs.items():
                if a in test_mons:
                    by_mon[a].append((b, v[0]))
                if b in test_mons:
                    by_mon[b].append((a, v[0]))
            for a, lst in by_mon.items():
                if len(lst) < 15:
                    continue
                real = np.array([v for _, v in lst])
                mod = model.predict(np.vstack([pair_vec(infos[a], infos[b]) for b, _ in lst]))
                hand = np.array([hand_rule(infos[a], infos[b]) for b, _ in lst])
                top = set(np.argsort(-real)[:10])
                res["model_rho"].append(spearman(mod, real))
                res["hand_rho"].append(spearman(hand, real))
                res["model_top10"].append(len(top & set(np.argsort(-mod)[:10])) / 10)
                res["hand_top10"].append(len(top & set(np.argsort(-hand)[:10])) / 10)
            print("  %s fold %d: %d test Pokemon" % (kind, k + 1, len(res["model_rho"])), file=sys.stderr)
        m = {k: float(np.nanmean(v)) for k, v in res.items()}
        passed = m["model_rho"] >= m["hand_rho"] + 0.05 and m["model_top10"] > m["hand_top10"]
        print("%s: %d pairs, %d unseen Pokemon. Rank correlation with the real lift: model %.3f, hand rule %.3f. Real top-10 partners found: model %.1f %%, hand rule %.1f %% -> %s" % (
            kind, len(pairs), len(res["model_rho"]), m["model_rho"], m["hand_rho"], 100 * m["model_top10"], 100 * m["hand_top10"],
            "PASSED (use the model)" if passed else "not passed (use the hand rule)"))


def cmd_train(args):
    """1 Dec 2026 test (unseen Pokemon): singles rank correlation 0.178 vs hand rule 0.114, real top-10 partners 15.9 % vs
    15.7 %; doubles 0.349 vs 0.150, 15.2 % vs 8.8 %: PASSED in both"""
    out = {}
    for kind in ("singles", "doubles"):
        pairs, W = load_pairs(kind)
        infos = official_infos({n for p in pairs for n in p})
        pairs = {p: v for p, v in pairs.items() if p[0] in infos and p[1] in infos}
        X = np.vstack([pair_vec(infos[a], infos[b]) for (a, b) in pairs] + [pair_vec(infos[b], infos[a]) for (a, b) in pairs])
        y = np.array([v[0] for v in pairs.values()] * 2)
        w = np.sqrt(np.array([v[1] for v in pairs.values()] * 2))
        out[kind] = fit(X, y, w)
    with open(MODEL, "wb") as f:
        pickle.dump(out, f)
    print("->", MODEL, MODEL.stat().st_size // 1024, "KB")


def cmd_predict(args):
    """our Pokemon (every one with types, stats and moves): the predicted lift of every pair, both formats"""
    import yaml
    import dexlib
    models = pickle.loads(MODEL.read_bytes())
    species = {p.stem: yaml.safe_load(p.read_text(encoding="utf-8")) or {} for p in sorted(dexlib.SPECIES_DIR.glob("*.yaml"))}
    prevo = {e["into"]: sid for sid, d in species.items() for e in d.get("evolutions") or [] if isinstance(e, dict) and e.get("into") in species}
    infos = {}
    for sid, d in species.items():
        if not d.get("types") or dexlib.bst(d) is None:
            continue
        learn = sp.our_learnable(sid, species, prevo)
        if not learn:
            continue
        ab = d.get("abilities") or {}
        infos[sid] = mon_info(d["base_stats"], d["types"], [ab.get(k) for k in ("primary", "secondary", "hidden")] if isinstance(ab, dict) else [], learn)
    ids = sorted(infos)
    out = {"made": "scripts/team_model.py: who real players put on the same team (Smogon's Champions usage), learned from everything but the names",
           "test": {"singles": [0.178, 0.114], "doubles": [0.349, 0.150]}, "kinds": {}}
    n = len(ids)
    for kind, model in models.items():
        X1, X2 = [], []
        for i in range(n):
            for j in range(i + 1, n):
                X1.append(pair_vec(infos[ids[i]], infos[ids[j]]))
                X2.append(pair_vec(infos[ids[j]], infos[ids[i]]))
        v = (model.predict(np.vstack(X1)) + model.predict(np.vstack(X2))) / 2
        out["kinds"][kind] = {"ids": ids, "lift": [round(float(x), 2) for x in v]}
    OUT.write_text(json.dumps(out, separators=(",", ":")) + "\n", encoding="utf-8")
    print("%d Pokemon, %d pairs -> %s (%d KB)" % (n, n * (n - 1) // 2, OUT, OUT.stat().st_size // 1024))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    for c in ("test", "train", "predict"):
        sub.add_parser(c)
    args = ap.parse_args()
    {"test": cmd_test, "train": cmd_train, "predict": cmd_predict}[args.cmd](args)


if __name__ == "__main__":
    main()
