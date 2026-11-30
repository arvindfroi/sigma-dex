#!/usr/bin/env python3
"""Smogon-style tiers from scripts/sim/tiers.js (1 Dec 2026): each Pokemon's tier is the first stage where it was in at
least the usage line of the team-building bot's best teams (Ubers with everything allowed, OU with Ubers banned, ...).

    python scripts/sim_meta.py t7_singles.json --tiers pools_official.json [--site site/battle_balance.json]

Checks itself against reality the same way as scripts/sim_analyze.py: the official Pokemon's tier here against their real
Smogon tier, as a rank correlation ("tier order rho"; random battles gave 0.47). With --site the result is added to the
website's data as kinds[kind]["meta"]; the page shows it instead of the random-battle tiers only when its rho is higher.
"""
import argparse
import json

import numpy as np

RANK = {"Ubers": 5, "OU": 4, "UU": 3, "RU": 2, "NU": 1, "Below NU": 0, "Top": 4, "Strong": 3, "Fair": 2, "Low": 1, "Below": 0}


def ranks(v):
    v = np.asarray(v, float)
    order = v.argsort()
    r = np.empty(len(v))
    r[order] = np.arange(len(v))
    for val in np.unique(v):
        m = v == val
        r[m] = r[m].mean()
    return r


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("meta")
    ap.add_argument("--tiers", required=True, help="pools_official.json: the official Pokemon's real tiers")
    ap.add_argument("--site")
    args = ap.parse_args()
    m = json.load(open(args.meta, encoding="utf-8"))
    kind = m["kind"]
    offs = json.load(open(args.tiers, encoding="utf-8")).get(kind, [])
    real = {e["sid"]: e["tier"] for e in offs}
    names = {e["sid"]: e["species"] for e in offs}
    tier_of, share_of = {}, {}
    for st in m["stages"]:
        shares = {p["sid"]: p["share"] for p in st["picks"]}
        for sid in st["members"]:
            tier_of[sid] = st["tier"]
            share_of[sid] = shares.get(sid, 0)
    below = "Below NU" if kind == "singles" else "Below"
    pairs = [(RANK[t], RANK[tier_of.get(sid, below)]) for sid, t in real.items() if t in RANK]
    rho = float(np.corrcoef(ranks([p[0] for p in pairs]), ranks([p[1] for p in pairs]))[0, 1]) if len(pairs) > 20 else None
    print("== %s: %d stages, usage line %.1f %%, tier order rho %s" % (kind, len(m["stages"]), 100 * m["share"], "%.3f" % rho if rho is not None else "-"))
    for st in m["stages"]:
        ours = [s for s in st["members"] if not s.startswith("off:")]
        off = [s for s in st["members"] if s.startswith("off:")]
        hit = sum(1 for s in off if real.get(s) == st["tier"])
        print("   %-8s %3d Pokemon (%d ours; %d official, %d of them really %s): %s" % (st["tier"], len(st["members"]), len(ours), len(off), hit, st["tier"], ", ".join(ours[:14])))
    if args.site:
        data = json.load(open(args.site, encoding="utf-8"))
        k = data["kinds"].setdefault(kind, {})
        k["meta"] = {"rho": rho, "share": m["share"], "searches": m["searches"], "generations": m["gens"],
                     "stages": [{"tier": st["tier"], "pool": st["pool"], "teams": st.get("teams"),
                                 "members": [dict({"sid": s, "share": round(share_of.get(s, 0), 3)}, **({"name": names[s]} if s in names else {})) for s in st["members"]]} for st in m["stages"]]}
        json.dump(data, open(args.site, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        print("added to", args.site)


if __name__ == "__main__":
    main()
