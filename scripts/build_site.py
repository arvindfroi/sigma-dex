#!/usr/bin/env python3
"""Build site/index.html: a website that shows every Pokemon the way the game will use it.

One self-contained file - open it in a browser, or host the site/ folder anywhere.
"""
import json
import shutil

import yaml

import anim_pick
import dexlib
import validate
import story_moves
from dexlib import ROOT

SITE = ROOT / "site"
PAGE = ROOT / "scripts" / "site_template.html"


def main():
    config = dexlib.load_config()
    species, problems = dexlib.load_species()
    if problems:
        raise SystemExit("Fix the species files first (run scripts/validate.py).")
    engine = dexlib.load_engine()
    ids = {sid for sid, _, _ in species}
    SITE.mkdir(exist_ok=True)
    art_dir = SITE / "art"
    if art_dir.exists():
        shutil.rmtree(art_dir)

    entries = []
    claude_moves = dexlib.load_claude_moves()
    for sid, _, data in species:
        errors, warnings = [], []
        validate.check_species(sid, data, ids, engine, errors, warnings)
        # how much of each move list is Claude's (the rest is people's): the "people / Claude" split on the website
        entries.append({"id": sid, "data": data, "problems": errors + warnings,
                        "claude_moves": dexlib.claude_move_share(sid, data, claude_moves)})

    # Attached images: copied next to the page so the site does not depend on the database.
    images = {}
    manifest_path = ROOT / "data" / "images.json"
    for entry in (json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else []):
        source = ROOT / entry["file"]
        if not source.is_file() or entry["species"] not in ids:
            continue
        target = art_dir / entry["species"] / source.name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        images.setdefault(entry["species"], []).append({
            "id": entry["id"], "src": "art/%s/%s" % (entry["species"], source.name),
            "caption": entry.get("caption"), "editor": entry.get("editor")})

    # Sprites: the enlarged preview of each Pokemon's game sprites.
    sprite_info = {}
    for sid in sorted(ids):
        folder = ROOT / "assets" / "sprites" / sid
        if (folder / "preview.png").is_file():
            target = art_dir / sid / "sprite.png"
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(folder / "preview.png", target)
            facts = json.loads((folder / "sprite.json").read_text(encoding="utf-8")) if (folder / "sprite.json").is_file() else {}
            sprite_info[sid] = {"src": "art/%s/sprite.png" % sid, "note": facts.get("note"), "back": "back" in facts,
                                "drafts": [d.split(" ")[0] for d in facts.get("drafts", [])]}

    # DS sprites approved in the studio (assets/sprites-ds/<pokemon>/, see sprites.auto_ds).
    ds_sprites = {}
    for sid in sorted(ids):
        folder = ROOT / "assets" / "sprites-ds" / sid
        for name in ("front", "back", "icon", "follower", "front2", "back2"):
            if (folder / (name + ".png")).is_file():
                target = art_dir / sid / ("ds-%s.png" % name)
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(folder / (name + ".png"), target)
                ds_sprites.setdefault(sid, {})[name] = "art/%s/ds-%s.png" % (sid, name)

    # The game's own pictures, where a released game shows something else than the studio's drawing or the shiny colour table
    # can say (assets/sprites-game/<sprite id>/<view>.png). index.json names the drawing and the shiny each set was made for:
    # a newer approval or a newer shiny wins again.
    game = ROOT / "assets" / "sprites-game"
    index = json.loads((game / "index.json").read_text(encoding="utf-8")) if (game / "index.json").is_file() else {}
    forms = {f["sid"] for _, _, data in species for f in data.get("forms") or [] if isinstance(f, dict) and f.get("sid")}
    for sid, made in sorted(index.items()):
        if sid not in ids and sid not in forms:
            continue
        facts = ROOT / "assets" / "sprites-ds" / sid / "sprite.json"
        if made["sources"] is not None and not (facts.is_file() and json.loads(facts.read_text(encoding="utf-8")).get("sources") == made["sources"]):
            continue
        shiny = ROOT / "assets" / "shiny" / (sid + ".json")
        same_shiny = made.get("shiny_at") is not None and shiny.is_file() and json.loads(shiny.read_text(encoding="utf-8")).get("at", "") == made["shiny_at"]
        for source in sorted((game / sid).glob("*.png")):
            name = source.stem
            if name.startswith("shiny-") and not same_shiny:
                continue
            target = art_dir / sid / ("ds-%s.png" % name)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            ds_sprites.setdefault(sid, {})[name] = "art/%s/ds-%s.png" % (sid, name)
            if name.startswith("shiny-"):
                ds_sprites[sid]["shiny_at"] = made["shiny_at"]

    prompts = yaml.safe_load((ROOT / "data" / "sprite_prompts.yaml").read_text(encoding="utf-8"))
    studio = {"style": " ".join(prompts["style"].split()),
              "looks": {sid: " ".join(entry["look"].split()) for sid, entry in (prompts.get("pokemon") or {}).items()}}

    def report(name):
        path = ROOT / "export" / name
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []

    showdown_path = ROOT / "data" / "engine" / "showdown.json"
    showdown = json.loads(showdown_path.read_text(encoding="utf-8")) if showdown_path.exists() else {"moves": {}, "abilities": {}}

    # Shinies and cries saved on the website (assets/shiny/<pokemon>.json, assets/cries/<pokemon>.json, written by
    # import_web.py), and the facts about the official Pokemon the cry maker starts from (fetch_official_species.py).
    form_ids = {f["sid"] for _, _, data in species for f in data.get("forms") or [] if isinstance(f, dict) and f.get("sid")}

    def saved(folder):
        out = {}
        for path in sorted((ROOT / "assets" / folder).glob("*.json")):
            if path.stem in ids or path.stem in form_ids:   # a form's shiny or cry is kept under its sprite id
                out[path.stem] = json.loads(path.read_text(encoding="utf-8"))
        return out
    cries = saved("cries")
    for sid, cry in cries.items():                 # an own sound (assets/cries/<pokemon>.wav) is copied next to the page
        source = ROOT / str(cry.get("audio") or "")
        if cry.get("audio") and source.is_file():
            target = art_dir / sid / "cry.wav"
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            cry["audio"] = "art/%s/cry.wav" % sid
        elif cry.get("audio"):
            cry["audio"] = None
    official_path = ROOT / "data" / "engine" / "official_species.json"
    legendaries_path = ROOT / "data" / "legendaries.yaml"

    # The MUSIC tab: the song list (titles and facts, in git) and the plugin downloads (files in the music release)
    songs_path = ROOT / "data" / "music" / "songs.json"
    music_cfg = config.get("music") or {}
    release = music_cfg.get("release", "").rstrip("/")
    # the fan HGSS soundfont's bank:preset -> the game's bank:program (its numbers are not the game's), for the
    # MUSIC page's player of uploaded versions
    pcmap = []
    names_path = ROOT / "data" / "music" / "hg_sound_names_sf2.tsv"
    if names_path.exists():
        for line in names_path.read_text(encoding="utf-8").splitlines():
            f = line.split("\t")
            if len(f) > 4 and f[0].isdigit() and f[3].isdigit() and f[4].isdigit():
                pcmap.append("%s:%s=%s:%s" % (f[3], f[4], f[0], f[1]))
    songs = json.loads(songs_path.read_text(encoding="utf-8")) if songs_path.exists() else []
    # Sigma's own locked songs (data/music/sigma_songs.json, scripts/music/sigma_songs.py) sit on the game song each one takes
    # over ("over"), like people's own versions. Nothing about who you fight goes to the site (Arvind 2026-12-10: "slike ting
    # er også en gigantisk spoiler!"): every song keeps only its spoiler-free "In Sigma" line, and a Sigma song only its
    # title, where it plays and its facts (not "private": what it is made from and exactly who hears it).
    sigma_path = ROOT / "data" / "music" / "sigma_songs.json"
    sigma = json.loads(sigma_path.read_text(encoding="utf-8")) if sigma_path.exists() else []
    by_seq = {s["seq"]: s for s in songs}
    for s in sigma:
        for seq, line in (s.get("replaces") or {}).items():
            if isinstance(line, dict):     # an entry in the old shape ({"who", "who_nospoil"}): only the spoiler-free line
                line = line.get("who_nospoil") or line.get("who")
            if int(seq) in by_seq:
                by_seq[int(seq)]["who_nospoil"] = line
        s.setdefault("over", int(next(iter(s.get("replaces") or {0: 0}))))   # old shape: the first song it replaces
        if s.get("where_nospoil"):
            s["where"] = s["where_nospoil"]
    for s in songs:
        s["who"] = s.pop("who_nospoil", None) or s.get("who")
    sigma = [{"sigma": i + 1, "seq": None, "over": s["over"], "name": "SIGMA_" + s["id"].upper(), "title": s["title"],
              "group": by_seq[s["over"]]["group"], "bank": "", "by": s.get("by", ""), "instruments": s.get("instruments", []),
              "who": s["where"], **{k: s.get(k) for k in ("seconds", "loop_from", "tracks", "notes", "bpm", "midi", "preview", "preview_seconds")}}
             for i, s in enumerate(sigma) if s.get("preview") and s.get("over") in by_seq]
    music = {"pcmap": pcmap, "songs": sigma + songs,
             "plugin": {os_: "%s/%s" % (release, music_cfg[os_]) for os_ in ("windows", "mac") if release and music_cfg.get(os_)}}

    cursor_path = ROOT / "data" / "web_edits_cursor.txt"
    payload = {
        "project": config.get("project", "Pokedex"), "dex_size": config.get("dex_size", 151),
        "species": entries, "types": dexlib.TYPES, "checks": dexlib.CHECK_LIST,
        "custom": {"move": engine["custom"]["moves"], "ability": engine["custom"]["abilities"]},
        "music": music,
        "images": images, "sprites": sprite_info, "ds_sprites": ds_sprites, "showdown": showdown, "studio": studio,
        # the held items you can get in Origin HeartGold (scripts/set_predictor.py items): the team builder offers only these
        "game_items": json.loads((ROOT / "data" / "engine" / "game_items.json").read_text(encoding="utf-8"))["battle"]
        if (ROOT / "data" / "engine" / "game_items.json").exists() else [],
        # our own held items (Mega Stones), data/engine/our_items.json
        "our_items": json.loads((ROOT / "data" / "engine" / "our_items.json").read_text(encoding="utf-8"))["items"]
        if (ROOT / "data" / "engine" / "our_items.json").exists() else [],
        "shinies": saved("shiny"), "cries": cries,
        "official_species": json.loads(official_path.read_text(encoding="utf-8"))["species"] if official_path.exists() else [],
        # the three official Pokemon whose battle animation fits each of ours best (scripts/anim_pick.py)
        "anim_picks": anim_pick.all_picks() if official_path.exists() else {},
        "legendaries": yaml.safe_load(legendaries_path.read_text(encoding="utf-8")) if legendaries_path.exists() else {},
        # Origin HeartGold's changes to official moves (type, category, power), for the damage calc in TEAMS
        "origin_moves": (yaml.safe_load((ROOT / "data" / "engine" / "origin.yaml").read_text(encoding="utf-8")) or {}).get("move_changes") or {},
        "type_shares": yaml.safe_load((ROOT / "data" / "engine" / "type_shares.yaml").read_text(encoding="utf-8")),
        "story_moves": story_moves.build()[0],
        # the trainer studio's base classes (ids, names, caption fields; the pictures are a sheet in the website's
        # storage, scripts/trainer_bases.py)
        "trainer_bases": json.loads((ROOT / "data" / "trainer_bases.json").read_text(encoding="utf-8")) if (ROOT / "data" / "trainer_bases.json").exists() else None,
        # the 28 animated classes' intro scripts (poses, shifts, timing; scripts/trainer_anims.py), for the studio's ANIM step
        "trainer_anims": json.loads((ROOT / "data" / "trainer_anims.json").read_text(encoding="utf-8")) if (ROOT / "data" / "trainer_anims.json").exists() else None,
        "characters": yaml.safe_load((ROOT / "data" / "characters.yaml").read_text(encoding="utf-8")) if (ROOT / "data" / "characters.yaml").exists() else [],
        # which claimable roles meet in the story, so one person's trainers that meet cannot be merged into one
        "role_pairs": json.loads((ROOT / "data" / "role_pairs.json").read_text(encoding="utf-8")) if (ROOT / "data" / "role_pairs.json").exists() else {},
        "official_balance": json.loads((ROOT / "data" / "engine" / "official_balance.json").read_text(encoding="utf-8")) if (ROOT / "data" / "engine" / "official_balance.json").exists() else {"gens": {}},
        "requests": yaml.safe_load((ROOT / "data" / "requests.yaml").read_text(encoding="utf-8")) if (ROOT / "data" / "requests.yaml").exists() else [],
        "problems": report("web_problems.json"),
        "web": dict(config.get("web_edits") or {}, cursor=int(cursor_path.read_text().strip() or 0) if cursor_path.exists() else 0),
        "lists": {
            "moves": engine["engine_names"]["moves"], "abilities": engine["engine_names"]["abilities"],
            "move_categories": dexlib.MOVE_CATEGORIES, "move_targets": dexlib.MOVE_TARGETS,
            "move_name_limit": dexlib.MOVE_NAME_LIMIT, "ability_name_limit": dexlib.ABILITY_NAME_LIMIT,
            "tm_hm": engine["tm_hm_order"],
            "growth_rates": dexlib.GROWTH_RATES, "egg_groups": dexlib.EGG_GROUPS, "body_colors": dexlib.BODY_COLORS,
            "evolution_methods": list(dexlib.EVOLUTION_METHODS),
            "name_limit": dexlib.NAME_LIMIT, "category_limit": dexlib.CATEGORY_LIMIT,
        },
    }
    blob = json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")
    engine_js = (ROOT / "scripts" / "cry_engine.js").read_text(encoding="utf-8")
    page = PAGE.read_text(encoding="utf-8").replace("/*CRY_ENGINE*/", engine_js.replace("</", "<\\/"), 1)
    page = page.replace("/*DATA*/null", blob).replace("@@TITLE@@", str(payload["project"]))
    (SITE / "index.html").write_text(page, encoding="utf-8")
    print("Built site/index.html")


if __name__ == "__main__":
    main()
