#!/usr/bin/env python3
"""Team synergy from the balance battles (1 Dec 2026, Arvind: "be sure to analyse team synergi og synergy between pokemon.
there might me korrelation in win% when you have slow mons and trick room setters for example. it could help us build
better teams").

    python scripts/sim_synergy.py singles.jsonl [doubles.jsonl] --pools pools_all.json [--site site/battle_balance.json]

Every battle of scripts/sim/run.js is two random teams. The same logistic regression as scripts/sim_analyze.py (who won,
from which Pokemon each side had) gets extra columns that describe a team as a whole: a Trick Room setter, how many slow
Pokemon, both together, a weather setter times the Pokemon that use that weather, Tailwind, screens times setup moves,
hazards, hazard removal, pivots, priority, shared weaknesses, coverage, and for doubles Fake Out, Intimidate,
redirection and spread moves. Because each Pokemon's own strength is in the same model, a team column only shows what
the COMBINATION adds beyond its members being strong ("Trick Room setter x slow Pokemon" = the extra win chance for each
slow Pokemon when the team also has a setter). Effects are shown as win-chance points (logit / 4 at even odds).
"""
import argparse
import json
from collections import Counter, defaultdict

import numpy as np
import yaml

import dexlib
import moveset_data as md
from dexlib import ROOT

SET_W = {"rain": {"drizzle", "primordialsea"}, "sun": {"drought", "desolateland", "orichalcumpulse"}, "sand": {"sandstream"}, "snow": {"snowwarning"}}
MOVE_W = {"rain": {"raindance"}, "sun": {"sunnyday"}, "sand": {"sandstorm"}, "snow": {"snowscape", "hail"}}
USE_W = {"rain": {"swiftswim", "raindish", "hydration", "dryskin"}, "sun": {"chlorophyll", "solarpower", "protosynthesis", "flowergift", "leafguard", "leafmane"},
         "sand": {"sandrush", "sandforce", "sandveil", "orebody"}, "snow": {"slushrush", "icebody", "snowcloak", "coldhearted", "arcticswimmer"}}
TYPE_W = {"rain": "Water", "sun": "Fire", "sand": "Rock", "snow": "Ice"}       # the type the weather helps (attacks or defence)
SETUP = {"swordsdance", "nastyplot", "dragondance", "calmmind", "bulkup", "quiverdance", "shellsmash", "agility", "coil", "shiftgear",
         "tidyup", "victorydance", "geomancy", "bellydrum", "workup", "growth", "honeclaws", "rockpolish", "autotomize", "curse", "tailglow"}
HAZARD = {"stealthrock", "spikes", "toxicspikes", "stickyweb"}
REMOVAL = {"rapidspin", "defog", "mortalspin", "tidyup", "courtchange"}
PIVOT = {"uturn", "voltswitch", "flipturn", "partingshot", "teleport", "chillyreception", "shedtail"}
SCREENS = {"reflect", "lightscreen", "auroraveil"}
SPEED_CTRL = {"icywind", "electroweb", "thunderwave", "rocktomb", "bulldoze", "scaryface", "stringshot", "glare", "nuzzle"}
REDIRECT = {"followme", "ragepowder", "spotlight"}
SLOW_NATURES = {"Brave", "Quiet", "Relaxed", "Sassy"}
NAMES = {}


def nid(s):
    return "".join(c for c in str(s).lower() if c.isalnum())


def species_facts(pools):
    """types and base speed of every Pokemon in the pools: ours from data/species, official from Showdown's pokedex"""
    pdx = json.loads((ROOT / ".cache" / "sets" / "pokedex.json").read_text(encoding="utf-8"))
    facts = {}
    for p in pools:
        sid = p["sid"]
        NAMES[sid] = p["species"]
        if sid.startswith("off:"):
            e = pdx.get(sid[4:]) or pdx.get(nid(p["species"]))
            if e:
                facts[sid] = {"types": e["types"], "spe": e["baseStats"]["spe"]}
        else:
            f = dexlib.SPECIES_DIR / (sid + ".yaml")
            if f.exists():
                d = yaml.safe_load(f.read_text(encoding="utf-8")) or {}
                facts[sid] = {"types": d.get("types") or [], "spe": (d.get("base_stats") or {}).get("speed") or 0}
    return facts


def move_table():
    ref = md.load()
    out = {nid(k): {"type": v.get("type"), "cat": v.get("category"), "prio": v.get("priority") or 0, "target": v.get("target") or ""} for k, v in ref["moves"].items()}
    cm = yaml.safe_load((ROOT / "data" / "custom_moves.yaml").read_text(encoding="utf-8")) or []
    for m in (cm if isinstance(cm, list) else []):
        out[nid(m.get("name"))] = {"type": m.get("type"), "cat": m.get("category"), "prio": m.get("priority") or 0, "target": m.get("target") or ""}
    return out


# Only what a team has TOGETHER can be told apart from its members' own strength: a count over members ("slow Pokemon",
# "pivots") is the sum of per-Pokemon columns the model already has, so those are left out; combinations (setter x users)
# and team-wide facts (the worst shared weakness, coverage, any hazard setter) stay.
FEATURES_SINGLES = ["trick_room_x_slow", "rain_x_users", "sun_x_users", "sand_x_users", "snow_x_users", "screens_x_setup",
                    "hazards", "hazard_removal", "worst_shared_weakness", "types_hit_super_effectively"]
FEATURES_DOUBLES = FEATURES_SINGLES + ["redirection", "speed_control", "tailwind_x_fast"]


def team_features(members, facts, moves, doubles):
    f = Counter()
    infos = []
    for sid, s in members:
        fa = facts.get(sid)
        if not fa:
            continue
        mv = [nid(x) for x in s.get("moves") or []]
        ab = nid(s.get("ability") or "")
        slow = fa["spe"] <= 55 or (s.get("ivs") or {}).get("spe") == 0 or s.get("nature") in SLOW_NATURES
        infos.append((fa, mv, ab, slow))
    tr = any("trickroom" in mv for _, mv, _, _ in infos)
    n_slow = sum(1 for *_, slow in infos if slow)
    f["trick_room_setter"] = int(tr)
    f["slow_pokemon"] = n_slow
    f["trick_room_x_slow"] = int(tr) * n_slow
    for w in SET_W:
        setter = any(ab in SET_W[w] or set(mv) & MOVE_W[w] for _, mv, ab, _ in infos)
        users = 0
        for fa, mv, ab, _ in infos:
            attacks_t = any((moves.get(m) or {}).get("type") == TYPE_W[w] and (moves.get(m) or {}).get("cat") in ("Physical", "Special") for m in mv)
            if ab in USE_W[w] or (w in ("rain", "sun") and attacks_t) or (w in ("sand", "snow") and TYPE_W[w] in fa["types"]):
                users += 1
        f[w + "_setter"] = int(setter)
        f[w + "_x_users"] = int(setter) * users
    f["tailwind"] = int(any("tailwind" in mv or "sirostream" in mv for _, mv, _, _ in infos))
    n_setup = sum(1 for _, mv, _, _ in infos if set(mv) & SETUP)
    f["setup_pokemon"] = n_setup
    f["screens_x_setup"] = int(any(set(mv) & SCREENS for _, mv, _, _ in infos)) * n_setup
    f["hazards"] = int(any(set(mv) & HAZARD for _, mv, _, _ in infos))
    f["hazard_removal"] = int(any(set(mv) & REMOVAL for _, mv, _, _ in infos))
    f["pivots"] = sum(1 for _, mv, _, _ in infos if set(mv) & PIVOT)
    f["priority_users"] = sum(1 for _, mv, _, _ in infos if any((moves.get(m) or {}).get("prio", 0) > 0 and (moves.get(m) or {}).get("cat") in ("Physical", "Special") for m in mv))
    weak = Counter()
    for fa, *_ in infos:
        for t in md.TYPES:
            if md.effectiveness(t, fa["types"]) > 1:
                weak[t] += 1
    f["worst_shared_weakness"] = max(weak.values()) if weak else 0
    hit = set()
    for _, mv, _, _ in infos:
        for m in mv:
            x = moves.get(m) or {}
            if x.get("cat") in ("Physical", "Special") and x.get("type") in md.TYPES:
                hit |= {t for t in md.TYPES if md.effectiveness(x["type"], [t]) > 1}
    f["types_hit_super_effectively"] = len(hit)
    if doubles:
        f["fake_out"] = sum(1 for _, mv, _, _ in infos if "fakeout" in mv)
        f["intimidate"] = sum(1 for _, _, ab, _ in infos if ab == "intimidate")
        f["redirection"] = int(any(set(mv) & REDIRECT for _, mv, _, _ in infos))
        f["spread_attackers"] = sum(1 for _, mv, _, _ in infos if any((moves.get(m) or {}).get("target") in ("allAdjacentFoes", "allAdjacent") and (moves.get(m) or {}).get("cat") in ("Physical", "Special") for m in mv))
        f["speed_control"] = int(any(set(mv) & SPEED_CTRL for _, mv, _, _ in infos))
        n_fast = sum(1 for fa, *_ in infos if fa["spe"] >= 80)
        f["tailwind_x_fast"] = f["tailwind"] * n_fast
    return f


def fit(rows, feats, pool_sets, facts, moves, doubles, lam=1.0, lam_f=0.1):
    names = sorted({k.split("#")[0] for r in rows for k in r["a"] + r["b"]})
    ix = {n: i for i, n in enumerate(names)}
    m, k = len(names), len(feats)
    X = np.zeros((len(rows), m + k + 1), np.float32)
    y = np.zeros(len(rows))
    have = Counter()
    for i, r in enumerate(rows):
        for side, sign in (("a", 1), ("b", -1)):
            members = []
            for key in r[side]:
                sid, n = key.split("#")
                X[i, ix[sid]] += sign
                sets = pool_sets.get(sid) or []
                members.append((sid, sets[int(n)] if int(n) < len(sets) else {}))
            tf = team_features(members, facts, moves, doubles)
            for j, name in enumerate(feats):
                X[i, m + j] += sign * tf[name]
                if tf[name]:
                    have[name] += 1
        X[i, -1] = 1
        y[i] = r["winner"] == "A"
    reg = np.r_[np.full(m, lam), np.full(k, lam_f), 0]
    w = np.zeros(m + k + 1)
    Xd = X.astype(np.float64)
    for _ in range(50):
        p = 1 / (1 + np.exp(-Xd @ w))
        g = Xd.T @ (p - y) + reg * w
        H = (Xd * (p * (1 - p))[:, None]).T @ Xd + np.diag(reg)
        step = np.linalg.solve(H, g)
        w -= step
        if np.abs(step).max() < 1e-7:
            break
    se = np.sqrt(np.diag(np.linalg.inv(H)))
    teams = 2 * len(rows)
    out = []
    for j, name in enumerate(feats):
        b, s = float(w[m + j]), float(se[m + j])
        out.append({"feature": name, "logit": round(b, 4), "se": round(s, 4), "z": round(b / s, 2) if s else 0.0,
                    "points": round(100 * b / 4, 2), "ci95": [round(100 * (b - 1.96 * s) / 4, 2), round(100 * (b + 1.96 * s) / 4, 2)],
                    "teams_share": round(have[name] / teams, 3)})
    return out


SAY = {"trick_room_setter": "has a Trick Room setter", "slow_pokemon": "each slow Pokémon (base Speed 55 or less, or a slow Trick Room set)",
       "trick_room_x_slow": "each slow Pokémon WHEN the team also has a Trick Room setter", "rain_setter": "has a rain setter",
       "rain_x_users": "each rain user (Swift Swim, Water attacks...) with a rain setter", "sun_setter": "has a sun setter",
       "sun_x_users": "each sun user (Chlorophyll, Fire attacks...) with a sun setter", "sand_setter": "has a sand setter",
       "sand_x_users": "each sand user (Sand Rush, Rock types...) with a sand setter", "snow_setter": "has a snow setter",
       "snow_x_users": "each snow user (Slush Rush, Ice types...) with a snow setter", "tailwind": "has Tailwind",
       "screens_x_setup": "each setup Pokémon with a screen setter", "setup_pokemon": "each Pokémon with a boosting move",
       "hazards": "lays hazards (Stealth Rock, Spikes...)", "hazard_removal": "can clear hazards", "pivots": "each pivot (U-turn, Volt Switch...)",
       "priority_users": "each Pokémon with a priority attack", "worst_shared_weakness": "each extra Pokémon weak to the same type",
       "types_hit_super_effectively": "each type the team can hit super-effectively", "fake_out": "each Fake Out user", "intimidate": "each Intimidate",
       "redirection": "has Follow Me / Rage Powder", "spread_attackers": "each Pokémon with a spread attack", "speed_control": "has speed control (Icy Wind, Thunder Wave...)",
       "tailwind_x_fast": "each fast Pokémon (base Speed 80+) with Tailwind"}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--pools", required=True)
    ap.add_argument("--site")
    ap.add_argument("--controlled", help="results of scripts/sim/synergy_test.js (one JSON line per test) to show with --site")
    args = ap.parse_args()
    pools = json.load(open(args.pools, encoding="utf-8"))
    moves = move_table()
    result = {}
    for path in args.files:
        rows = [json.loads(l) for l in open(path, encoding="utf-8")]
        rows = [r for r in rows if r.get("winner") in ("A", "B")]
        kind = rows[0]["kind"]
        pool = pools[kind]
        facts = species_facts(pool)
        sets = {p["sid"]: p["sets"] for p in pool}
        feats = FEATURES_DOUBLES if kind == "doubles" else FEATURES_SINGLES
        res = [x for x in fit(rows, feats, sets, facts, moves, kind == "doubles") if x["teams_share"] > 0]
        result[kind] = res
        print("== %s: %d battles" % (kind, len(rows)))
        for x in sorted(res, key=lambda x: -abs(x["z"])):
            print("   %-30s %+6.2f win points (%+.2f..%+.2f)  z %+6.1f  in %4.1f %% of teams" % (x["feature"], x["points"], x["ci95"][0], x["ci95"][1], x["z"], 100 * x["teams_share"]))
    if args.site:
        data = json.load(open(args.site, encoding="utf-8"))
        for kind, res in result.items():
            data["kinds"].setdefault(kind, {})["synergy"] = [dict(x, say=SAY.get(x["feature"], x["feature"])) for x in res]
        if args.controlled:
            for kind in data["kinds"]:
                data["kinds"][kind]["controlled"] = []
            for line in open(args.controlled, encoding="utf-8"):
                line = line.strip()
                if line.startswith("{"):
                    c = json.loads(line)
                    data["kinds"].setdefault(c["kind"], {}).setdefault("controlled", []).append(c)
        json.dump(data, open(args.site, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        print("added to", args.site)


if __name__ == "__main__":
    main()
