"""Shared helpers for the Sigma Dex scripts: loading, constants, template, completeness."""
import json
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
SPECIES_DIR = ROOT / "data" / "species"
CONFIG_PATH = ROOT / "data" / "config.yaml"

ENGINE_PATH = ROOT / "data" / "engine" / "expansion.yaml"

# The 18 types a Pokemon can have in pokeemerald-expansion.
TYPES = [
    "Normal", "Fire", "Water", "Grass", "Electric", "Ice", "Fighting", "Poison", "Ground",
    "Flying", "Psychic", "Bug", "Rock", "Ghost", "Dragon", "Dark", "Steel", "Fairy",
]
STATS = ["hp", "attack", "defense", "sp_attack", "sp_defense", "speed"]
GROWTH_RATES = ["erratic", "fast", "medium_fast", "medium_slow", "slow", "fluctuating"]
EGG_GROUPS = [
    "monster", "water_1", "water_2", "water_3", "bug", "flying", "field", "fairy", "grass",
    "human_like", "mineral", "amorphous", "dragon", "ditto", "undiscovered",
]
BODY_COLORS = ["red", "blue", "yellow", "green", "black", "brown", "purple", "gray", "white", "pink"]
GENDER_VALUES = [0, 12.5, 25, 50, 75, 87.5, 100, "genderless"]
# Our method name -> the constant the game uses. "other" = needs custom code.
EVOLUTION_METHODS = {
    "level": "EVO_LEVEL",
    "item": "EVO_ITEM",
    "trade": "EVO_TRADE",
    "trade_item": "EVO_TRADE_ITEM",
    "friendship": "EVO_FRIENDSHIP",
    "friendship_day": "EVO_FRIENDSHIP_DAY",
    "friendship_night": "EVO_FRIENDSHIP_NIGHT",
    "level_attack_higher": "EVO_LEVEL_ATK_GT_DEF",
    "level_attack_equal": "EVO_LEVEL_ATK_EQ_DEF",
    "level_defense_higher": "EVO_LEVEL_ATK_LT_DEF",
    "beauty": "EVO_BEAUTY",
    "other": None,
}
LEVEL_METHODS = ("level", "level_attack_higher", "level_attack_equal", "level_defense_higher")
ITEM_METHODS = ("item", "trade_item")
MAX_EVOLUTIONS = 5           # EVOS_PER_MON

# Text limits in pokeemerald-expansion (include/constants/global.h, struct SpeciesInfo).
NAME_LIMIT = 10              # POKEMON_NAME_LENGTH in the HeartGold decomp; Origin abbreviates longer ones ("FluttrMane")
CATEGORY_LIMIT = 12          # categoryName[13]
MOVE_NAME_LIMIT = 16
ABILITY_NAME_LIMIT = 16
DESCRIPTION_LINES = 3
DESCRIPTION_LINE_LENGTH = 40

def slugify(name):
    return re.sub(r"[^a-z0-9]+", "-", str(name).lower()).strip("-")


def scalar(value):
    """One value as YAML text: plain when that is safe, quoted otherwise."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return "%g" % value
    text = str(value).strip()
    if re.match(r"^[A-Za-z][A-Za-z0-9 ._'\-]*$", text) and text.lower() not in (
        "yes", "no", "on", "off", "true", "false", "null", "y", "n",
    ):
        return text
    return json.dumps(text, ensure_ascii=False)


def flow_map(mapping, keys):
    parts = ["%s: %s" % (k, scalar(mapping[k])) for k in keys if mapping.get(k) is not None]
    parts += ["%s: %s" % (k, scalar(v)) for k, v in mapping.items() if k not in keys and v is not None]
    return "{" + ", ".join(parts) + "}"


def render_species(data):
    """The canonical text of a species file: every field, in a fixed order, with its hint."""
    lines = []

    def put(indent, key, text="", comment=None):
        line = "%s%s:%s" % ("  " * indent, key, " " + text if text != "" else "")
        lines.append(line.ljust(24) + " # " + comment if comment and len(line) <= 40 else line)

    def put_list(indent, key, values, comment):
        items = [scalar(v) for v in listing(values)]
        text = "[" + ", ".join(items) + "]"
        if len(text) <= 32:
            put(indent, key, text, comment)
            return
        lines.append("%s# %s" % ("  " * indent, comment))
        current = "%s%s: [" % ("  " * indent, key)
        pad = " " * len(current)
        for i, item in enumerate(items):
            piece = item + ("," if i < len(items) - 1 else "]")
            if len(current) + len(piece) > 92 and current.strip():
                lines.append(current.rstrip())
                current = pad
            current += piece + " "
        lines.append(current.rstrip())

    def put_block(indent, key, entries, keys, comment):
        entries = [e for e in listing(entries) if isinstance(e, dict)]
        if not entries:
            put(indent, key, "[]", comment)
            return
        lines.append("%s# %s" % ("  " * indent, comment))
        put(indent, key)
        lines.extend("%s  - %s" % ("  " * indent, flow_map(e, keys)) for e in entries)

    credits, abilities, stats = section(data, "credits"), section(data, "abilities"), section(data, "base_stats")
    items, learnset, design = section(data, "held_items"), section(data, "learnset"), section(data, "design")
    assets, engine = section(data, "assets"), section(data, "engine")
    sid = slugify(data.get("name") or "name")

    lines.append("# Sigma Dex species file. What every field means: docs/DEX_DATA.md#field-guide")
    put(0, "dex", scalar(data.get("dex")))
    put(0, "name", scalar(data.get("name")))
    lines.append("")
    put(0, "credits")
    put(1, "designer", scalar(credits.get("designer")), "who came up with it (Discord name)")
    put(1, "artist", scalar(credits.get("artist")), "who drew the concept art")
    lines.append("")
    put_list(0, "types", data.get("types"), "1 or 2 types, e.g. [Grass, Steel]")
    lines += ["", "# --- Pokedex page ---"]
    put(0, "category", scalar(data.get("category")), 'e.g. Seed  (shown in game as "Seed Pokemon"), max 12 characters')
    description = data.get("description")
    if isinstance(description, str) and "\n" in description.strip():
        put(0, "description", "|", "the Pokedex entry text: max 3 lines of about 40 characters (the game shows 3)")
        lines.extend("  " + row.strip() for row in description.strip().split("\n"))
    else:
        put(0, "description", scalar(description), "the Pokedex entry text: max 3 lines of about 40 characters (the game shows 3)")
    put(0, "height_m", scalar(data.get("height_m")), "e.g. 0.7")
    put(0, "weight_kg", scalar(data.get("weight_kg")), "e.g. 6.9")
    put(0, "body_color", scalar(data.get("body_color")), "red blue yellow green black brown purple gray white pink")
    lines += ["", "# --- Battle data ---"]
    put(0, "abilities")
    put(1, "primary", scalar(abilities.get("primary")))
    put(1, "secondary", scalar(abilities.get("secondary")), "optional")
    put(1, "hidden", scalar(abilities.get("hidden")), "optional")
    lines.append("")
    put(0, "base_stats", "", "each 1-255")
    for stat in STATS:
        put(1, stat, scalar(stats.get(stat)))
    lines.append("")
    ev = data.get("ev_yield")
    ev = {k: v for k, v in ev.items() if v} if isinstance(ev, dict) else {}
    put(0, "ev_yield", flow_map(ev, STATS) if ev else "", "EVs given when defeated, 1-3 points total, e.g. {speed: 1}")
    put(0, "catch_rate", scalar(data.get("catch_rate")), "3 (legendary) to 255 (very easy)")
    put(0, "base_exp", scalar(data.get("base_exp")), "exp yield when defeated, e.g. 64")
    put(0, "growth_rate", scalar(data.get("growth_rate")), "erratic fast medium_fast medium_slow slow fluctuating")
    put(0, "base_friendship", scalar(data.get("base_friendship")), "70 is the standard value")
    lines += ["", "# --- Breeding ---"]
    put(0, "gender", scalar(data.get("gender")), "percent male: 0, 12.5, 25, 50, 75, 87.5, 100 - or genderless")
    put_list(0, "egg_groups", data.get("egg_groups"), "1 or 2, e.g. [field, grass]")
    put(0, "egg_cycles", scalar(data.get("egg_cycles")), "hatch time, 20 is typical")
    lines.append("")
    put(0, "held_items", "", "items wild ones can hold (optional)")
    put(1, "common", scalar(items.get("common")))
    put(1, "rare", scalar(items.get("rare")))
    lines += ["", "# --- Evolution: what THIS Pokemon evolves INTO ---"]
    evolutions = [e for e in listing(data.get("evolutions")) if isinstance(e, dict)]
    if evolutions:
        put(0, "evolutions")
        for evo in evolutions:
            keys = [k for k in ("into", "method", "level", "item", "note") if evo.get(k) is not None]
            keys += [k for k in evo if k not in keys and evo[k] is not None]
            for i, key in enumerate(keys):
                lines.append("  %s %s: %s" % ("-" if i == 0 else " ", key, scalar(evo[key])))
    else:
        lines += [
            "evolutions: []",
            "# evolutions:",
            "#   - into: leafsteel    # file name of the target, without .yaml",
            "#     method: level      # level | item | trade | friendship | ... full list in docs/DEX_DATA.md#field-guide",
            "#     level: 16          # for method: level",
            "#     item:              # for method: item, e.g. Thunder Stone",
            "#     note:              # anything else worth knowing",
        ]
    lines += ["", "# --- Forms: other forms of this Pokemon (only what differs from the normal form) ---"]
    forms = [f for f in listing(data.get("forms")) if isinstance(f, dict)]
    if forms:
        put(0, "forms")
        order = ("name", "changes", "how", "types", "abilities", "base_stats", "look", "body_color", "body_shape", "movement", "notes")
        for form in forms:
            keys = [k for k in order if form.get(k) not in (None, "", [], {})] + [k for k in form if k not in order and form[k] not in (None, "", [], {})]
            for i, key in enumerate(keys):
                lead = "  %s %s:" % ("-" if i == 0 else " ", key)
                value = form[key]
                if key in ("abilities", "base_stats") and isinstance(value, dict):
                    sub = [k for k in (("primary", "secondary", "hidden") if key == "abilities" else STATS) if value.get(k) not in (None, "")]
                    lines.append(lead + " " + flow_map({k: value[k] for k in sub}, sub))
                elif key == "types":
                    lines.append(lead + " [" + ", ".join(scalar(v) for v in listing(value)) + "]")
                elif isinstance(value, (dict, list)):   # e.g. a merged species' ev_yield, learnset or credits (2026-11-25)
                    lines.append(lead + " " + yaml.safe_dump(value, default_flow_style=True, sort_keys=False, allow_unicode=True, width=10 ** 6).strip())
                else:
                    lines.append(lead + " " + scalar(value))
    else:
        lines += [
            "forms: []",
            "# forms:",
            "#   - name: Winter form    # what the form is called",
            "#     changes: looks       # looks = only its pictures | battle = its type, stats or ability too",
            "#     how: It turns white when it snows.   # how and when it changes form",
            "#     types: [Ice]         # only if they differ",
            "#     look: It is white with ...           # what it looks like in this form",
        ]
    lines += ["", "# --- Moves ---"]
    put(0, "learnset")
    put_block(1, "level_up", learnset.get("level_up"), ("level", "move"), "e.g. [{level: 1, move: Tackle}, {level: 7, move: Vine Whip}]; level 0 = learned when evolving into this Pokemon")
    put_list(1, "tm_hm", learnset.get("tm_hm"), "e.g. [Cut, Solar Beam] - only the game's TMs and HMs")
    put_list(1, "tutor", learnset.get("tutor"), "moves a move tutor can teach it")
    put_list(1, "egg", learnset.get("egg"), "only needed for the first stage of an evolution line")
    lines += ["", "# --- Where it is found ---"]
    put_block(0, "encounters", data.get("encounters"), ("location", "method", "levels", "rate"),
              "e.g. [{location: Route 1, method: grass, levels: 2-4, rate: 20}]")
    lines += ["", "# --- Design ---"]
    put(0, "design")
    put(1, "concept", scalar(design.get("concept")), "what is it? one or two sentences")
    put(1, "name_origin", scalar(design.get("name_origin")))
    put(1, "notes", scalar(design.get("notes")))
    put(1, "wishes", scalar(design.get("wishes")), "for Claude: how it should play, move ideas")
    put(1, "claude_fill", scalar(bool(design.get("claude_fill"))), "true = Claude may fill in what is missing")
    put_list(1, "filled_by_claude", design.get("filled_by_claude"), "fields Claude filled in (people can change them)")
    sure = design.get("claude_sure")
    if isinstance(sure, dict) and sure:
        lines.append("  claude_sure:             # how sure Claude is about each field it filled in, 0-100 (docs/DEX_DATA.md#letting-claude-fill-in-a-pokemon)")
        for label, value in sure.items():
            lines.append("    %s: %s" % (scalar(label), scalar(value)))
    put(1, "body_shape", scalar(design.get("body_shape")), "for the sprite studio, e.g. a quadruped body (docs/ART.md#the-sprite-studio)")
    put(1, "movement", scalar(design.get("movement")), "e.g. It walks on four legs. / It floats in the air.")
    put(1, "look", scalar(design.get("look")), "what it looks like, a few plain sentences: It is a ...")
    lines += ["", "# --- Assets (paths inside this repo, leave empty until the file exists) ---"]
    put(0, "assets")
    put(1, "concept_art", scalar(assets.get("concept_art")), "e.g. assets/concept-art/%s.png" % sid)
    put(1, "front_sprite", scalar(assets.get("front_sprite")), "front.png      64x64, 16 colors")
    put(1, "front_anim", scalar(assets.get("front_anim")), "anim_front.png 64x128, two frames stacked")
    put(1, "back_sprite", scalar(assets.get("back_sprite")), "back.png       64x64, same 16 colors as the front")
    put(1, "icon", scalar(assets.get("icon")), "icon.png       32x64, two frames stacked")
    put(1, "footprint", scalar(assets.get("footprint")), "footprint.png  16x16, black and white")
    put(1, "shiny_palette", scalar(assets.get("shiny_palette")), "shiny.pal      the 16 colors of the shiny version")
    put(1, "cry", scalar(assets.get("cry")), "sound file")
    lines += ["", "# --- Game engine details (only matter once sprites exist, see docs/GAME_TECH.md#the-game-we-build-on) ---"]
    put(0, "engine")
    put(1, "no_flip", scalar(bool(engine.get("no_flip"))), "true if the sprite must never be mirrored")
    put(1, "elevation", scalar(engine.get("elevation") or 0), "pixels it floats above the ground in battle")
    put(1, "front_y_offset", scalar(engine.get("front_y_offset")), "pixels the front sprite is moved down")
    put(1, "back_y_offset", scalar(engine.get("back_y_offset")), "pixels the back sprite is moved down")
    put(1, "icon_palette", scalar(engine.get("icon_palette")), "0, 1 or 2 - which shared icon palette fits best")
    put(1, "safari_flee_rate", scalar(engine.get("safari_flee_rate") or 0))
    if engine.get("anim_from"):      # picked on the website (2026-11-23); empty = the closest official one (anim_pick.py)
        put(1, "anim_from", scalar(engine.get("anim_from")), "the official Pokemon whose battle animation it borrows")
    return "\n".join(lines) + "\n"


def prune(value):
    """Drop everything empty, so two versions of a species can be compared by content."""
    if isinstance(value, dict):
        cleaned = {k: prune(v) for k, v in value.items()}
        return {k: v for k, v in cleaned.items() if v not in (None, "", [], {}, False, 0) or (v == 0 and k in ("gender", "level"))}
    if isinstance(value, list):
        return [prune(v) for v in value]
    if isinstance(value, str):
        return "\n".join(row.strip() for row in value.strip().split("\n"))
    return value


def write_species(path, data):
    """Write a species file in canonical form. Refuses if anything would get lost."""
    text = render_species(data)
    if prune(yaml.safe_load(text)) != prune(data):
        raise ValueError("%s has content the file format cannot hold - check for misspelled field names" % path.name)
    path.write_text(text, encoding="utf-8")


def norm(text):
    """Compare names loosely: 'Solar Beam', 'SolarBeam' and 'SOLAR_BEAM' are the same."""
    return re.sub(r"[^a-z0-9]", "", str(text).lower())


def constant(text):
    """'Vine Whip' -> 'VINE_WHIP', the way the game's C constants are written."""
    return re.sub(r"[^A-Z0-9]+", "_", str(text).upper()).strip("_")


# New moves and abilities: what the files in data/custom_*.yaml may contain.
MOVE_CATEGORIES = ["physical", "special", "status"]
MOVE_TARGETS = ["one opponent", "all opponents", "everyone else", "the user", "an ally", "user and allies",
                "the whole field", "a random opponent"]
CUSTOM_FIELDS = {
    "moves": ("id", "name", "type", "category", "power", "accuracy", "pp", "priority", "target", "contact",
              "effect", "effect_chance", "similar_to", "notes", "designer", "implemented"),
    "abilities": ("id", "name", "description", "effect", "similar_to", "notes", "designer", "implemented"),
}
CUSTOM_HEADERS = {
    "moves": "# New moves invented for this project (moves that do not exist in the game yet,\n"
             "# see data/engine/expansion.yaml for the 846 that do). Edit them on the website.\n"
             "# Each one has to be programmed into the game; 'implemented: true' marks the ones that are.\n",
    "abilities": "# New abilities invented for this project (abilities that do not exist in the game yet,\n"
                 "# see data/engine/expansion.yaml for the 319 that do). Edit them on the website.\n"
                 "# Each one has to be programmed into the game; 'implemented: true' marks the ones that are.\n",
}



# Pokemon removed on the website: species id -> name. The Google Sheet and the Google Doc still list them
# until someone deletes the row or line, and without this list their imports would create them again.
REMOVED = Path(__file__).resolve().parent.parent / "data" / "removed_species.json"


def load_removed():
    return json.loads(REMOVED.read_text(encoding="utf-8")) if REMOVED.exists() else {}


def write_removed(removed):
    REMOVED.write_text(json.dumps(removed, indent=1, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")


def removed_name(name, removed):
    """The name of a removed Pokemon that `name` matches, or None."""
    return next((old for old in removed.values() if norm(old) == norm(name)), None)

def load_custom(kind):
    """The project's own moves or abilities (kind is 'moves' or 'abilities')."""
    with open(ROOT / "data" / ("custom_%s.yaml" % kind), encoding="utf-8") as handle:
        entries = (yaml.safe_load(handle) or {}).get(kind) or []
    entries = [e for e in entries if isinstance(e, dict) and e.get("name")]
    for entry in entries:
        entry.setdefault("id", slugify(entry["name"]))
    return entries


def write_custom(kind, entries):
    ordered = [{k: e[k] for k in CUSTOM_FIELDS[kind] if e.get(k) not in (None, "", False)} for e in entries]
    ordered.sort(key=lambda e: norm(e["name"]))
    body = yaml.safe_dump({kind: ordered}, sort_keys=False, allow_unicode=True, width=100) if ordered else "%s: []\n" % kind
    (ROOT / "data" / ("custom_%s.yaml" % kind)).write_text(CUSTOM_HEADERS[kind] + body, encoding="utf-8")


def check_custom(kind, entry, engine_names):
    """Problems with one custom move or ability, as a list of sentences."""
    problems = []
    limit = MOVE_NAME_LIMIT if kind == "moves" else ABILITY_NAME_LIMIT
    what = "move" if kind == "moves" else "ability"
    name = entry.get("name")
    if not isinstance(name, str) or not name.strip():
        return ["the %s needs a name" % what]
    if len(name) > limit:
        problems.append("the name '%s' is %d characters, the game fits at most %d" % (name, len(name), limit))
    if norm(name) in engine_names:
        problems.append("'%s' already exists in the game - it does not need to be described as a new %s" % (name, what))
    if not isinstance(entry.get("effect"), str) or not entry["effect"].strip():
        problems.append("describe what the %s does (effect)" % what)
    for key in ("effect", "notes", "description", "similar_to", "designer"):
        if entry.get(key) is not None and not isinstance(entry[key], str):
            problems.append("%s must be text" % key)
    if kind == "moves":
        if entry.get("type") not in TYPES:
            problems.append("type must be one of: %s" % ", ".join(TYPES))
        if entry.get("category") not in MOVE_CATEGORIES:
            problems.append("category must be physical, special or status")
        if entry.get("target") is not None and entry["target"] not in MOVE_TARGETS:
            problems.append("target must be one of: %s" % ", ".join(MOVE_TARGETS))
        for key, low, high in (("power", 1, 250), ("accuracy", 1, 100), ("pp", 1, 40), ("priority", -7, 5), ("effect_chance", 1, 100)):
            value = entry.get(key)
            if value is not None and (not isinstance(value, int) or isinstance(value, bool) or not low <= value <= high):
                problems.append("%s must be a whole number %d to %d, found %r" % (key, low, high, value))
        if entry.get("pp") is None:
            problems.append("the move needs PP")
        if entry.get("category") == "status" and entry.get("power"):
            problems.append("a status move has no power")
        if entry.get("category") in ("physical", "special") and not entry.get("power"):
            problems.append("a %s move needs a power (use 1 if the damage is special, and explain it in the effect)" % entry.get("category"))
    return problems


def load_engine():
    """Names the unmodified game knows, plus this project's custom moves and abilities."""
    with open(ENGINE_PATH, encoding="utf-8") as handle:
        engine = yaml.safe_load(handle)
    custom = {kind: load_custom(kind) for kind in ("moves", "abilities")}
    origin_path = ROOT / "data" / "engine" / "origin.yaml"
    if origin_path.exists():         # Origin HeartGold's TMs/HMs replace the old GBA list (2026-11-12)
        with open(origin_path, encoding="utf-8") as handle:
            origin = yaml.safe_load(handle)
        engine["tms"], engine["hms"] = origin["tms"], origin["hms"]
    return {
        "moves": {norm(m) for m in engine["moves"]} | {norm(e["name"]) for e in custom["moves"]},
        "abilities": {norm(a) for a in engine["abilities"]} | {norm(e["name"]) for e in custom["abilities"]},
        "tm_hm": {norm(m) for m in engine["tms"] + engine["hms"]},
        "tm_hm_order": engine["tms"] + engine["hms"],
        "constants": {norm(name): const for kind in ("moves", "abilities") for name, const in engine[kind].items()},
        "names": {
            "moves": sorted(list(engine["moves"]) + [e["name"] for e in custom["moves"]]),
            "abilities": sorted(list(engine["abilities"]) + [e["name"] for e in custom["abilities"]]),
        },
        "engine_names": {"moves": list(engine["moves"]), "abilities": list(engine["abilities"])},
        "custom": custom,
    }


EVO_WORDS = {
    "level_attack_higher": "Attack > Defense", "level_attack_equal": "Attack = Defense",
    "level_defense_higher": "Attack < Defense",
}


def evolution_to_text(evo):
    """How an evolution is written in the spreadsheet: 'Lv 16', 'Thunder Stone', 'Trade', ..."""
    method = evo.get("method")
    if method == "level":
        return "Lv %s" % evo.get("level")
    if method in EVO_WORDS:
        return "Lv %s (%s)" % (evo.get("level"), EVO_WORDS[method])
    if method == "item":
        return str(evo.get("item"))
    if method == "trade":
        return "Trade"
    if method == "trade_item":
        return "Trade holding %s" % evo.get("item")
    if method == "friendship":
        return "Friendship"
    if method in ("friendship_day", "friendship_night"):
        return "Friendship (%s)" % method.split("_")[1]
    if method == "beauty":
        return "Beauty %s" % evo.get("level")
    return "Other: %s" % (evo.get("note") or "")


def text_to_evolution(text):
    """The reverse of evolution_to_text. Anything unrecognised is taken as an item name."""
    text = str(text).strip()
    low = text.lower()
    match = re.match(r"^(?:lv\.?|lvl\.?|level)?\s*(\d+)\s*(?:\((.*)\))?$", low)
    if match:
        extra = (match.group(2) or "").replace(" ", "")
        for method, words in EVO_WORDS.items():
            if extra == words.lower().replace(" ", ""):
                return {"method": method, "level": int(match.group(1))}
        return {"method": "level", "level": int(match.group(1))}
    if low == "trade":
        return {"method": "trade"}
    if low.startswith("trade holding "):
        return {"method": "trade_item", "item": text[len("trade holding "):].strip()}
    if low.startswith("friendship"):
        for time in ("day", "night"):
            if time in low:
                return {"method": "friendship_" + time}
        return {"method": "friendship"}
    match = re.match(r"^beauty\s*(\d+)$", low)
    if match:
        return {"method": "beauty", "level": int(match.group(1))}
    if low.startswith("other"):
        return {"method": "other", "note": text[5:].lstrip(": ").strip() or "not described yet"}
    return {"method": "item", "item": text}


# Every field a species file may contain. Anything else is a typo.
FIELDS = {
    "dex": None, "name": None, "types": None, "category": None, "description": None, "height_m": None,
    "weight_kg": None, "body_color": None, "ev_yield": None, "catch_rate": None, "base_exp": None,
    "growth_rate": None, "base_friendship": None, "gender": None, "egg_groups": None, "egg_cycles": None,
    "evolutions": None, "encounters": None, "forms": None,
    "credits": ("designer", "artist"),
    "abilities": ("primary", "secondary", "hidden"),
    "base_stats": tuple(STATS),
    "held_items": ("common", "rare"),
    "learnset": ("level_up", "tm_hm", "tutor", "egg"),
    "design": ("concept", "name_origin", "notes", "wishes", "claude_fill", "filled_by_claude", "claude_sure", "body_shape", "look",
               "movement"),
    "assets": ("concept_art", "front_sprite", "front_anim", "back_sprite", "icon", "footprint", "shiny_palette", "cry"),
    "engine": ("no_flip", "elevation", "front_y_offset", "back_y_offset", "icon_palette", "safari_flee_rate", "anim_from"),
}


def unknown_fields(data):
    found = []
    for key, value in data.items():
        if key not in FIELDS:
            found.append(key)
        elif FIELDS[key] and isinstance(value, dict):
            found.extend("%s.%s" % (key, sub) for sub in value if sub not in FIELDS[key])
    return found


def load_config():
    with open(CONFIG_PATH, encoding="utf-8") as handle:
        return yaml.safe_load(handle) or {}


def load_species():
    """Return ([(id, path, data)], [(path, message)]) sorted by dex number."""
    species, problems = [], []
    for path in sorted(SPECIES_DIR.glob("*.yaml")):
        try:
            with open(path, encoding="utf-8") as handle:
                data = yaml.safe_load(handle)
        except yaml.YAMLError as exc:
            problems.append((path, "not valid YAML: %s" % str(exc).replace("\n", " ")))
            continue
        if not isinstance(data, dict):
            problems.append((path, "file is empty or not a mapping"))
            continue
        species.append((path.stem, path, data))
    species.sort(key=lambda item: (item[2].get("dex") if isinstance(item[2].get("dex"), int) else 10**6, item[0]))
    return species, problems


def identify(name, number, current, last):
    """Which Pokemon does a row of the sheet / a line of the doc mean? Returns its id, or None for a name that is new
    (or, with no name, an open slot). Raises ValueError when it cannot be told safely - the caller reports that.

    A row is identified by the Pokemon in it, not by its number, because numbers change when the dex is reordered
    on the website while the sheet and doc keep showing the old ones.
      current = {id: (dex, name)}  the species files now
      last    = {id: (number, name)} what the sheet / doc showed at the last import, or None before the first import
    1. the name is the name of a Pokemon now -> that one (the number in the row is ignored)
    2. the name is what the row said at the last import (the Pokemon was renamed on the website since), at the
       same number -> that one
    3. an unknown name on the number where a Pokemon stood at the last import -> a rename of that Pokemon, but only
       if it has not moved or been renamed since; otherwise it is ambiguous
    4. an unknown name on a number nobody had before: a new Pokemon, if the slot is open
    5. no name at all: whoever is in that slot, but only if the row stood on that number at the last import
    """
    by_name = {norm(shown): sid for sid, (_, shown) in current.items()}
    slot = {dex: sid for sid, (dex, _) in current.items()}
    seen = {sid: entry for sid, entry in (last or {}).items() if sid in current}
    key = norm(name)
    if key:
        if key in by_name:
            return by_name[key]
        for sid, (old_number, old_name) in seen.items():
            if old_number == number and norm(old_name) == key:
                return sid
        before = [sid for sid, (old_number, _) in seen.items() if old_number == number]
        if len(before) > 1:
            raise ValueError("number %d is ambiguous: it belonged to several Pokemon at the last import" % number)
        if before:
            sid = before[0]
            if current[sid][0] == number and norm(current[sid][1]) == norm(seen[sid][1]):
                return sid
            raise ValueError("'%s' is not a known name. Number %d used to be %s, which has since been moved or renamed on the website, "
                             "so this cannot be told apart from a rename - rename it on the website" % (name, number, seen[sid][1]))
        if number in slot:
            raise ValueError("'%s' is not a known name and number %d now belongs to %s - the numbers on this list are out of date; "
                             "add a new Pokemon on the website, or paste the current export/sheet.csv first" % (name, number, current[slot[number]][1]))
        return None
    if number not in slot:
        return None
    sid = slot[number]
    if last is None or (sid in seen and seen[sid][0] == number):
        return sid
    raise ValueError("this row has no name, and number %d may belong to another Pokemon now - write the name" % number)


def change_layout(layout, ops):
    """Apply reorder steps to a dex layout: a list with one entry per slot (slot 1 first), each a species id or None.

    The same rules are in scripts/site_template.html (arrange), so the website shows what the import will do.
      {"op": "move", "id": ..., "to": N}  the Pokemon takes slot N. An empty slot N is simply filled; a taken one
                                           makes the Pokemon in between shift one slot to make room.
      {"op": "insert", "at": N}           a new empty slot N; everything from N on moves down one (the last slot must be empty).
      {"op": "close", "at": N}            removes the empty slot N; everything after it moves up one.
      {"op": "set", "layout": [...], "from": [...]}
                                           the whole new order at once (ids and None, from slot 1). "from" is the
                                           order the person started from: if the dex has changed since then, nothing
                                           happens. The new order must hold exactly the same Pokemon, each once.
    Returns a new list of the same length. Raises ValueError, and then nothing is changed.
    """
    layout = list(layout)
    size = len(layout)
    if not isinstance(ops, list) or not 1 <= len(ops) <= 50:
        raise ValueError("a reorder needs between 1 and 50 steps")
    for op in ops:
        if not isinstance(op, dict):
            raise ValueError("a reorder step is not an object")
        if op.get("op") == "set":
            layout = set_layout(layout, op.get("layout"), op.get("from"))
            continue
        kind, slot = op.get("op"), op.get("to", op.get("at"))
        if not isinstance(slot, int) or isinstance(slot, bool) or not 1 <= slot <= size:
            raise ValueError("slot %r is outside the dex (1-%d)" % (slot, size))
        if kind == "move":
            if op.get("id") not in layout:
                raise ValueError("%r is not in the dex" % op.get("id"))
            old = layout.index(op["id"])
            if layout[slot - 1] is None:
                layout[old], layout[slot - 1] = None, op["id"]
            else:
                layout.insert(slot - 1, layout.pop(old))
        elif kind == "insert":
            if layout[-1] is not None:
                raise ValueError("the last slot (#%d) is taken, so nothing can move down" % size)
            layout.insert(slot - 1, None)
            layout.pop()
        elif kind == "close":
            if layout[slot - 1] is not None:
                raise ValueError("slot #%d is not empty" % slot)
            layout.pop(slot - 1)
            layout.append(None)
        else:
            raise ValueError("unknown reorder step %r" % kind)
    return layout


def set_layout(layout, new, start):
    """The "set" reorder step: see change_layout. Checks everything before changing anything."""
    size = len(layout)
    if not isinstance(new, list) or len(new) > size or any(x is not None and not isinstance(x, str) for x in new):
        raise ValueError("the new order is not a list of Pokemon")
    used = len(layout)
    while used and layout[used - 1] is None:
        used -= 1
    if start is not None and list(start) != layout[:used]:
        raise ValueError("the dex changed while this new order was being made, so it was not used; open Change dex numbers again")
    ids = [x for x in new if x is not None]
    if len(ids) != len(set(ids)):
        raise ValueError("a Pokemon is twice in the new order")
    if set(ids) != {x for x in layout if x is not None}:
        raise ValueError("the new order does not hold exactly the Pokemon of the dex")
    return list(new) + [None] * (size - len(new))


def section(data, key):
    value = data.get(key)
    return value if isinstance(value, dict) else {}


def listing(value):
    return value if isinstance(value, list) else []


def bst(data):
    stats = section(data, "base_stats")
    values = [stats.get(stat) for stat in STATS]
    if all(isinstance(v, int) for v in values):
        return sum(values)
    return None


def filled(value):
    return value is not None and value != "" and value != [] and value != {}


# (section, label, path) - everything a species needs before it can go into the game.
# The website uses the same list, so keep it as plain data.
CHECK_LIST = [
    ("Identity", "types", "types"),
    ("Identity", "designer credit", "credits.designer"),
    ("Dex page", "category", "category"),
    ("Dex page", "description", "description"),
    ("Dex page", "height", "height_m"),
    ("Dex page", "weight", "weight_kg"),
    ("Dex page", "body color", "body_color"),
    ("Stats", "base stats", "base_stats.*"),
    ("Stats", "ability", "abilities.primary"),
    ("Stats", "EV yield", "ev_yield"),
    ("Stats", "catch rate", "catch_rate"),
    ("Stats", "base exp", "base_exp"),
    ("Stats", "growth rate", "growth_rate"),
    ("Stats", "base friendship", "base_friendship"),
    ("Breeding", "gender", "gender"),
    ("Breeding", "egg groups", "egg_groups"),
    ("Breeding", "egg cycles", "egg_cycles"),
    ("Moves", "level-up moves", "learnset.level_up"),
    ("Moves", "TM/HM moves", "learnset.tm_hm"),
    ("Location", "encounters", "encounters"),
    ("Design", "concept", "design.concept"),
    ("Art", "concept art", "assets.concept_art"),
    ("Art", "front sprite", "assets.front_sprite"),
    ("Art", "front animation frame", "assets.front_anim"),
    ("Art", "back sprite", "assets.back_sprite"),
    ("Art", "icon", "assets.icon"),
    ("Art", "footprint", "assets.footprint"),
    ("Art", "shiny palette", "assets.shiny_palette"),
    ("Art", "cry", "assets.cry"),
]


# Every label that can stand in design.filled_by_claude, with the field it stands for. The check labels above are
# the same words; these are the extra ones. Used to tell what people did from what Claude did.
CLAUDE_LABELS = dict([(label, path) for _section, label, path in CHECK_LIST] + [
    ("body shape", "design.body_shape"), ("look", "design.look"), ("movement", "design.movement"),
    ("tutor moves", "learnset.tutor"), ("egg moves", "learnset.egg"), ("evolutions", "evolutions"),
])


MOVE_KEYS = ("level_up", "tm_hm", "tutor", "egg")


def load_claude_moves():
    path = ROOT / "data" / "claude_moves.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def learnset_hash(data):
    import hashlib
    ls = data.get("learnset") or {}
    return hashlib.sha1(json.dumps({k: ls.get(k) or [] for k in MOVE_KEYS}, sort_keys=True).encode()).hexdigest()[:12]


def group_edited(sid, data, claude):
    """True when someone changed its moves after Claude last applied (then Claude's moves count as theirs)."""
    rec = claude.get(sid) or {}
    return bool(rec.get("_group")) or (bool(rec.get("_hash")) and rec["_hash"] != learnset_hash(data))


def claude_move_share(sid, data, claude):
    """{level_up: 0.75, ...}: the share of each move list that Claude added (the rest is people's)."""
    ls = data.get("learnset") or {}
    rec = claude.get(sid) or {}
    out = {}
    for key in MOVE_KEYS:
        cur = [e.get("move") if isinstance(e, dict) else e for e in (ls.get(key) or [])]
        if not cur:
            continue
        # a move Claude added counts as Claude's while it is there, also when people changed other moves since
        mine = {m for lv, m in rec.get(key, [])} if key == "level_up" else set(rec.get(key, []))
        out[key] = round(sum(1 for m in cur if m in mine) / len(cur), 3)
    return out


CLAUDE_MOVE_LABELS = {"level-up moves", "TM/HM moves", "tutor moves", "egg moves"}


def hand_over(merged, new, base):
    """A field a person changed (new versus the base they started from) is theirs now: it comes off
    design.filled_by_claude and design.claude_sure, so the website's people / Claude split and the "how sure" numbers
    follow. Labels the same save added stay: the website's "Fill in the empty ones for me" button marks what it
    filled as Claude's. Moves stay Claude's per move (data/claude_moves.json). Used by the website, Sheet and Doc
    imports."""
    design = merged.get("design") or {}
    labels = list(design.get("filled_by_claude") or [])
    added_now = set((new.get("design") or {}).get("filled_by_claude") or []) - set(
        (base.get("design") or {}).get("filled_by_claude") or [])
    def differs(a, b):
        return prune(a) != prune(b)
    theirs = [l for l in labels if l in CLAUDE_LABELS and l not in CLAUDE_MOVE_LABELS and l not in added_now and
              differs(value_at(new, CLAUDE_LABELS[l]), value_at(base, CLAUDE_LABELS[l]))]
    if not theirs:
        return []
    design["filled_by_claude"] = [l for l in labels if l not in theirs]
    sure = {k: v for k, v in (design.get("claude_sure") or {}).items() if k not in theirs}
    if sure:
        design["claude_sure"] = sure
    else:
        design.pop("claude_sure", None)
    merged["design"] = design
    return theirs


def value_at(data, path):
    if path == "base_stats.*":
        return data.get("base_stats")
    value = data
    for key in path.split("."):
        value = value.get(key) if isinstance(value, dict) else None
    return value


def has(data, path):
    if path == "base_stats.*":
        return bst(data) is not None
    value = data
    for key in path.split("."):
        value = value.get(key) if isinstance(value, dict) else None
    return filled(value)


CHECKS = [(_section, _label, (lambda d, _path=_path: has(d, _path))) for _section, _label, _path in CHECK_LIST]
SECTIONS = []
for _section, _label, _test in CHECKS:
    if _section not in SECTIONS:
        SECTIONS.append(_section)


def missing(data):
    """List of (section, label) still missing for this species."""
    return [(sec, label) for sec, label, test in CHECKS if not test(data)]


def completeness(data):
    return round(100 * (len(CHECKS) - len(missing(data))) / len(CHECKS))
