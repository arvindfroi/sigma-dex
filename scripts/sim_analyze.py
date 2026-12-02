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
TIERS = {}                       # sid -> Smogon tier for official Pokemon (from pools_official.json, --tiers)
TIERS_BY_KIND = {}               # singles/doubles -> {sid: tier}


def official_facts(path):
    """official Pokemon in the battles (sid 'off:...'): their name, tier and base stat total"""
    import moveset_data as md
    ref = md.load()
    pdx = {}
    try:
        pdx = json.loads((__import__("dexlib").ROOT / ".cache" / "sets" / "pokedex.json").read_text(encoding="utf-8"))
    except OSError:
        pass
    for kname, kind in json.load(open(path)).items():
        for e in kind:
            NAMES[e["sid"]] = e["species"]
            TIERS_BY_KIND.setdefault(kname, {})[e["sid"]] = e["tier"]
            ent = pdx.get(e["sid"][4:])
            if ent:
                BST[e["sid"]] = sum(ent["baseStats"].values())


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


def table(rows, kind=None):
    TIERS.clear()
    TIERS.update(TIERS_BY_KIND.get(kind, {}))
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
    # tiers: the official Pokemon's average strength per Smogon tier; each of ours goes to the tier whose average is nearest
    tiers = {}
    for x in out:
        if x["sid"] in TIERS:
            tiers.setdefault(TIERS[x["sid"]], []).append(x["strength"])
    tier_mean = {t: float(np.mean(v)) for t, v in tiers.items() if len(v) >= 5}
    # how well the simulation knows real Pokemon: the official ones' strength against their Smogon tier, as a rank
    # correlation (1 = the tiers come out in exactly Smogon's order; the yardstick for comparing battle AIs)
    rank = {"Ubers": 7, "OU": 6, "UU": 5, "RU": 4, "NU": 3, "PU": 2, "ZU": 1}
    pairs = [(rank[TIERS[x["sid"]]], x["strength"]) for x in out if TIERS.get(x["sid"]) in rank]
    tier_rho = None
    if len(pairs) >= 20:
        def ranks(v):
            v = np.asarray(v, float)
            order = v.argsort()
            r = np.empty(len(v))
            r[order] = np.arange(len(v))
            for val in np.unique(v):                          # ties share their mean rank
                m = v == val
                r[m] = r[m].mean()
            return r
        a_, b_ = ranks([p[0] for p in pairs]), ranks([p[1] for p in pairs])
        tier_rho = float(np.corrcoef(a_, b_)[0, 1])
    for x in out:
        x["tier"] = TIERS.get(x["sid"])
        if not x["tier"] and tier_mean:
            x["tier_like"] = min(tier_mean, key=lambda t: abs(tier_mean[t] - x["strength"]))
    return sorted(out, key=lambda x: -x["strength"]), {"battles": len(rows), "mean": float(mu), "sd": float(sd), "side_a_bias": float(bias),
                                                       "per_100_bst": float(a * 100), "resid_sd": float(rsd), "tier_mean": tier_mean,
                                                       "tier_rho": tier_rho}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--json")
    ap.add_argument("--html")
    ap.add_argument("--tiers", help="pools_official.json (scripts/sim_official.py): official Pokemon's names and tiers")
    ap.add_argument("--site", help="write the website's site/battle_balance.json")
    ap.add_argument("--bot", nargs="*", help="team-building bot results (scripts/sim/teambuild.js) to show with --site")
    ap.add_argument("--ai", help="which battle AI played (shown on the website)")
    ap.add_argument("--check", nargs="*", help="battles played by another AI: each Pokemon's tier there goes into --site as a cross-check")
    ap.add_argument("--check-ai", help="name of the AI of --check")
    args = ap.parse_args()
    if args.tiers:
        official_facts(args.tiers)
    rows = load(args.files)
    kinds = defaultdict(list)
    for r in rows:
        kinds[r["kind"]].append(r)
    result = {}
    for kind, rs in kinds.items():
        t, info = table(rs, kind)
        result[kind] = {"info": info, "table": t}
        print("== %s: %d battles (ties left out), strength sd %.3f" % (kind, info["battles"], info["sd"]))
        print("   strongest:", ", ".join("%s %+.2f%s" % (x["sid"], x["strength"], " (" + x["flag"] + ")" if x["flag"] else "") for x in t[:15]))
        print("   weakest:  ", ", ".join("%s %+.2f%s" % (x["sid"], x["strength"], " (" + x["flag"] + ")" if x["flag"] else "") for x in t[-10:]))
        if info.get("tier_mean"):
            print("   official tiers (mean strength):", ", ".join("%s %+.2f" % kv for kv in sorted(info["tier_mean"].items(), key=lambda kv: -kv[1])),
                  "| tier order rho %s" % ("%.3f" % info["tier_rho"] if info.get("tier_rho") is not None else "-"))
            from collections import Counter
            ours_t = [x for x in t if not x["sid"].startswith("off:")]
            print("   ours by tier:", dict(Counter(x.get("tier_like") for x in ours_t)))
            for tier in sorted(info["tier_mean"], key=lambda k: -info["tier_mean"][k])[:2]:
                print("   ours at %s level: %s" % (tier, ", ".join(x["name"] for x in ours_t if x.get("tier_like") == tier)))
        r = sorted([x for x in t if x["for_stats"] is not None and not x["sid"].startswith("off:")], key=lambda x: -x["for_stats"])
        print("   +100 BST = %+.2f strength; strongest for their stats:" % info["per_100_bst"],
              ", ".join("%s (BST %d) %+.2f%s" % (x["name"], x["bst"], x["for_stats"], " *" if x["stats_flag"] else "") for x in r[:12]))
        print("   weakest for their stats:", ", ".join("%s (BST %d) %+.2f%s" % (x["name"], x["bst"], x["for_stats"], " *" if x["stats_flag"] else "") for x in r[-8:]))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump(result, f, indent=1)
    if args.html:
        html(result, args.html)
    if args.site:
        site_data(result, args)


SINGLES_TIERS = ["Ubers", "OU", "UU", "RU", "NU", "PU", "ZU"]
SINGLES_BANDS = [("Strong", 75, "stronger than three in four of the other official Pokémon (OU to NU)"),
                 ("Good", 50, "stronger than half of the other official Pokémon"),
                 ("Fair", 25, "in the lower half of the other official Pokémon"),
                 ("Weak", 0, "weaker than three in four of the other official Pokémon")]
DOUBLES_BANDS = [("Top", 75), ("Strong", 50), ("Fair", 25), ("Weak", 0)]


def tier_lines(kind, t, info):
    """the tiers, strongest first, each with the strength where it starts and official examples"""
    off = [x for x in t if x["sid"].startswith("off:")]
    tiers = []
    if kind == "singles" and info.get("tier_mean"):
        # 1 Dec 2026 (Arvind: "den tier listen kan ikke stemme"): only the Ubers line is clear in these battles; the official
        # OU, UU, RU and NU Pokemon play within ~0.1 of each other (round 8: +0.10, +0.05, +0.03, -0.02), so lines between
        # them were noise. Below Ubers: quarters of the official non-Ubers Pokemon, like doubles' bands.
        m = info["tier_mean"]
        uber = (m["Ubers"] + m["OU"]) / 2 if "Ubers" in m and "OU" in m else 0.2
        rest = [x["strength"] for x in off if x["strength"] < uber]
        tiers = [{"tier": "Ubers", "from": round(uber, 3), "say": "plays like the strongest official Pokémon (Smogon's Ubers)"}]
        for name, q, say in SINGLES_BANDS:
            tiers.append({"tier": name, "from": round(float(np.percentile(rest, q)), 3) if q else -99, "say": say})
    else:
        v = [x["strength"] for x in off]
        tiers = [{"tier": name, "from": round(float(np.percentile(v, q)), 3) if q else -99} for name, q in DOUBLES_BANDS]
    for i, tr in enumerate(tiers):                      # official examples, strongest first, for the row's note
        hi = tiers[i - 1]["from"] if i else 99
        ex = [x for x in off if tr["from"] <= x["strength"] < hi]
        tr["official"] = [NAMES.get(x["sid"], x["sid"]) for x in ex[:6]]
        tr["official_n"] = len(ex)
    return tiers


def site_data(result, args):
    """site/battle_balance.json for the website's Balance page: a tier for each of ours, read off the official Pokemon in the
    same battles. Singles: Ubers (halfway between the official Ubers and OU averages), then quarters of the other official
    Pokemon (Strong, Good, Fair, Weak), since OU/UU/RU/NU are too close together in these battles to draw lines between.
    Doubles has no tier ladder, so bands by the official doubles Pokemon's quarters (Top = stronger than three in four)."""
    import datetime
    out = {"generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d"), "ai": args.ai or "", "kinds": {}}
    bots = {}
    for path in args.bot or []:
        b = json.load(open(path, encoding="utf-8"))
        bots[b["kind"]] = b
    check = {}
    if args.check:
        crows = defaultdict(list)
        for r in load(args.check):
            crows[r["kind"]].append(r)
        for kind, rs in crows.items():
            ct, cinfo = table(rs, kind)
            ctiers = tier_lines(kind, ct, cinfo)
            check[kind] = {x["sid"]: next(tr["tier"] for tr in ctiers if x["strength"] >= tr["from"]) for x in ct}
    for kind, res in result.items():
        t, info = res["table"], res["info"]
        off = [x for x in t if x["sid"].startswith("off:")]
        ours = [x for x in t if not x["sid"].startswith("off:")]
        tiers = tier_lines(kind, t, info)

        def tier_of(v):
            return next(tr["tier"] for tr in tiers if v >= tr["from"])
        mons = [{"sid": x["sid"], "s": x["strength"], "se": x["se"], "fs": x["for_stats"], "b": x["battles"], "w": x["team_won"],
                 "t": tier_of(x["strength"]), "flag": x["stats_flag"], **({"t2": check[kind][x["sid"]]} if x["sid"] in check.get(kind, {}) else {})} for x in ours]
        bot = bots.get(kind)
        out["kinds"][kind] = {"check_ai": args.check_ai if kind in check else None, "battles": info["battles"], "per_100_bst": round(info["per_100_bst"], 3), "tier_rho": info.get("tier_rho"),
                              "official_n": len(off), "tiers": tiers, "mons": mons,
                              "bot": [{"sid": p["sid"], "share": p["share"]} for p in (bot or {}).get("picks", [])[:16]] if bot else []}
    # keep what other scripts added (synergy, pairs, the strong-team tiers) and the kinds not in these battles
    try:
        old = json.load(open(args.site, encoding="utf-8"))
    except (OSError, ValueError):
        old = {"kinds": {}}
    for kind, k in out["kinds"].items():
        keep = {key: v for key, v in (old.get("kinds", {}).get(kind) or {}).items() if key not in k}
        out["kinds"][kind] = {**keep, **k}
    for kind, k in (old.get("kinds") or {}).items():
        out["kinds"].setdefault(kind, k)
    with open(args.site, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print("site data ->", args.site)


def html(result, path):
    """one page with a table per format: icon, name, BST, strength, strength for its stats, flags (Norwegian headings)"""
    import base64
    import dexlib
    def icon(sid):
        p = dexlib.ROOT / "assets" / "sprites-ds" / sid / "icon.png"
        if not p.exists():
            return ""
        return '<img src="data:image/png;base64,%s" alt="">' % base64.b64encode(p.read_bytes()).decode()
    def bar(v, lo=-1.5, hi=1.5):
        w = max(0, min(100, (v - lo) / (hi - lo) * 100))
        return '<span class="bar"><i style="width:%.0f%%;background:%s"></i></span>' % (w, "#c0392b" if v > 0.5 else "#2e86c1" if v < -0.5 else "#888")
    parts = []
    for kind, r in result.items():
        info = r["info"]
        rows = "".join("<tr class='%s'><td>%s</td><td>%s</td><td>%s</td><td class=n>%s</td><td class=n>%+.2f %s</td><td class=n>%s</td><td>%s</td><td class=n>%d</td></tr>" % (
            "off" if x["sid"].startswith("off:") else "hot" if x["flag"] == "too strong?" or x["stats_flag"] == "strong for its stats" else "cold" if x["flag"] or x["stats_flag"] else "",
            icon(x["sid"]), x["name"] if x["sid"].startswith("off:") else "<b>%s</b>" % x["name"],
            x.get("tier") or ("≈ " + x["tier_like"] if x.get("tier_like") else ""), x["bst"] or "", x["strength"], bar(x["strength"]),
            "" if x["for_stats"] is None else "%+.2f" % x["for_stats"],
            {"too strong?": "for sterk?", "too weak?": "for svak?"}.get(x["flag"], "") + (" · " if x["flag"] and x["stats_flag"] else "")
            + {"strong for its stats": "sterk for statsene", "weak for its stats": "svak for statsene"}.get(x["stats_flag"], ""),
            x["battles"]) for x in r["table"])
        parts.append("<h2>%s: %d kamper</h2><p>+100 BST gir %+.2f i styrke. Standardavvik %.2f.</p><table><tr><th></th><th>Pokémon</th><th>Tier</th><th>BST</th>"
                     "<th>Styrke</th><th>For statsene</th><th>Merknad</th><th>Kamper</th></tr>%s</table>" % (
                         "Singles (level 100)" if kind == "singles" else "Doubles (level 50)", info["battles"], info["per_100_bst"], info["sd"], rows))
    page = """<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Balanse</title>
<style>body{font-family:system-ui,sans-serif;margin:16px;background:#fff;color:#222}table{border-collapse:collapse;width:100%%;font-size:14px}
td,th{padding:3px 6px;border-bottom:1px solid #ddd;text-align:left}td.n{text-align:right;white-space:nowrap}tr.hot{background:#fdecea}tr.cold{background:#eaf2fb}tr.off{color:#888}
img{width:32px;height:32px;object-fit:cover;object-position:top;image-rendering:pixelated}.bar{display:inline-block;width:60px;height:8px;background:#eee;vertical-align:middle}
.bar i{display:block;height:8px}@media(prefers-color-scheme:dark){body{background:#151515;color:#ddd}tr.hot{background:#4a1f1b}tr.cold{background:#1b2f4a}td,th{border-color:#333}}</style>
<h1>Balansetest: våre Pokémon i tilfeldige kamper</h1>
<p>Tilfeldige lag på seks fra settene til moveset-predictoren, Origin-regler (Gen 9, ingen Tera), begge sider spilt av den samme heuristiske AI-en.
<b>Styrke</b> = hvor mye Pokémonen øker lagets vinnersjanse (0 = gjennomsnitt, +0,4 ≈ 60 %% mot et ellers likt lag).
<b>For statsene</b> = styrke sammenlignet med andre med samme BST. Rødt = for sterk eller sterk for statsene, blått = for svak.
Grå = offisielle Pokémon med Smogons tier (Ubers, OU, UU, RU, NU); «≈ OU» = våre plassert ved den tieren de ligger nærmest.</p>%s""" % "".join(parts)
    open(path, "w", encoding="utf-8").write(page)
    print("->", path)


if __name__ == "__main__":
    main()
