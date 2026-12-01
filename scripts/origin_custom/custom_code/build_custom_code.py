"""Our abilities (and later moves) in Origin HeartGold EN rc8 (+ advanced trainer AI), as NEW ids (Arvind 2026-10-08:
never take over an existing one). docs/CUSTOM_CODE_PLAN.md is the plan; this is its M0 (scaffold) + M1/M2 (the
abilities that need no new handler code, and Climate change = the Weather Switch proof of concept moved here).

What it does (every patched place is checked first, so another Origin build is refused):
  - a new ARM9 autoload section at 0x023CC000 (24 KiB) with our code and three tables; the main arena end
    (arm9 0x020D1970) goes down to 0x023CC000 (from 0x023D4000, or from 0x023D2000 when the nuzlocke code is in);
  - overlay 14 (battle engine): the ability handler table (328 entries, ids 0-327; one literal at 0x0223AA9C) and the
    ability flag table (2 bytes per id; 7 literals 0x02225F58...) are copied into the section with our ids appended,
    and the literals point at the copies. The flag copy keeps Origin's 312-327 exactly as they read today (crit-table
    bytes; fixing that is Arvind's call, CUSTOM_CODE_PLAN.md section 5);
  - text (a/0/2/7): bank 711 (ability names, 12 characters at most) gets a filler line for Origin's nameless 327 and
    our names from 328; bank 712 (descriptions) our descriptions from 328.

An ability here is a list of {event, handler} pairs. RECIPES says which pairs: taken from existing abilities ("donor"
id + the events wanted) and/or our own code (Thumb, compiled into the section). Ids and names: data/engine/custom_ids.yaml.

Runs on Arvind's own files (Nintendo data, never committed):
  ~/origin-en/.venv/bin/python scripts/origin_custom/custom_code/build_custom_code.py IN.nds OUT.nds [--test-trainer]
--test-trainer[=ID]: test build: Pikachu gets ability ID (default 328) and trainer 497 (the lab rival) becomes the test
opponent of scripts/origin_custom/custom_code/test_abilities.py.
Needs arm-none-eabi-gcc/binutils (Homebrew) and the English patch repo at ~/origin-en (ndspy and its msgtool).
"""
import json
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

import ndspy.code
import ndspy.narc
import ndspy.rom
import yaml

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
EN = Path.home() / "origin-en"
sys.path.insert(0, str(EN / "work/tools"))
import msgtool  # noqa: E402  (the English patch's message tool, Apache-2.0)

REGION, REGION_END = 0x023CC000, 0x023D2000
ARENA_HI_WORD = 0x020D1970
OV14, OV14_BASE = 14, 0x022007E0
ABILITY_TABLE, ABILITY_LITERAL, N_ABILITIES = 0x0224FF2C, 0x0223AA9C, 328
FLAG_TABLE = 0x0224D778
FLAG_LITERALS = (0x02225F58, 0x02225F68, 0x02225F88, 0x02225FF8, 0x02226008, 0x02226018, 0x02226028)
NAME_BANK, DESC_BANK = 711, 712
CC = ["arm-none-eabi-gcc", "-mthumb", "-mcpu=arm946e-s", "-Os", "-ffreestanding", "-fno-builtin", "-nostdlib",
      "-fno-pic", "-fno-common", "-Wall", "-Wextra", "-Werror", "-c"]

# An ability = (pairs, own add function or None, flags copied from this Origin ability, description).
# A pair source is (Origin ability id, (its events...)) = reuse that ability's handlers, or ("c", event, symbol) = our
# handler in abilities.c, or ("at", event, address) = one Origin handler by address.
# Donors (Origin ids): WATER_ABSORB 11, ICE_BODY 115, THICK_FAT 47, PUNK_ROCK 244, IMMUNITY 17, STORM_DRAIN 114,
# MOTOR_DRIVE 78, BEAST_BOOST 224, LEVITATE 26, SUPER_LUCK 105, CLEAR_BODY 29, MULTISCALE 136, PURIFYING_SALT 272
# (events 127/128/137 = can't get a status; its 117 = Ghost damage halved is left out).
STATUS_BLOCK = (272, (127, 128, 137))
LEVITATE = (26, (78, 76, 21, 25))
DRAW_IN = (114, (160, 66))           # Storm Drain's redirection checks that do not depend on the type
RECIPES = {
    328: ([(11, (88,)), (224, (196,))], None, 11, "Water moves heal it.{NEWLINE}A KO ups its highest stat."),
    329: ([LEVITATE, (105, (111,))], None, 26, "Immune to Ground moves.{NEWLINE}Ups its critical-hit ratio."),
    330: ([(29, (170, 169)), STATUS_BLOCK], None, 29, "Stats can't be lowered.{NEWLINE}Can't get a status problem."),
    331: ([(136, (109,)), STATUS_BLOCK], None, 136, "Half damage at full HP.{NEWLINE}Can't get a status problem."),
    332: ([], "cc_add", 2, "Turns rain into sun and{NEWLINE}sun into rain on entering."),
    333: ([(17, (127, 128, 31, 10, 3)), DRAW_IN, ("c", 159, "sg_radiation_159"), ("c", 88, "sg_radiation_88")], None, 114,
          "Draws in Poison moves to{NEWLINE}heal; can't be poisoned."),
    334: ([("c", 117, "sg_fossil_117")], None, 47, "Halves damage from{NEWLINE}Ghost and Dark moves."),
    335: ([("c", 20, "sg_ore_body_20")], None, 115, "Heals a little each turn{NEWLINE}in a sandstorm."),
    336: ([("c", 113, "sg_subwoofer_113")], None, 244, "Doubles the power of{NEWLINE}sound-based moves."),
    339: ([DRAW_IN, ("c", 159, "sg_wind_159"), ("c", 88, "sg_wind_88")], None, 114,
          "Draws in Flying moves{NEWLINE}to raise its Speed."),
    340: ([LEVITATE, ("c", 88, "sg_aurora_88")], None, 26, "Ice moves up its Speed{NEWLINE}instead. It levitates."),
    341: ([LEVITATE, ("c", 88, "sg_rocket_88")], None, 26, "Fire moves up its Speed{NEWLINE}instead. It levitates."),
    342: ([("c", 88, "sg_frost_absorb_88")], None, 11, "Restores HP if hit by an{NEWLINE}Ice-type move."),
}
FILLER_327 = "-"        # Origin's ability 327 has code and a description but no name line


def u32(buf, base, addr):
    return struct.unpack_from("<I", buf, addr - base)[0]


def donor_pairs(ov, ability):
    """{event: handler} of one of Origin's abilities: its add function is `movs r1,#n; str r1,[r0]; ldr r0,=pairs; bx lr`"""
    add = u32(ov, OV14_BASE, ABILITY_TABLE + 4 * ability) & ~1
    code = ov[add - OV14_BASE:add - OV14_BASE + 8]
    n, op1, ldr, bx = struct.unpack("<4H", code)
    assert n >> 8 == 0x21 and op1 == 0x6001 and ldr >> 8 == 0x48 and bx == 0x4770, "ability %d: unknown add function" % ability
    pairs_at = u32(ov, OV14_BASE, ((add + 4 + 4) & ~3) + 4 * (ldr & 0xFF))
    return {u32(ov, OV14_BASE, pairs_at + 8 * i): u32(ov, OV14_BASE, pairs_at + 8 * i + 4) for i in range(n & 0xFF)}


def build_code(ov, ids):
    """gen.c (pair tables, add functions, the two relocated tables) + our hand-written code -> one image at REGION"""
    table = [u32(ov, OV14_BASE, ABILITY_TABLE + 4 * i) for i in range(N_ABILITIES)]
    flags = ov[FLAG_TABLE - OV14_BASE:FLAG_TABLE - OV14_BASE + 2 * N_ABILITIES]
    last = max(ids)
    c = ["/* generated by build_custom_code.py */",
         "typedef struct { unsigned int event; unsigned int handler; } Pair;",
         "typedef const Pair *(*AddFn)(unsigned int *n);"]
    entries, flag_rows = [], []
    for aid in range(N_ABILITIES, last + 1):
        r = RECIPES.get(aid)
        if not r:
            entries.append("0")
            flag_rows.append("0, 0")
            continue
        donors, own, flag_from, _ = r
        pairs = []
        for src in donors:
            if src[0] == "c":
                c.append("extern void %s(void);" % src[2])
                pairs.append("{%d, (unsigned int)%s}" % (src[1], src[2]))
            elif src[0] == "at":
                pairs.append("{%d, 0x%08X}" % (src[1], src[2]))
            else:
                donor, events = src
                have = donor_pairs(ov, donor)
                for ev in events:
                    assert ev in have, "ability %d: donor %d has no event %d (has %s)" % (aid, donor, ev, sorted(have))
                    pairs.append("{%d, 0x%08X}" % (ev, have[ev]))
        if own:
            c.append("extern const Pair *%s(unsigned int *n);" % own)
            entries.append("(unsigned int)%s" % own)
        else:
            c.append("static const Pair p%d[] = {%s};" % (aid, ", ".join(pairs)))
            c.append("const Pair *sg_add_%d(unsigned int *n) { *n = %d; return p%d; }" % (aid, len(pairs), aid))
            entries.append("(unsigned int)sg_add_%d" % aid)
        flag_rows.append("0x%02X, 0x%02X" % (flags[2 * flag_from], flags[2 * flag_from + 1]))
    c.append("const unsigned int sg_ability_table[%d] = {%s,\n %s};" % (last + 1, ", ".join("0x%08X" % v for v in table),
                                                                      ", ".join(entries)))
    c.append("const unsigned char sg_ability_flags[%d] = {%s,\n %s};" % (2 * (last + 1), ", ".join("0x%02X" % b for b in flags),
                                                                       ", ".join(flag_rows)))
    tmp = Path(tempfile.mkdtemp(prefix="sg_"))
    (tmp / "gen.c").write_text("\n".join(c) + "\n")
    objs = []
    for src in [tmp / "gen.c"] + sorted(HERE.glob("*.c")) + sorted(HERE.glob("*.s")):
        obj = tmp / (src.stem + ".o")
        cmd = CC + [str(src), "-o", str(obj)] if src.suffix == ".c" else \
            ["arm-none-eabi-as", "-mcpu=arm946e-s", "-mthumb", str(src), "-o", str(obj)]
        subprocess.run(cmd, check=True)
        objs.append(str(obj))
    elf = tmp / "custom.elf"
    subprocess.run(["arm-none-eabi-ld", "--no-warn-rwx-segments", "-T", str(HERE / "custom.ld"), "-o", str(elf)] + objs, check=True)
    image = tmp / "custom.bin"
    subprocess.run(["arm-none-eabi-objcopy", "-O", "binary", str(elf), str(image)], check=True)
    syms = {}
    for line in subprocess.run(["arm-none-eabi-nm", str(elf)], check=True, capture_output=True, text=True).stdout.splitlines():
        addr, kind, sym = line.split()
        syms[sym] = int(addr, 16)
    data = image.read_bytes()
    assert REGION + len(data) <= REGION_END, "code too big: %d bytes" % len(data)
    return data, syms, elf


def patch(buf, base, at, before, after, what):
    off = at - base
    have = bytes(buf[off:off + len(before)])
    if have != before:
        sys.exit("refusing: %s at 0x%08X holds %s, expected %s (not the build this was written for)" % (what, at, have.hex(), before.hex()))
    buf[off:off + len(after)] = after
    print("  %-34s 0x%08X  %s -> %s" % (what, at, before.hex(), after.hex()))


def check(rom, syms, ids):
    """static check of the result: every new id -> add function in our region -> pairs; old ids unchanged"""
    a9 = rom.loadArm9()
    sec = next(s for s in a9.sections if s.ramAddress == REGION)
    ov = rom.files[rom.loadArm9Overlays()[OV14].fileID]
    tab = syms["sg_ability_table"]
    get = lambda addr: struct.unpack_from("<I", sec.data, addr - REGION)[0]
    for i in range(N_ABILITIES):
        assert get(tab + 4 * i) == u32(ov, OV14_BASE, ABILITY_TABLE + 4 * i), "old ability %d changed" % i
    for aid in ids:
        add = get(tab + 4 * aid)
        assert add & 1 and REGION <= add < REGION_END, "ability %d: add function 0x%X" % (aid, add)
    print("  static check: %d old entries unchanged, %d new ids point into the region" % (N_ABILITIES, len(ids)))


def main(src, out, test_trainer=False):
    ids_file = yaml.safe_load((REPO / "data" / "engine" / "custom_ids.yaml").read_text(encoding="utf-8"))
    names = {int(k): v for k, v in ids_file["abilities"].items()}
    ids = sorted(RECIPES)
    rom = ndspy.rom.NintendoDSRom.fromFile(src)
    ovs = rom.loadArm9Overlays()
    o14 = ovs[OV14]
    assert not o14.compressed and o14.ramAddress == OV14_BASE
    ov = bytearray(rom.files[o14.fileID])
    code, syms, elf = build_code(ov, ids)
    print("code + tables: %d bytes at 0x%08X (%s)" % (len(code), REGION, elf))

    # overlay 14: the two tables now live in our section
    patch(ov, OV14_BASE, ABILITY_LITERAL, struct.pack("<I", ABILITY_TABLE), struct.pack("<I", syms["sg_ability_table"]), "ability table literal")
    for lit in FLAG_LITERALS:
        patch(ov, OV14_BASE, lit, struct.pack("<I", FLAG_TABLE), struct.pack("<I", syms["sg_ability_flags"]), "ability flag literal")
    rom.files[o14.fileID] = bytes(ov)

    # arm9: our section, and the arena gives up the room
    arm9 = rom.loadArm9()
    m = arm9.sections[0].data
    old_end = struct.unpack_from("<I", m, ARENA_HI_WORD - 0x02000000)[0]
    assert old_end in (0x023D4000, 0x023D2000), "main arena end is 0x%08X" % old_end
    for s in arm9.sections[1:]:
        lo, hi = s.ramAddress, s.ramAddress + len(s.data) + s.bssSize
        assert hi <= REGION or lo >= REGION_END, "autoload section 0x%08X overlaps our region" % lo
    patch(m, 0x02000000, ARENA_HI_WORD, struct.pack("<I", old_end), struct.pack("<I", REGION), "main arena end")
    arm9.sections.append(ndspy.code.MainCodeFile.Section(code, REGION, 0))
    rom.arm9 = arm9.save(compress=False)

    # text: names and descriptions
    cm = msgtool.Charmap.load([str(EN / "work/tools/charmap_en.tsv")])
    narc_id = rom.filenames.idOf(msgtool.MSG_NARC_PATH)
    narc = msgtool.Narc.parse(rom.files[narc_id])
    enc = lambda t: (lambda u: u if u and u[-1] == 0xFFFF else u + [0xFFFF])(msgtool.encode_text(t.replace("'", "’"), cm))
    for bank, start, have in ((NAME_BANK, N_ABILITIES - 1, None), (DESC_BANK, N_ABILITIES, None)):
        seed, strings, trailer = msgtool.decrypt_bank(narc.files[bank])
        assert len(strings) == start, "bank %d has %d lines, expected %d" % (bank, len(strings), start)
        if bank == NAME_BANK:
            strings.append(enc(FILLER_327))
        for aid in range(N_ABILITIES, max(ids) + 1):
            meta = names.get(aid, {})
            if bank == NAME_BANK:
                text = meta.get("short") or meta.get("name") or "-"
                assert len(text) <= 12, "ability %d name %r is longer than 12 characters" % (aid, text)
            else:
                text = RECIPES[aid][3] if aid in RECIPES else "-"
            strings.append(enc(text))
        narc.files[bank] = msgtool.encrypt_bank(seed, strings, trailer)
    rom.files[narc_id] = narc.build()
    for aid in ids:
        meta = names[aid]
        print("  ability %d %-18s in game: %-12s %s" % (aid, meta["name"], meta.get("short") or meta["name"], RECIPES[aid][3].replace("{NEWLINE}", " / ")))

    if test_trainer:
        move = next((int(a.split("=")[1]) for a in sys.argv if a.startswith("--test-move=")), 33)
        make_test_trainer(rom, int(test_trainer) if str(test_trainer).isdigit() else 328, move)
    check(rom, syms, ids)
    Path(out).write_bytes(rom.save())
    Path(str(out) + ".symbols.json").write_text(json.dumps({k: v for k, v in syms.items() if k.startswith(("sg_", "cc_"))}, indent=1))
    print("wrote", out)


TEST_TRAINER = 497          # the lab rival; its record has moves (28-byte party entries)


def make_test_trainer(rom, ability=328, move=33):
    """Test build only: trainer 497 (the lab rival, 28-byte party records with moves) = Lv 3 Squirtle with `ability` and
    only Tackle. (A Pokemon that already exists keeps the ability it was made with: changing Pikachu's species data did
    not change the test save's Pikachu, so the ability goes on the trainer's Pokemon, made fresh for every battle.)"""
    heads = ndspy.narc.NARC(rom.getFileByName("a/0/5/5"))
    party = ndspy.narc.NARC(rom.getFileByName("a/0/5/6"))
    h = bytearray(heads.files[TEST_TRAINER])
    assert h[0] & 1, "trainer %d has no moves in its party records" % TEST_TRAINER
    h[3] = 1
    heads.files[TEST_TRAINER] = bytes(h)
    mon = bytearray(party.files[TEST_TRAINER][:28])
    struct.pack_into("<HHHH", mon, 4, ability, 3, 7, 0)
    struct.pack_into("<4H", mon, 12, move, 0, 0, 0)
    party.files[TEST_TRAINER] = bytes(mon)
    rom.setFileByName("a/0/5/5", heads.save())
    rom.setFileByName("a/0/5/6", party.save())
    print("  test: trainer %d = Lv 3 Squirtle with ability %d and move %d" % (TEST_TRAINER, ability, move))


if __name__ == "__main__":
    test = next(((a.split("=") + ["328"])[1] for a in sys.argv if a.startswith("--test-trainer")), None)
    main(sys.argv[1], sys.argv[2], test)
