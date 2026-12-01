#!/usr/bin/env python3
"""Battle test of abilities, items and natures (1 Dec 2026, Arvind: "testet du med ulike ability og slik? ... kan du gjøre
det bedre?"): which of a Pokemon's abilities, items and natures wins more when everything else stays the same.

    python scripts/sim_variants.py make EXPORT_DIR             # EXPORT_DIR/pools_final.json + variants.json (from sim_export.py)
    node scripts/sim/variant_test.js EXPORT_DIR/pools_final.json EXPORT_DIR/variants.json OUT.jsonl singles 1000 8
    python scripts/sim_variants.py analyse EXPORT_DIR OUT_singles.jsonl [OUT_doubles.jsonl]   # -> site/set_tests.json
    python scripts/sim_variants.py check6 singles CHECK_VARIANTS.json CHECK.jsonl ...   # the winners again in 6 vs 6

The tested Pokemon are our fully evolved ones (and those that never evolve). Variants of the suggested set (the first
set in site/sets.json): every other ability it can have, the four items the suggester ranks highest (Choice items only for
sets without status moves), and the natures that make sense for its role (Adamant / Jolly for a physical attacker ...).
Abilities the simulation does not have (scripts/sim/mod/abilities.js leaves a few out, some have no description yet) are
marked "not in the test". A difference counts as sure when it is more than 2.7 standard errors (the same battles were
played with each variant, so the errors come from the paired differences; 2.7 and not 1.96 because ~850 choices are tested
at once, so about one false "sure" in a hundred instead of one in twenty).
"""
import json
import math
import re
import sys
from collections import defaultdict
from pathlib import Path

import yaml

import dexlib
from dexlib import ROOT

OUT = ROOT / "site" / "set_tests.json"
SLOT = ("primary", "secondary", "hidden")
Z = 2.7      # "sure" = more than 2.7 standard errors from the suggested set: strict, since ~850 choices are tested at once


def toid(s):
    return re.sub(r"[^a-z0-9]", "", str(s).lower())


def species():
    out = {}
    for p in sorted(dexlib.SPECIES_DIR.glob("*.yaml")):
        out[p.stem] = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    return out


def in_sim(mod=None):
    """ability ids the simulation knows: Showdown's own and ours written in abilities.js (the export's copy: what the battles used)"""
    real = {toid(a) for a in json.loads((ROOT / "data" / "engine" / "showdown_ratings.json").read_text(encoding="utf-8"))["abilities"]}
    src = ((Path(mod) / "abilities.js") if mod else (ROOT / "scripts" / "sim" / "mod" / "abilities.js")).read_text(encoding="utf-8")
    ours = set(re.findall(r"^  ([a-z0-9]+): ", src, re.M))
    return real | ours


def nature_options(set_, phys):
    role = set_.get("role") or ""
    if role.startswith("trick_room"):
        return []
    if role in ("fast_physical", "bulky_physical"):
        return ["Adamant", "Jolly"]
    if role in ("fast_special", "bulky_special"):
        return ["Modest", "Timid"]
    down = "Atk" if phys < 0.5 else "SpA"
    walls = {"Atk": ["Bold", "Calm"], "SpA": ["Impish", "Careful"]}[down]
    if role == "fast_support":
        walls.append("Timid" if down == "Atk" else "Jolly")
    return walls


def cmd_make(exp):
    exp = Path(exp)
    pools = json.loads((exp / "pools.json").read_text(encoding="utf-8"))
    sets = json.loads((ROOT / "site" / "sets.json").read_text(encoding="utf-8"))["species"]
    sp = species()
    has_evo = {sid for sid, d in sp.items() for e in d.get("evolutions") or [] if isinstance(e, dict) and e.get("into") in sp}
    known = in_sim()
    final = {k: [p for p in v if p["sid"] not in has_evo] for k, v in pools.items()}
    (exp / "pools_final.json").write_text(json.dumps(final, ensure_ascii=False, indent=1), encoding="utf-8")
    V = {}
    for kind, plist in final.items():
        V[kind] = {}
        for p in plist:
            d = sp[p["sid"]]
            base = p["sets"][0]
            stats = d.get("base_stats") or {}
            phys = (stats.get("attack") or 0) / max(1, (stats.get("attack") or 0) + (stats.get("sp_attack") or 0))
            var = [{"what": "base", "value": ""}]
            ab = d.get("abilities") or {}
            for a in dict.fromkeys(ab.get(s) for s in SLOT if isinstance(ab, dict) and ab.get(s)):
                if a != base["ability"]:
                    var.append({"what": "ability", "value": a, "in_sim": toid(a) in known})
            items = [i for i, _ in (sets.get(p["sid"], {}).get(kind, {}).get("items") or [])]
            n = 0
            for it in items:
                if it == base["item"] or it == "Eviolite":
                    continue
                if it.startswith("Choice") and has_status(base["moves"]):
                    continue
                var.append({"what": "item", "value": it})
                n += 1
                if n == 4:
                    break
            for nat in nature_options(base, phys):
                if nat != base["nature"]:
                    var.append({"what": "nature", "value": nat})
            V[kind][p["sid"]] = {"base": {**{k: base[k] for k in ("ability", "item", "nature", "role", "moves")}, "in_sim": toid(base["ability"]) in known},
                                 "variants": var}
    (exp / "variants.json").write_text(json.dumps(V, ensure_ascii=False, indent=1), encoding="utf-8")
    for kind in V:
        nv = sum(len(v["variants"]) for v in V[kind].values())
        print("%s: %d Pokemon, %d variants (%.1f per Pokemon)" % (kind, len(V[kind]), nv, nv / max(1, len(V[kind]))))


_STATUS = None


def has_status(moves):
    global _STATUS
    if _STATUS is None:
        import moveset_data as md
        ref = md.load()["moves"]
        _STATUS = {m for m, i in ref.items() if i.get("category") == "Status"}
        cm = ROOT / "data" / "custom_moves.yaml"
        for m in (yaml.safe_load(cm.read_text(encoding="utf-8")) or {}).get("moves") or []:
            if isinstance(m, dict) and str(m.get("category") or "").lower() == "status":
                _STATUS.add(m.get("name"))
    return any(m in _STATUS for m in moves)


def cmd_analyse(exp, files):
    exp = Path(exp)
    V = json.loads((exp / "variants.json").read_text(encoding="utf-8"))
    known = in_sim(exp / "mod")
    for kind in V:                     # what the simulation has, as it is now (not as when the variants were made)
        for v in V[kind].values():
            v["base"]["in_sim"] = toid(v["base"]["ability"]) in known
            for x in v["variants"]:
                if x["what"] == "ability":
                    x["in_sim"] = toid(x["value"]) in known
    res = {"made": "", "note": "", "kinds": {}}
    for f in files:
        rows = []
        for line in open(f, encoding="utf-8"):
            try:
                r = json.loads(line)
            except ValueError:            # a line still being written
                continue
            if "o" in r:
                rows.append(r)
        kind = "doubles" if "doubles" in Path(f).name else "singles"
        by = defaultdict(list)
        for r in rows:
            by[r["sid"]].append(r["o"])
        out = {}
        for sid, trials in by.items():
            var = V[kind][sid]["variants"]
            n = len(trials)
            base = sum(t[0] for t in trials) / n
            rowsv = []
            for i, x in enumerate(var):
                d = [t[i] - t[0] for t in trials]
                m = sum(d) / n
                sd = math.sqrt(sum((y - m) ** 2 for y in d) / max(1, n - 1))
                ci = Z * sd / math.sqrt(n)
                rowsv.append({"what": x["what"], "value": x["value"] or "", "win": round(100 * sum(t[i] for t in trials) / n, 1),
                              "diff": round(100 * m, 1), "ci": round(100 * ci, 1), "sure": abs(m) > ci and i > 0,
                              **({"in_sim": x["in_sim"]} if "in_sim" in x else {})})
            out[sid] = {"trials": n, "base": V[kind][sid]["base"], "win": round(100 * base, 1), "variants": rowsv}
        res["kinds"][kind] = out
        print("%s: %d Pokemon, %d trials, %d battles" % (kind, len(out), len(rows), sum(len(r["o"]) for r in rows)))
    OUT.write_text(json.dumps(res, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print("->", OUT)
    return res


def cmd_check6(kind, pairs):
    """the winners again in full 6-against-6 battles (SIGMA_TEAM_SIZE=6 node variant_test.js CHECK_VARIANTS.json ...): a winner
    in the small battles could be an effect of the small teams (Focus Sash counts more when a team has three Pokemon).
    Writes check6 = {diff, ci} on those variants in site/set_tests.json; set_predictor.py only takes a winner whose check6
    is above 0 too."""
    res = json.loads(OUT.read_text(encoding="utf-8"))
    for vfile, jfile in zip(pairs[::2], pairs[1::2]):
        V = json.loads(Path(vfile).read_text(encoding="utf-8"))[kind]
        by = defaultdict(list)
        for line in open(jfile, encoding="utf-8"):
            try:
                r = json.loads(line)
            except ValueError:
                continue
            if "o" in r:
                by[r["sid"]].append(r["o"])
        for sid, trials in by.items():
            n = len(trials)
            for i, x in enumerate(V[sid]["variants"]):
                if i == 0:
                    continue
                d = [t[i] - t[0] for t in trials]
                m = sum(d) / n
                sd = math.sqrt(sum((y - m) ** 2 for y in d) / max(1, n - 1))
                for v in res["kinds"][kind][sid]["variants"]:
                    if v["what"] == x["what"] and v["value"] == x["value"]:
                        v["check6"] = {"diff": round(100 * m, 1), "ci": round(100 * Z * sd / math.sqrt(n), 1), "trials": n}
                        print("%-22s %-8s %-16s small %+5.1f  6v6 %+5.1f (± %.1f)" % (sid, x["what"], x["value"], v["diff"], 100 * m, 100 * Z * sd / math.sqrt(n)))
    OUT.write_text(json.dumps(res, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def main():
    cmd = sys.argv[1]
    if cmd == "make":
        cmd_make(sys.argv[2])
    elif cmd == "analyse":
        cmd_analyse(sys.argv[2], sys.argv[3:])
    elif cmd == "check6":
        cmd_check6(sys.argv[2], sys.argv[3:])
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
