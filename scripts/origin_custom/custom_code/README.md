# Our abilities (and later moves) in Origin HeartGold

The plan is `docs/CUSTOM_CODE_PLAN.md`. Ids are in `data/engine/custom_ids.yaml` (abilities from 328, moves from 921;
never renumbered). Arvind, 1 Dec 2026: only the abilities and moves that have a description AND are on a Pokemon
(32 abilities, 18 moves).

    python3 scripts/origin_custom/custom_code/build_custom_code.py IN.nds OUT.nds [--test-trainer[=ID]]
    ~/sigma-toolchain/venv312/bin/python scripts/origin_custom/custom_code/test_abilities.py ROM OUT_DIR ID

`IN.nds` = `~/sigma-origin/rc8/origin_hg_en_rc8_ai_30fps.nds` (rc8 + advanced trainer AI + 30 fps). The build adds a 24 KiB
ARM9 autoload section at `0x023CC000` (arena end lowered; works with or without the nuzlocke section above it), moves
overlay 14's ability handler table and ability flag table into it with our ids appended, and adds names (bank 711) and
descriptions (bank 712). Every patched place is checked first.

## State

| Id | Ability | How | Checked in the game (1 Dec 2026, py-desmume, trainer 497's Squirtle carrying it) |
|---|---|---|---|
| 328 | Sea Ghost Emperor | Water Absorb + Beast Boost handlers | Water Gun: banner + "It doesn't seem to affect"; after its KO: banner + "Defense rose!" |
| 329 | Stealth Chopper | Levitate + Super Luck handlers | Mud-Slap: "It doesn't seem to affect" |
| 330 | Crystal Body | Clear Body + Purifying Salt's status block | Growl: "stats can't be lowered!"; Thunder Wave: no effect |
| 331 | Egg Armor | Multiscale + Purifying Salt's status block | Thunder Wave: no effect (half damage at full HP not measured) |
| 332 | Climate change | own Thumb code (`climate_change.s`, the October Weather Switch test) | Vulpix enters: banner + "It started to rain!" |

Learned: a Pokemon that already exists keeps the ability it was made with (changing Pikachu's species data did not
change the test save's Pikachu), so the tests put the ability on a trainer's Pokemon, made fresh each battle. Our own
Pokemon will get theirs from the species data (`a/0/0/2`, u16 abilities at 0x16/0x18, hidden 0x1A) when they are made.

Names over 12 characters have provisional short names in `custom_ids.yaml` (marked); the group picks the real ones.
Origin's own abilities 312-327 still read crit-table bytes as their flags, exactly as before (fixing that is a decision).
