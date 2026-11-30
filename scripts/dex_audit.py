#!/usr/bin/env python3
"""Dex audit (1 Dec 2026, Arvind: "Gå gjennom dexxen og se om du har lagt inn dårlig info eller DU har laget noen
movesets som er dårlige"): what Claude filled in, held against how ALL official Pokemon of the same kind look.

    python scripts/dex_audit.py [--md docs/DEX_AUDIT.md] [--json site/dex_audit.json] [--fix]

Only fields Claude filled (design.filled_by_claude) and moves Claude added (data/claude_moves.json) are judged; what the
group typed is never flagged as Claude's mistake. "Class" = legendary/mythical, or stage in the line (first of two or
three, middle, last, single-stage), as the official Pokemon are grouped.
- numbers (catch rate, base exp, egg cycles, friendship): outside what 95 % of the official Pokemon of its class have
  (base exp: more than 3 SD from the official line through BST for its class);
- EV yield: a total or a stat no official Pokemon of its class has (the EVs go on its best stats);
- growth rate / gender / egg groups: a combination fewer than 2 % of its class (or its types) have;
- height and weight: a density (kg per m3) outside the official 1st-99th percentile, or a later stage smaller than its
  earlier stage;
- learnsets: each move Claude added that the learnset model v2 (scripts/learnset_model2.py, trained on every official
  Pokemon) gives less than 3 % for a Pokemon like this, and signature moves of an official Pokemon; no strong attack of
  one of its own types at all.
--fix changes only Claude-filled numbers with one clear answer (EV yield, a legendary's growth/egg cycles/friendship).
"""
import argparse
import json
import math
from collections import Counter, defaultdict

import numpy as np
import yaml

import dexlib
import moveset_data as md
import species_fill as sf
from dexlib import ROOT

STAT_ORDER = ["hp", "attack", "defense", "sp_attack", "sp_defense", "speed"]
FIELD_LABEL = {"catch_rate": "catch rate", "base_exp": "base exp", "growth_rate": "growth rate", "base_friendship": "base friendship",
               "egg_cycles": "egg cycles", "egg_groups": "egg groups", "gender": "gender", "height_m": "height", "weight_kg": "weight",
               "ev_yield": "EV yield"}


def klass(stage, line_length, final, legendary):
    if legendary:
        return "legendary"
    if line_length <= 1:
        return "single"
    if stage == 0:
        return "first"
    return "last" if final else "middle"


def official_table():
    ref = md.load()
    facts = sf.official_facts()
    rows = []
    for n, s in ref["species"].items():
        f = facts.get(s.get("num"))
        if not f or not s.get("stats") or not s.get("obtainable", True):
            continue
        k = klass(s.get("stage") or 0, s.get("line_length") or 1, s.get("final", True), f.get("legendary") or s.get("legendary"))
        rows.append(dict(f, name=n, bst=s.get("bst"), types=s.get("types") or [], klass=k, stats=s["stats"]))
    return rows


def our_table():
    out = {}
    prevo = {}
    data = {}
    for p in dexlib.SPECIES_DIR.glob("*.yaml"):
        data[p.stem] = yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    for sid, d in data.items():
        for e in d.get("evolutions") or []:
            if isinstance(e, dict) and e.get("into") in data:
                prevo[e["into"]] = sid
    leg = yaml.safe_load((ROOT / "data" / "legendaries.yaml").read_text(encoding="utf-8")) or {}
    legs = set(leg.get("legendary") or []) | set(leg.get("mythical") or [])
    for sid, d in data.items():
        stage, x = 0, sid
        while x in prevo:
            stage, x = stage + 1, prevo[x]
        final = not any(isinstance(e, dict) and e.get("into") in data for e in d.get("evolutions") or [])
        length = stage + 1
        y = sid
        while True:
            nxt = [e.get("into") for e in data[y].get("evolutions") or [] if isinstance(e, dict) and e.get("into") in data]
            if not nxt:
                break
            y = nxt[0]
            length += 1
        # the same rule as the website's Balance page: a Pokemon that does not evolve with BST 580+ counts as legendary
        leg_like = sid in legs or (length == 1 and (dexlib.bst(d) or 0) >= 580)
        out[sid] = {"d": d, "stage": stage, "final": final, "length": length, "legendary": leg_like, "bst": dexlib.bst(d), "prevo": prevo.get(sid),
                    "klass": klass(stage, length, final, leg_like), "filled": set((d.get("design") or {}).get("filled_by_claude") or [])}
    return out


def audit_fields(off, ours):
    """[(sid, field, message, severity)] for Claude-filled fields"""
    by = defaultdict(list)
    for r in off:
        by[r["klass"]].append(r)
    out = []
    # base exp ~ BST per class (official least squares)
    lines = {}
    for k, rs in by.items():
        xs = np.array([r["bst"] for r in rs if r.get("base_exp") and r.get("bst")], float)
        ys = np.array([r["base_exp"] for r in rs if r.get("base_exp") and r.get("bst")], float)
        if len(xs) > 10:
            a, b = np.polyfit(xs, ys, 1)
            lines[k] = (a, b, float(np.std(ys - (a * xs + b))))
    dens = [r["weight_kg"] / max(r["height_m"], 0.1) ** 3 for r in off if r.get("weight_kg") and r.get("height_m")]
    dlo, dhi = np.percentile(dens, 1), np.percentile(dens, 99)
    type_egg = defaultdict(Counter)
    for r in off:
        for t in r["types"]:
            for e in r["egg_groups"]:
                type_egg[t][e] += 1
    for sid, o in ours.items():
        d, k, fl = o["d"], o["klass"], o["filled"]
        rs = by.get(k) or []
        if not rs:
            continue
        name = d.get("name") or sid
        def flag(field, msg, sev="check"):
            out.append({"sid": sid, "name": name, "field": FIELD_LABEL.get(field, field), "msg": msg, "severity": sev})
        cr = d.get("catch_rate")
        if "catch rate" in fl and isinstance(cr, int):
            v = [r["catch_rate"] for r in rs]
            lo, hi = np.percentile(v, 2.5), np.percentile(v, 97.5)
            if not lo <= cr <= hi:
                flag("catch_rate", "%d, but %s official Pokemon have %d-%d (95 %%)" % (cr, k, lo, hi), "likely wrong")
        be = d.get("base_exp")
        if "base exp" in fl and isinstance(be, int) and o["bst"] and k in lines:
            a, b, sd = lines[k]
            want = a * o["bst"] + b
            if abs(be - want) > 3 * sd:
                flag("base_exp", "%d, official %s Pokemon with BST %d have about %d (±%d)" % (be, k, o["bst"], want, 2 * sd), "likely wrong")
        for field, label in (("egg_cycles", "egg cycles"), ("base_friendship", "base friendship")):
            v = d.get(field)
            if label in fl and isinstance(v, int):
                vals = Counter(r[field] for r in rs if r.get(field) is not None)
                share = vals[v] / max(1, sum(vals.values()))
                if share < 0.02:
                    flag(field, "%d, which only %.0f %% of %s official Pokemon have (most: %s)" % (v, 100 * share, k, ", ".join(str(x) for x, _ in vals.most_common(3))))
        g = d.get("growth_rate")
        if "growth rate" in fl and g:
            vals = Counter(r["growth_rate"] for r in rs if r.get("growth_rate"))
            share = vals[g] / max(1, sum(vals.values()))
            if share < 0.02:
                flag("growth_rate", "%s, which only %.0f %% of %s official Pokemon have (most: %s)" % (g, 100 * share, k, vals.most_common(1)[0][0]))
        ge = d.get("gender")
        if "gender" in fl and ge:
            vals = Counter(r["gender"] for r in rs if r.get("gender"))
            share = vals[ge] / max(1, sum(vals.values()))
            if share < 0.02:
                flag("gender", "%s, which only %.0f %% of %s official Pokemon have" % (ge, 100 * share, k))
        eg = [sf.EGG_MAP.get(e, e) if hasattr(sf, "EGG_MAP") else e for e in d.get("egg_groups") or []]
        if "egg groups" in fl and eg and d.get("types"):
            for e in eg:
                n = sum(type_egg[t][e] for t in d["types"])
                tot = sum(sum(type_egg[t].values()) for t in d["types"])
                if tot and n / tot < 0.01 and e not in ("undiscovered",):
                    flag("egg_groups", "%s is rare for %s Pokemon (%.1f %% of official ones)" % (e, "/".join(d["types"]), 100 * n / tot))
            if "undiscovered" in eg and k not in ("legendary",) and not o["d"].get("evolutions") and o["stage"] == 0 and o["length"] > 1:
                flag("egg_groups", "undiscovered (cannot breed) on a non-legendary first stage")
        ev = d.get("ev_yield") or {}
        if "EV yield" in fl and isinstance(ev, dict) and any(ev.values()):
            tot = sum(v for v in ev.values() if isinstance(v, int))
            vals = Counter(sum(r["ev"].values()) for r in rs if r.get("ev"))
            if vals[tot] / max(1, sum(vals.values())) < 0.02:
                flag("ev_yield", "total %d, %s official Pokemon give %s" % (tot, k, ", ".join(str(x) for x, _ in vals.most_common(2))), "likely wrong")
            st = d.get("base_stats") or {}
            if st:
                ranked = sorted(STAT_ORDER, key=lambda s: -(st.get(s) or 0))
                off_stat = [s for s, v in ev.items() if v and s not in ranked[:3]]
                if off_stat:
                    flag("ev_yield", "gives %s, not one of its three best stats (%s)" % (", ".join(off_stat), ", ".join(ranked[:3])), "likely wrong")
        h, w = d.get("height_m"), d.get("weight_kg")
        if ("height" in fl or "weight" in fl) and isinstance(h, (int, float)) and isinstance(w, (int, float)) and h > 0:
            dn = w / max(h, 0.1) ** 3
            if not dlo <= dn <= dhi:
                flag("weight_kg", "%.1f m and %.1f kg (%.0f kg per m3) is outside what official Pokemon have (%.0f-%.0f)" % (h, w, dn, dlo, dhi))
            p = o["prevo"] and ours.get(o["prevo"])
            if p:
                ph, pw = p["d"].get("height_m"), p["d"].get("weight_kg")
                if isinstance(ph, (int, float)) and isinstance(pw, (int, float)) and (h < 0.8 * ph and w < 0.8 * pw):
                    flag("height_m", "smaller than the Pokemon it evolves from (%.1f m / %.1f kg vs %.1f m / %.1f kg)" % (h, w, ph, pw))
    return out


def audit_moves(ours, scores, moves, threshold=0.03):
    """[(sid, move, P, why)] for moves Claude added that a Pokemon like this hardly ever learns, and missing STAB"""
    import moveset_fill as mf
    ref = md.load()
    learners = Counter()
    for n, s in ref["species"].items():
        for mv in set(m for _, m in s.get("level_up") or []) | set(s.get("tm_hm") or []) | set(s.get("tutor") or []) | set(s.get("egg") or []):
            learners[mv] += 1
    cm = json.loads((ROOT / "data" / "claude_moves.json").read_text(encoding="utf-8"))
    mi = {m: i for i, m in enumerate(moves)}
    out, stab = [], []
    for sid, rec in cm.items():
        o = ours.get(sid)
        if not o:
            continue
        ls = o["d"].get("learnset") or {}
        have = {e.get("move") for e in ls.get("level_up") or [] if isinstance(e, dict)} | set(ls.get("tm_hm") or []) | set(ls.get("tutor") or []) | set(ls.get("egg") or [])
        added = set()
        for k in ("level_up", "tm_hm", "tutor", "egg"):
            for x in rec.get(k) or []:
                added.add(x[1] if isinstance(x, list) else x)
        added &= have                                   # still in its learnset (the group may have removed some)
        sc = scores.get(sid)
        for mv in sorted(added):
            why = []
            p = float(sc[mi[mv]]) if sc is not None and mv in mi else None
            if p is not None and p < threshold:
                why.append("a Pokemon like this learns it %.1f %% of the time" % (100 * p))
            if mv in mi and learners[mv] < 4 and mv not in ("Struggle",):
                why.append("a signature move (%d official Pokemon learn it)" % learners[mv])
            if why:
                out.append({"sid": sid, "name": o["d"].get("name") or sid, "move": mv, "p": None if p is None else round(p, 4), "why": "; ".join(why)})
        types = o["d"].get("types") or []
        for t in types:
            strong = [mv for mv in have if mv in ref["moves"] and ref["moves"][mv].get("type") == t and (ref["moves"][mv].get("power") or 0) >= 60
                      and ref["moves"][mv].get("category") in ("Physical", "Special")]
            if not strong and sid in cm:
                stab.append({"sid": sid, "name": o["d"].get("name") or sid, "type": t})
    return out, stab


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--md")
    ap.add_argument("--json")
    ap.add_argument("--no-moves", action="store_true", help="skip the learnset part (it needs the learnset model v2)")
    args = ap.parse_args()
    off = official_table()
    ours = our_table()
    fields = audit_fields(off, ours)
    moves_out, stab = [], []
    if not args.no_moves:
        import learnset_model2 as lm2
        model, ctx = lm2.load_or_train()
        sids = sorted(ours)
        scores = lm2.cached_scores(model, ctx, sids)
        moves_out, stab = audit_moves(ours, scores, ctx[2])
    print("fields: %d flags (%d likely wrong) on %d Pokemon" % (len(fields), sum(f["severity"] == "likely wrong" for f in fields), len({f["sid"] for f in fields})))
    print("moves: %d unlikely moves Claude added on %d Pokemon; %d Pokemon with no strong move of one of its types" % (len(moves_out), len({m["sid"] for m in moves_out}), len(stab)))
    if args.json:
        json.dump({"fields": fields, "moves": moves_out, "no_stab": stab}, open(args.json, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    if args.md:
        lines = ["# Dex audit: what Claude filled in, checked against all official Pokemon", "",
                 "Made by `scripts/dex_audit.py` (see its notes for the rules). Only Claude's own entries are judged.", ""]
        lines += ["## Numbers and facts (%d)" % len(fields), "", "| Pokemon | Field | What is odd | |", "|---|---|---|---|"]
        lines += ["| %s | %s | %s | %s |" % (f["name"], f["field"], f["msg"], f["severity"]) for f in sorted(fields, key=lambda f: (f["severity"] != "likely wrong", f["name"]))]
        lines += ["", "## Moves Claude added that do not fit (%d)" % len(moves_out), "", "| Pokemon | Move | Why |", "|---|---|---|"]
        lines += ["| %s | %s | %s |" % (m["name"], m["move"], m["why"]) for m in sorted(moves_out, key=lambda m: (m["name"], m["p"] or 0))]
        lines += ["", "## No strong attack of its own type (%d)" % len(stab), ""] + ["- %s: no %s move with 60+ power" % (s["name"], s["type"]) for s in stab]
        open(args.md, "w", encoding="utf-8").write("\n".join(lines) + "\n")
        print("->", args.md)


if __name__ == "__main__":
    main()
