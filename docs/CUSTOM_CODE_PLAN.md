# Plan: our custom abilities and moves in Origin HeartGold (rc8 + AI)

**Progress (1 Dec 2026):** M0 done for abilities (relocated ability + flag tables, new ids from 328, names and
descriptions) and M1/M2 done: Sea Ghost Emperor, Stealth Chopper, Crystal Body, Egg Armor and Climate change work in a
battle in the emulator; later the same day M3 too (Radiation Eater, Fossil Armor, Ore Body, Subwoofer, Wind Master,
Aurora Dancer, Rocket Science, Frost Absorb: 13 of 32 in all). Code and results: `scripts/origin_custom/custom_code/`
(README there). Ids: `data/engine/custom_ids.yaml`.
Scope (Arvind, 1 Dec): only abilities and moves with a description that are on a Pokemon: 32 abilities, 18 moves.
Next: M3 (the small constant clones), then the moves (M4).

Written 2026-11-30. Research only: nothing in the ROM, the repo or the database was changed. Scratch scripts that only
READ the rc8 ROM are in `scripts/origin_custom/plan_tools/`
(`tab.py` = parse the ability table and the move list of overlay 14, `d14.py <addr>...` = disassemble a handler,
`names.py` = dump text banks 711/712/738/739). They read `~/sigma-origin/rc8/x_rc8/` (extracted rc8, the build the
nuzlocke work is based on). Confidence tags: **[seen]** = read in a file or disassembly today, **[doc]** = taken from
an existing note, **[guess]** = my inference, has to be tested.

## 0. The picture in six lines

1. Overlay 14 (`0x022007E0`) is a Black/White style event engine. An ability is a function that returns a list of
   `{event id, handler}` pairs. **[seen]** 328 table entries at `0x0224FF2C`, read in one place (`0x0223AA5C`).
2. **Most of our abilities are NOT new code.** A table entry may point at an existing "add handlers" function, or at a
   new function that returns a *mix* of existing handler pointers. Origin itself does this: White Smoke (73) = Clear
   Body's function, Pure Power (74) = Huge Power's, Vital Spirit (72) = Insomnia's, Prism Armor (232) = Filter's,
   Ninja Bond (323) = Good as Gold's handler. **[seen]** So the pipeline proof can be code-free.
3. Of the 35 described abilities: 5 need no new handler at all (pure mixes), about 10 need a tiny constant-changed
   copy, about 14 need small to medium real code, 4 are hard or unlocated, and 4 of the 35 are used by nobody (they
   overlap with the others, see the table). 8 more abilities are used by species but not described anywhere.
4. For moves, 5 are pure data (no code), about 7 reuse an existing move handler, about 6 need glue code.
5. Our code lives in a **new ARM9 autoload section** in main RAM (the nuzlocke/AI method), written in C with
   `arm-none-eabi-gcc`, not squeezed into overlay 14.
6. New ids need FIVE tables extended (not three): ability handler table, **ability flag table (new finding)**, move
   handler list, move data NARC, move animation NARC, plus text banks. Details in section 2.

---

## 1. The table: ability / move -> route

Routes: **(a)** clone of one official handler with a changed constant, **(b)** mix of existing handlers/effects (no new
handler code, only a new add-function/table), **(c)** needs new code. "Events" are Origin's decimal event ids (hex in
brackets) with the handler address that the donor uses. Users come from `data/species/*.yaml` in the wt-fill worktree.
Batch letters point to the order in section 3. Provisional ids are assigned 328 upward in batch order; the real list
must be a stable data file (see section 3, step M0).

### 1.1 Event ids and helpers I actually read (use these as the glossary)

| Event | Meaning (how I know) |
|---|---|
| 10 (0x0A) | Pokemon enters the field. **[seen]** Drizzle, Intimidate, Download all use it. 31 (0x1F) = "after its ability changed", same handler. |
| 13 (0x0D) | weather changed. **[guess]** from Forecast/Flower Gift/Protosynthesis using it |
| 20 (0x14) | end-of-turn weather residual (Ice Body, Rain Dish, Sand Force). **[guess]** |
| 21/22 (0x15/0x16) | turn check / end-of-turn action (Shed Skin, Healer; Speed Boost, Harvest, Slow Start counter). **[guess]** |
| 35 (0x23) | speed modifier (Swift Swim, Slow Start). **[guess]** |
| 56 (0x38) | priority modifier: Gale Wings handler `0x02235CF1` does `var 0x30 += 1` when the move type (var 0x2C) is Flying. **[seen]** |
| 59 (0x3B) | move type change (Liquid Voice, Normalize, Pixilate). **[guess]** |
| 88 (0x58) | "does the move have no effect on me" check for absorb abilities (Volt Absorb, Water Absorb, Motor Drive, Sap Sipper). **[guess]** |
| 92/93 (0x5C/0x5D) | type effectiveness rewrite (Freeze-Dry, Corrosion). **[doc]** damage_calc_mechanics.md |
| 109 (0x6D) | final damage chain (Multiscale, Filter, Solid Rock). **[doc]** |
| 111 (0x6F) | critical-hit stage (Super Luck, Battle Armor). **[guess]** |
| 112/113 (0x70/0x71) | base power rewrite / power ratio chain (Weather Ball, Iron Fist, Punk Rock). **[doc]** |
| 117 (0x75) | attack ratio chain (Huge Power, Thick Fat, Guts, Slow Start). **[doc]** |
| 120 (0x78) | weather damage modifier (Hydro Steam). **[doc]** |
| 127/128/137 | status immunity checks (Immunity, Insomnia, Purifying Salt, Comatose). **[guess]** |
| 159/160 (0x9F/0xA0) | target redirection (Lightning Rod, Storm Drain). **[guess]** |
| 169/170 (0xA9/0xAA) | stat-drop checks (Clear Body, Hyper Cutter, Inner Focus vs Intimidate). **[guess]** |
| 187 (0xBB) | after a hit (Cute Charm, Rough Skin, Poison Touch, Cursed Body). **[doc]** cute-charm-infatuation_fix.md |
| 196 (0xC4) | after a move / after a KO (Beast Boost, Moxie, Knock Off, Jaw Lock). **[guess]** |
| 207 (0xCF) | indirect damage is cancelled (Magic Guard). **[guess]** |

Helper functions, all **[seen]** by disassembling a handler that uses them (names are mine):

| Address | Signature | What it does |
|---|---|---|
| `0x0220FCC0` | `GetEventVar(id)` | var 6 = Pokemon the event is about (switch-in), 0xA = attacker, 0xB = defender, 0x2C = move type, 0x29 = move id, 0x2E = move category (1 phys, 2 spec), 0x37/0x51 = flags |
| `0x0220FD30` / `0x0220FDD4` | `RewriteEventVar(id,val)` / `MulEventVar(id,mult4096)` | e.g. Thick Fat: `MulEventVar(0x47, 0x800)` = x0.5 |
| `0x0223AD4C` | `(poke, type)` -> bool | "I am the target of a move of this type" (var 0xB == poke, 0xA != poke, 0x2C == type) |
| `0x0223AD94` | `(poke, divisor)` | heal max HP / divisor with the ability banner; if already full, prints "no effect"; cancels the hit (vars 9 and 0x27) |
| `0x0223AF88` | `(poke, stat, stages)` | raise a stat with banner (stat ids 1 Atk 2 Def 3 SpA 4 SpD 5 Spe). Motor Drive = (poke,5,1), Lightning Rod = (poke,3,1) |
| `0x0223AF40` | `(poke, type, a, b)` | redirect moves of that type to `poke` (Storm Drain = `(poke, 0xB, 1, 1)`) |
| `0x0223AFE9` | `(poke, weather)` | end-of-turn heal 1/16 if the weather matches. Ice Body = weather 4, Rain Dish = 1 |
| `0x02248424` / `0x0223B060` | `(poke, msgid, ...)` | queue a battle text line (Slow Start 0x29E start, 0x2A2 "ready") |
| `0x0201A5D4` | `MoveFlag(move, attr)` | Iron Fist uses attr 0x24 (punch), Punk Rock 0x25 (sound) |
| `0x0223AAA0 / 0x0223AA5C` | ability registration | **[doc]** |

Handler signature: `void handler(void *ctx, int pokeId, u32 *workArea)` **[seen]**: r1 = the ability holder, r2 = a
16-byte work area owned by that ability instance (Slow Start keeps `[2]=on`, `[4]=turn counter`, `[8]=done`,
`[0xC]=active` there). The add-function is `u32 *add(u32 *count)`: writes the pair count, returns the table.

### 1.2 Abilities (35 in `custom_abilities.yaml`, plus 8 used by species but never described)

| Ability (users) | Route | How (donors with addresses) | New code | Batch |
|---|---|---|---|---|
| **Sea Ghost Emperor** (Gravriel) | **(b)** | Water Absorb {88: `0x02231859`} + Beast Boost {196: `0x02237519`} | none | A |
| **Scarlet Bloom** (Malenio) | **(b)** | Speed Boost {22: `0x022314B5`} + Magic Guard {207: `0x022336ED`}. Magic Guard also blocks poison/weather damage, the text only says hazards: ask Ivar | none | A |
| **Stealth Chopper** (Ambrr) | **(b)** | Levitate {78 `0x02231F29`, 76 `0x02231F51`, 21/25 `0x02231F81`} + Super Luck {111: `0x02233AA1`} | none | A |
| **Crystal Body** (Crystax) | **(b)** | Clear Body {170 `0x022320F1`, 169 `0x022320FD`} + Purifying Salt's status block {127 `0x02238AFD`, 128 `0x0223AC51`, 137 `0x02238B35`} (blocks statuses and Yawn; confusion is left to the engine, test it) | none | A |
| **Egg Armor** (Turtling, Oraclet) | **(b)** | Multiscale {109: `0x02234C49`} + the same Purifying Salt status block | none | A |
| **Radiation Eater** (Blylem, Leadleak, Leadling) | **(b)+(a)** | Immunity (17) whole table {127,128,31,10,3} for poison immunity + Storm Drain's {160 `0x02233FD9`, 66 `0x0223214D`} + two new handlers: 88 = Volt Absorb with type 3 (Poison) heal divisor 4, 159 = Storm Drain with type 3 | 2 x ~16 bytes | B |
| **Fossil Armor** (Fossitoise) | **(a)** | Thick Fat {117: `0x02232739`}: it tests var 0x2C == 0xA or 0xF and does `MulEventVar(0x47,0x800)`. Copy with types 7 (Ghost) and 17 (Dark) | ~48 B | B |
| **Ore Body** (Hippore) | **(a)** | Ice Body {20: `0x0223402D`} is a 6-byte tail call `AFE9(poke, 4)`. New handler = `AFE9(poke, 3)` (3 = sandstorm, **[doc]**) | ~8 B | B |
| **Subwoofer** (Subwooca, Cicadj) | **(a)** | Punk Rock {113: `0x02237C15`} tests sound flag 0x25 and multiplies by `0x14CD`. Copy with `0x2000` (x2); skip Punk Rock's 109 | ~40 B | B |
| **Sloth Combat** (Slothku) | **(a)** | Guts {117: `0x02232DDD`}: "has a status" test `0x02216C64`, x1.5 (`0x1800`), sets the ignore-burn flag. Copy with "is asleep" and `0x2000`. The sleep-status getter still has to be found (**[guess]** next to `0x02216C64`) | ~48 B | B |
| **Heckler** (Big musi, Limulk, Mortbulk, Cabat) | **(a)** | Intimidate {10,31: `0x02231D11`} builds a `0x60`-byte action with the stat id at `+8` and the stage at `+0xC` (Speed Boost writes `+8=5`, `+0xC=+1`). Copy the 120-byte handler with `+8 = 3` (Sp. Atk). The immunities (Inner Focus, Oblivious, Own Tempo, Scrappy, Clear Body) are other abilities' events 169/170/208 and should apply unchanged | ~120 B copy | B |
| **Wind Master** (Felk) | **(a)** | Storm Drain table with 159 = `AF40(poke, 2, 1, 1)` (Flying) and 88 = Motor Drive's handler `0x02232FDD` with type 2 | 2 x ~16 B | B |
| **Aurora Dancer** (Moosus) | **(a)+(b)** | Motor Drive handler {88: `0x02232FDD`: `AD4C(poke,0xD)`, `AF88(poke,5,1)`, `RewriteEventVar(0x27,1)`} with type 0xF (Ice) + Levitate's events | 1 x ~24 B | B |
| **Rocket Science** (Rockedeer) | **(a)+(b)** | Same Motor Drive copy with type 0xA (Fire) + Levitate's events. "Excluding Stealth Rock" is how Levitate already behaves | shares Aurora Dancer's code | B |
| **Cold-hearted** (Cryoblade) | **(c)** small | events 10/31 (switch-in, Download style) + 13 (weather change, Protosynthesis `0x02239301` style): if weather == 4 -> `AF88(poke,1,1)`; use the work area flag so it fires once per snow start | ~80 B | C |
| **Leaf Mane** (Viridub, Viridub Utvikling) | **(c)** small | same as Cold-hearted, weather 2 or 9 (harsh sun) | shares the body | C |
| **Arctic Swimmer** (Leo, Leorime, Leothrax) | **(c)** small | event 113 handler modelled on Sand Force `0x02233569` / Dry Skin `0x02233321`: type Ice and weather 1/8 (rain) -> x1.5; type Water and weather 4 (snow) -> x1.5 | ~60 B | C |
| **Spinner** (Ledrake, Gingalaxy) | **(c)** small | event 113 like Iron Fist `0x022333ED`, but the test is "move id is in a list" (names resolved to Origin ids by the builder; note Origin has Rapid Spin 229, Ice Spinner 861, Mortal Spin 866, Gyro Ball 360, Drill Run 529, Rollout 205, Drill Peck 65, Twister 239, Whirlpool 250, Fire Spin 83, Sand Tomb 328, Leaf Tornado 536, Petal Dance 80, Spin Out 859). The yaml's own list is sloppy: ask Emil which moves count | ~60 B + id list | C |
| **Better Late** (McSkiirtle) | **(c)** small | Slow Start's counter handlers {22,25: `0x02233EE9`, 10/31: `0x02233EBD`} with limit 3 and no stat penalty, + Gale Wings' event 56 body (`0x02235CF1`) without its checks, adding +2 to var 0x30 once `[work+8]` is set | ~100 B | C |
| **Channeling** (Withstar) | **(c)** medium | Slow Start (112) clone: 117 handler `0x02233E91` tests var 0x2E == 1 (physical), change to 2 (special); speed {35: `0x02233E6D`} unchanged; "grounded for 5 turns, then Levitate" = Iron Ball/Gravity style "is grounded" event while counter < 5, Levitate's 78/76 after. The grounding event is not located | ~150 B | C |
| **Drunken Rage** (Dahrugula, Sigmanian Komala, Eivind) | **(c)** medium | switch-in 10/31: `AF88(poke,1,2)` then confuse the holder. The confuse-self call exists inside Thrash/Outrage's end handler {22: `0x0223B8D5`}: lift it | ~70 B | C |
| **Punchable Face** (Rainbro) | **(c)** medium | switch-in 10/31: loop over all other active Pokemon and apply Taunt for 2 turns. Donor: Taunt's move handler {73: `0x0223F165`} (find its "add condition" call); skip targets with Oblivious/Own Tempo/Aroma Veil | ~100 B | C |
| **Lullaby** (Sandrema) | **(c)** medium | end-of-turn event 21 (Healer's `0x02234AA5` is the template that touches other Pokemon): loop all active Pokemon, if asleep heal 1/8 (the heal body of `0x0223AD94` with divisor 8, without the cancel part) | ~120 B | C |
| **Pickle Armor** (Tomaternader, Crappy Meal) | **(c)** small-medium | set the "drain/heal amount" to 0 when the holder is the target of a draining move or Leech Seed. Find the event Big Root and Liquid Ooze use (item list `0x0224BA30`) | ~40 B | C |
| **Toxic Voice** (Toxiren) | **(a)+(c)** | Liquid Voice {59: `0x022368C9`} copy with Poison; extra STAB for every user = STAB event like Adaptability {122: `0x0223348D`} but only for sound moves; badly-poison chance = Poison Touch {187: `0x02234E89`} copy keyed on the sound flag. The yaml gives no chance (sim uses 20 %): ask Emil | ~150 B | C |
| **Scarlet Rot** (Malenio) | **(c)** medium | Poison Touch {187: `0x02234E89`} shape (attacker's after-hit handler) but apply the partial-trap condition the way Infestation does (move 611: {126 `0x0223B525`, 132 `0x0223B54D`}, same as Fire Spin/Bind/Wrap) | ~100 B | C |
| **Enticing Lure** (Wreckingbo, Strawboo, Wreckdrake, Florantula) | **(c)** medium | event 187 (holder hit by contact) sets a flag in the work area; the holder's next damaging move gets a forced crit (crit-stage event 111, like Laser Focus which queues action `0x29` with a turn count, handler `0x02244491`). Laser Focus times out, this must not: do not reuse its condition blindly | ~120 B | C |
| **Heavenly Pact** (Thooji) | **(c)** medium | events 117 (Atk) and 35 (Speed) like Huge Power `0x022323F5`, multiplier from the live stat ratio: `1 + max(0,(A-SpA)/(A+SpA))` capped x2 (same for Speed vs Sp. Def). Needs the current-stat getter (Download reads Def/SpD, find it there). The yaml's "recalculate on stat changes" is automatic because it is read per use | ~150 B | C |
| **Second Amendment** (Meowthscot) | **(c)** big | Zen Mode {23,28,30} / Power Construct (211) clone. All form-change abilities hardcode the species: Schooling compares against `0x2EA` (746) **[seen]**. Needs a battle form for Meowthscot and the species/form ids of our dex | ~200 B + form data | D |
| **Fog Of War** (Verrith) | **(c)** big | switch-in: raise evasion of every active Pokemon one stage, undo it at end of turn (once per switch-in). Effect text is clear, no donor. Helper `AF88` has stat ids only up to 5 here; evasion = 7 (move data stat ids) **[guess]** | ~150 B | D |
| **Catch Master** (Ultragon, Greation, Balleisk) | **(c)** unlocated | not a battle event: change in the capture-rate calculation. I did not find the function. Look for the ball multiplier code (Ultra Ball x2, Master Ball always) in overlay 14 | unknown | D |
| **Weather Switch** (Maagamad) - NOT in yaml | **done as PoC** | `scripts/origin_custom/weather_switch.s` (76 B) works. Re-link it for the new region and a new id | 0 new | A (pipeline reference) |
| Nerd out (Quimsy), Smoked Up (Chuchar, Parahaunt, Ciggiti), Broken Swivel (Panzerien), Roll / Lick / Herald of the Apocalypse (Clut), Diver (Hairyen) - NOT in yaml | **unknown** | used by species, no written effect anywhere I looked (listed by `scripts/sim_export.py` as "undescribed"). Cannot be planned until Arvind/the designers write them | ? | E |
| **Leftover Vortex** (nobody) | **a move in the wrong file** | its text is a move ("Does 70 dmg, 80 accuracy, will hit its partner"). Treat as a move: data-only, target = all adjacent (Earthquake's target byte). Ask Emil | none | last |
| **Ol' No Reliable** (nobody) | **(c)** big | Schooling clone with our species id + a battle form; also must be unswappable (flag table, see 2.1) | ~200 B | last |
| **Parry Stance** (nobody) | **(c)** big | Disguise (209: 172, 108, 189, 211, 212, 48) as model; "stays broken even after switching out" needs per-battle storage outside the work area (a RAM byte per party slot, cleared at battle start by a hook like `nz_hook_setup`) **[guess]** | ~150 B | last |
| **XL and Deep fried** (nobody) | **(c)** medium | -20 flat damage (a subtraction after the final chain, no donor does it) + 20 damage to a contact attacker (Rough Skin `0x02231E09` with a fixed number). "similar to Toxic Debris" does not match the text | ~100 B | last |

The four abilities nobody uses yet (all in the "last" batch): **Leftover Vortex, Ol' No Reliable, Parry Stance, XL and
Deep fried** (checked: 0 species in `data/species/*.yaml`).

Totals for the 35 described: 5 pure mixes (Sea Ghost Emperor, Scarlet Bloom, Stealth Chopper, Crystal Body, Egg Armor),
10 constant clones (Radiation Eater, Fossil Armor, Ore Body, Subwoofer, Sloth Combat, Heckler, Wind Master, Aurora
Dancer, Rocket Science, Toxic Voice's type part), about 14 with small to medium new code, Second Amendment, Fog Of War,
Ol' No Reliable and Parry Stance as the big ones, Catch Master unlocated, XL and Deep fried medium, and the Leftover
Vortex mix-up.

### 1.3 Moves (18)

All 18 are used by at least one species except GUN!? and Gravirel's Curse, which I could not confirm by a quick grep
(names with punctuation). "Data" = only the 40-byte record in `extra/new_move_data.narc` (type @0, category @2, power
@3, accuracy @4, PP @5, priority @6, hits @7, condition @8-9 + chance @10, crit stage @14, drain/recoil @18, heal @19,
target @20, stat changes @21-29, flags @32-39) **[doc]** move_data_audit.md. Tip for every row: **start from a copy of
the donor's whole 40-byte record** (the AI reads the effect id at 16-17, `advai.c`), then change type/power/etc.

| Move | Route | How | New code | Batch |
|---|---|---|---|---|
| **Hidden Spur** | data | Dark phys 70, crit stage 6 (= always crit, `damage_calc_mechanics.md`, like Wicked Blow 817 which has no handler), toxic 30 %, contact flag | none | D1 |
| **Wither Shot** | data | Ghost special 100, target = all foes (5), poison 100 % | none | D1 |
| **Rock Hammer** | data | Rock phys 100/90, self Speed -1 chance 100 (like Hammer Arm 359: no handler), contact + punch flag | none | D1 |
| **Axe Swing** | data | Steel phys 95, crit stage 1, foe Defense -1 chance 30, contact | none | D1 |
| **Soul Slash** | data | copy Bitter Blade (891, no handler) and change type/power: drain 50 % | none | D1 |
| **Poison Hug** | (a) shared handler | Jaw Lock (746) {196: `0x022451D9`} pointer shared + data: power 20, toxic 100 %. Jaw Lock traps both until one faints = exactly the text. Check the handler does not test `move == 746` | 0 | D2 |
| **Icicle Thrust** | (a) shared handler | Snipe Shot (745) {161: `0x02245111`, 157: `0x02245129`} shared + crit stage 1 | 0 | D2 |
| **Ice Egg** | (a) shared handler | Pollen Puff (676) {69,181,182,92} shared; data Ice phys 90; ball/bomb flag. Test that Pollen Puff's handler does not hardcode id 676 and that "heal 50 % of an ally" still works with a physical record | 0 | D2 |
| **Gravirel's Curse** | (a) | Freeze-Dry (573) {92,93: `0x022438C1`}: tests defender type var 0xD == 0xB and writes var 0x25 = 8. Copy with 0x11 (Dark) | ~24 B | D2 |
| **Heat Laser Gaze** | (a) | same copy with 8 (Steel) + burn 10 % in data | shares code | D2 |
| **Inverted Bite of Heaven** | (b) | Photon Geyser (722) ability-ignoring pair {47 `0x02244F51`, 48 `0x02244F71`} + Feint/Shadow Force protect-bypass {81 `0x022406CD`, 82 `0x022406E5`, 83 `0x022406F1`}. New move add-function listing both. Which "defensive effects" the text means beyond that is for Arvind to confirm | 0 | D2 |
| **Boiling Downpour** | (a) | Hydro Steam (876) {120: `0x02246ECD`} is the inverse: Water not weakened in sun. Copy for Fire in rain (weather 1/8). Disassemble `0x02246ECD` first | ~30 B | F |
| **Cosmic Shield** | (a)/(c) small | King's Shield (588) table {47,70,72,73,80,21,25}: copy with its event 80 (`0x02243CC9`, the contact reaction) changed to "special move -> Sp. Atk -1"; priority +4 in data | ~50 B | F |
| **GUN!?** | (c) small | data Steel special 250/90, PP 1, crit stage 6. Fail check (HP > 50 % or already used) on event 70 like Last Resort {70: `0x0224145D`}. "once per battle": PP 1 does it unless PP restore items are used, otherwise a RAM flag | ~40 B | F |
| **Flirty Punch** | data first | try condition id 7 (= infatuation, `cute-charm-infatuation_fix.md`) 50 % in the move record and check whether the engine gender-checks it (Attract's own check sits in Attract's handler `0x0223DB81`). If it fails or is broken like Cute Charm was: handler on event 187 modelled on Cute Charm's `0x02232A71` without the gender checks | 0-60 B | F |
| **Siro Stream** | (c) small | data Flying special 40/90, all foes, burn 10 %; after-move handler calling Tailwind's setup (Tailwind 366 {74: `0x02240911`}) | ~40 B | F |
| **Toxic Love** | (c) small | Attract (213) {90: `0x0223DB81`} + badly poison; add the toxic status call with Poison Touch's `0x02225520`-style status constructor, same Oblivious/gender/genderless rules as Attract | ~60 B | F |
| **Hiv og Hoi** | (b)+(c) | Knock Off {113: `0x0223F8C1` (x1.5 if the target holds an item)} + Thief/Covet {176 `0x0223CEB9`, 196 `0x0223CEC5`} for the steal + Trick {73: `0x0223F2D9`} for the swap: one glue handler on 196: user has an item -> swap, else steal | ~100 B | F |

The text for Boiling Downpour says "Rain boosts its power instead of weakening it": the sim doubles it (x3 to cancel x0.5
and add x1.5); the cloned Hydro Steam does the Gen 9 "no weakening" form. Pick one with Emil (**decision**).

---

## 2. What adding NEW ids needs (known vs still to find)

### 2.1 Abilities

| What | Where | Status |
|---|---|---|
| **Handler table**: 328 x 4 bytes, index = ability id, no bounds check | ov14 `0x0224FF2C` (file offset `0x4F74C`). Single reader `0x0223AA5C` (`ldr r0,=table; ldr r1,[r0,r4<<2]`), through the literal at `0x0223AA9C` (= ov14 file offset `0x3A2BC`). I scanned arm9 and all 120 overlays for the value `0x0224FF2C`: exactly one hit. | **Known.** Plan: build a new table (328 copies + new ids, ~1.5 KB) in the new autoload region and patch that one literal. Entries with 0 (ids 0, 30, 48, 50, 60, 64, 82, 99, 118, 121) keep 0. |
| **Ability FLAG table (NEW, not in the old notes)**: 2 bytes per id | ov14 `0x0224D778`, 7 readers via literals at `0x02225F58/F68/F88/FF8/2226008/18/28`. Byte 0 bit 6 = "Mold Breaker can bypass it" (85 abilities, every Levitate/Absorb/Clear Body type); bits 0-5 and 7 = the swap/copy/suppress restrictions of Skill Swap, Role Play, Trace, Gastro Acid, Neutralizing Gas (the abilities with bit 0-3 set are exactly Wonder Guard, Trace, Forecast, Multitype, Zen Mode, Schooling, Disguise, Comatose, Commander, Protosynthesis...). | **Known to exist, bit meanings partly guessed.** It has only **312 entries (ids 0-311)**: the next bytes belong to the crit table at `0x0224D9E8`. So for Origin's own abilities 312-327 (Mega Claws ... Desert Hawk) the game already reads *crit-table bytes* as flags (e.g. Mega Claws reads `0x08`, Wildfire `0x01`), a latent bug of Origin that we should fix at the same time. For our ids the Mold-Breaker-ignorable bit is what the designers ask for ("Mold Breaker bypasses it" in Crystal Body, Egg Armor, Fossil Armor...) and the unswappable bits matter for Ol' No Reliable/Second Amendment (same as Schooling). Plan: copy the table to the new region (ids 0..~375), fill 312-327 sensibly, patch the 7 literals. **Still to do:** confirm each bit's meaning by reading the 7 readers' callers (guess above), and look for a second flags table (the AI may have its own). |
| **Name bank** `a/0/2/7` bank 711 | rc8: 327 lines (ids 0-326, 12 characters max, `names.py`). | **Known.** Append. Index 327 (an id with code and a description but no name) needs a filler line first, so our first id 328 lands on line 328. Names over 12 characters: 14 of our 35 (Arctic Swimmer 14, Aurora Dancer 13, Enticing Lure 13, Heavenly Pact 13, Leftover Vortex 15, Ol' No Reliable 15, Punchable Face 14, Radiation Eater 15, Rocket Science 14, Scarlet bloom 13, Sea Ghost Emperor 17, Second Amendment 16, Stealth Chopper 15, XL and Deep fried 17). Origin shortens too ("PoisnPuppetr", "OrichlcmPlse"); The banner measured every current name <= 84 px (`ability_banner_fix.md`), so 12 characters is a safe rule, longer might fit by pixel width (untested). **Short names have to be chosen.** |
| **Description bank** 712 | rc8: 328 lines (ids 0-327), two lines with `\n`. | **Known.** Append after line 327. |
| **Species data field** | `a/0/0/2` (1441 x 52 bytes): u16 abilities at 0x16 and 0x18, hidden at 0x1A **[doc]** docs/README.md. | **Known** to work above 255 (Origin's own 311-327 are used by species, and the PoC set 278 in a trainer record). **Not tested >= 328.** |
| **Trainer party record** (28 bytes, ability u16 at +4) | used by the PoC to put Weather Switch on a trainer mon | Known, works. Useful for tests. |
| **Battle texts for abilities that print their own line** (Better Late, Channeling, Drunken Rage...) | `battle/string/battle_string.narc` (4 members; member 1 = 209,020 bytes = the messages; Slow Start's lines are 0x29E/0x2A2). The nuzlocke work instead added lines to the battle Bag bank (`a/0/2/7` bank 5) with `msgtool`. | **Partly known.** Only needed for new lines: appending to bank 5 (as nuzlocke did) is proven; appending to the big battle bank is **to find**. Reusing Slow Start's two lines costs nothing for Better Late/Channeling. |
| **Anything else indexed by ability id** | Mold Breaker's skip predicate is `0x02248E94` -> flag table. Summary screen/Pokedex use bank 711/712 (not checked). Ability Capsule/Patch items, the party-wide "Neutralizing Gas" suppression list, Trace/Entrainment checks are probably the flag-table bits. | **Unknown, found by test**: a new id on the summary screen, with Gastro Acid, Skill Swap, Trace, Mold Breaker. |
| **Advanced trainer AI** | `~/origin-en/work/advanced-ai/src` names a few abilities by id (`ids.h`), reads moves through the data record's effect id; I found no table sized to 328 or 921. | **Known enough**: a new id is "unknown ability" to the AI (default). Optional later: teach it Fossil Armor etc. |

### 2.2 Moves

| What | Where | Status |
|---|---|---|
| **Move handler list**: 411 `{id u32, add function}` pairs, **linear search** | ov14 `0x02251C90`; the search `0x0224775C` loads three literals at `0x02247784` (base), `0x02247788` (count `0x19B`), `0x0224778C` (base+4) **[seen]**. Only 411 of 921 moves have a handler; the others are data only. | **Known.** Plan: new list = 411 + ours in the resident region (~3.3 KB + 8 B each), patch the 3 literals. (`0x02251B78` in the notes' formula is a different table of 35 protect-style handler pairs, with one literal at ov14 `0x3D080`: leave it alone.) The id field is `u32`, the order does not matter for a linear search. |
| **Move data** | `extra/new_move_data.narc` (NARC 276), 921 x 40 bytes in rc8 **[seen]**, read by `GetMoveAttr` `0x0201A274` / getter `0x0201A2E0` (83 attributes, 4-slot cache) **[doc]** | **Known.** Append members 921+ (rebuild the NARC: `write_narc` in `build_weather_switch_test.py`). Not known whether any code assumes exactly 921 members. |
| **Name / description banks** | 739 (names, 921 lines) and 738 (descriptions, 921 lines) in `a/0/2/7` **[seen]** | **Known.** Append. Names 12 characters max: 6 of our 18 are longer (Boiling Downpour 16, Cosmic Shield 13, Gravirel's Curse 16, Heat Laser Gaze 15, Icicle Thrust 13, **Inverted Bite of Heaven 23**). |
| **Move animation** | `a/0/1/0`, 993 members. Members 0-920 are the per-move animation scripts (#486 Electro Ball and #675 Throat Chop in `hit-sound_fix.md`/`throat-chop-freeze_fix.md` match Origin's names for those ids **[seen]**), 753 distinct among them (many moves share one). **Members 921-990 are empty (size 0)** **[seen]**, so new moves have slots already; 2 more at the end are 72 bytes. | **Mostly known.** A new move "borrows" an animation by copying the donor's bytes into member N. Never leave it empty: what the engine does with an empty animation is **unknown** (probably a freeze). The animation overlay is overlay 8 (`0x021E4DD0` interpreter, **[doc]**). |
| **Learnsets / TMs / egg moves / tutors** | `a/0/3/3` (u16 level, u16 move pairs), `tutor_moves.narc`, `egg_moves.narc` (u16 lists) **[doc]** | Known: no 9-bit move limit (move 920 already works). |
| **Battle Pokemon / save format move field** | u16 (moves above 511 already in use) | Known enough; **ids 921+ untested**. |
| **AI** | `advai.c` uses `waza(id, WP_EFFECT)` = the record's effect id and move flags; no per-move tables sized 921 found | Set the effect id like the donor. |
| **Species learnset/website** | export script must resolve names through Origin's banks + our own id list (the rule from `docs/GAME_TECH.md`) | Plan item (M0). |

### 2.3 Space for code and tables

- Free RAM: the rc8+AI build has the arena ending at `0x023D4000` and 77,512 bytes of unused tail (`advanced-ai/docs/memory-layout.md`,
  arena start `0x023C1138`); nuzlocke already took `0x023D2000-0x023D4000` (8 KiB, lowers the end word `0x020D1970` and adds
  an autoload section: `scripts/origin_custom/nuzlocke/build_nuzlocke_test.py`, in the `sigma-dex-movesets` checkout).
- Proposal: our section `[0x023CC000, 0x023D2000)` = 24 KiB, arena end -> `0x023CC000`. Estimate (guess): tables
  ability 1.5 KB + flags 0.8 KB + moves 3.5 KB + handlers ~8 KB = ~14 KB, so 24 KB has margin. The remaining tail would
  be ~52 KB (`0x023CC000 - 0x023C1138`), the installer's rule is "end minus start must stay above root heaps + 16,444".
- Code is C compiled with `arm-none-eabi-gcc -mthumb -mcpu=arm946e-s -Os`, calling Origin's functions through
  `GAME(addr, ret, args)` macros exactly like `nuzlocke.c`. Handlers are plain Thumb functions with the signature in 1.1.
  A generated `tables.c` (from the id list) holds the add-functions and pair tables, so adding an ability is: one entry
  in the data file + one C function if it needs one.
- The nuzlocke build and ours both patch the arena end word and both check its old value; merge them into one build
  (shared `common.py`, hooks checked in a fixed order) before shipping, or ours refuses.
- Why not overlay 14's own free space: none, and the memory after it is used by other overlays during battle
  (**[doc]** GAME_TECH). The PoC reused Zero to Hero's two code caves (116 + 96 bytes); that is only for a one-off.
- `~/sigma-hgengine` (hg-engine, commit `027977c`) is **not** a source of Origin's addresses: the notes already show
  no function lines up; its `rom.ld`/`offsets.ini` are for stock HGSS. Origin's addresses come from reading ov14, as above.

---

## 3. Suggested order

**M0 - scaffold and ids (no new ability yet).** Create the stable id list (`data/engine/custom_ids.yaml`: name ->
ability id from 328 / move id from 921, never renumbered). Build script `build_custom_code.py` (new folder next to
`scripts/origin_custom/nuzlocke/`) that: compiles C, adds the autoload section, copies the ability table, the flag
table and the move list to the region and patches the 1 + 7 + 3 literals, appends text lines, appends move records and
animation members, all with "refuse if the old bytes differ" checks. Success criteria: the ROM with **no** new ids
used boots, plays a wild and a trainer battle, nuzlocke tests (`test_nuzlocke.py`) still pass, and the byte-diff of the
three relocated tables is zero except the added rows. Also fix the flag-table entries for 312-327 here (decide what
Origin's own abilities should have; compare the Chinese ROM's behaviour first, it has the same bug).

**M1 - the pipeline proof: ONE ability, no code.** Sea Ghost Emperor (id 328) = Water Absorb + Beast Boost. It touches
every part: new table entry, new add-function, flag table row, name (shortened to 12), description, species field.
Gravriel is the story mon that has it. Check: (1) the static check finds id 328 -> add function in our region -> pair
list pointing at `0x02231859`/`0x02237519`; (2) boots; (3) Pikachu-sized donor with ability 328 in a trainer battle:
Water move heals 1/4, KO raises the highest stat; (4) the name appears in the battle banner **and** the summary screen
(the PoC only checked the banner; the summary screen is the open question).

**M2 - the other pure mixes (one afternoon each, no C):** Scarlet Bloom, Stealth Chopper, Crystal Body, Egg Armor.
Re-link **Weather Switch** (the PoC code, new id) here so the two tracks (new code + new id) are proven together.

**M3 - first C code, tiny constants:** Ore Body (8 bytes), Fossil Armor, Subwoofer, Radiation Eater, Wind Master, Aurora
Dancer, Rocket Science, Sloth Combat, Heckler (largest: a 120-byte copy). Each is one function; test each with the
table in section 4.

**M4 - the move pipeline, data-only first:** Hidden Spur (id 921), Wither Shot, Rock Hammer, Axe Swing, Soul Slash, then
the shared-handler moves: Poison Hug, Icicle Thrust, Ice Egg, Gravirel's Curse, Heat Laser Gaze, Inverted Bite of
Heaven. Proves: data NARC + text + list pair + animation borrowing (copy of a donor animation, e.g. Hidden Spur =
Night Slash's, Wither Shot = Shadow Ball's).

**M5 - small-to-medium new code:** Cold-hearted + Leaf Mane (one shared body), Arctic Swimmer, Spinner, Better Late,
Drunken Rage, Punchable Face, Lullaby, Pickle Armor, Toxic Voice, Scarlet Rot, Enticing Lure, Heavenly Pact, Channeling;
moves Boiling Downpour, Cosmic Shield, GUN!?, Flirty Punch, Siro Stream, Toxic Love, Hiv og Hoi.

**M6 - the species-hardcoded and unlocated ones:** Second Amendment (needs the form and species ids), Fog Of War, Catch
Master (find the capture routine first).

**M7 - nobody uses them (last, as asked):** Ol' No Reliable, Parry Stance, XL and Deep fried, and Leftover Vortex
(a move, ask first).

**M8 - the 8 undescribed abilities** can slot in as soon as someone writes what they do.

Rough effort (**[guess]**): M0 2-3 days (the careful part, the three table relocations and the build merge), M1 half a
day, M2-M4 about 3 days together, M5 about a week, M6 about 3 days, M7 2 days.

---

## 4. How to test

### 4.1 The harness that exists

- `~/origin-en/work/tools/emu_harness.py` (the English patch's py-desmume harness; also a melonDS backend). Used by the
  nuzlocke test: `E.Harness(rom, sav)`, `boot_to_menu`, `continue_game`, `warp`, `walk_until_battle`, `wait_screen('battle_menu')`,
  `h.read/u8/u16/u32/write`, `h.save_state`, `h.screenshot`, `h.on_exec(addr, fn)`, `h.trainer_battle(trainer)` (starts a
  battle with the game's own command), `h.generate_pokemon(species, level)`, `h.edit_party_mon(slot, species, moves, ability, ...)`.
  Example script to copy: `~/sigma-dex-movesets/scripts/origin_custom/nuzlocke/test_nuzlocke.py` (prep a test save, then
  scripted battles, assertions on RAM, screenshots).
- `~/origin-en/work/tools/emu_move_sweep.py`: overwrites the battle actor's move slots (moves at actor `+0x25A`, PP `+0x25C`,
  HP `+0x1E`, max HP `+0x1C`, actor stride `0x414`) and plays a turn, **on melonDS** to catch data aborts. Use it to
  "sweep" all our new move ids for freezes (the same way Throat Chop's freeze was found).
- The Weather Switch PoC test (py-desmume from a save state just before the lab battle, trainer 497, `build_weather_switch_test.py`
  sets the rival party). Pattern: **put the ability on a trainer party mon** (28-byte record, ability u16 at +4) and fight
  that trainer; no need to touch the species data for a first test.
- Needed for the "name in the summary screen" check: open the party menu -> summary (touch the screen, screenshots), or read the
  bank-711 string for the displayed id; add the test to a new `test_custom_code.py`.

### 4.2 Test layers for the new work (all read-only on the ROM, run on Arvind's own files)

1. **Static**: for every id in the list, the new ability table entry -> add function -> `{count, pairs}` -> every handler
   address inside the original ov14 or our region; the three move-list literals equal the new base/count; flag table
   row present; text banks have the right line counts; data NARC has 921 + N members of 40 bytes; `a/0/1/0` member
   N is not empty. (Pure Python with `tab.py`-style parsing, runs in a second.)
2. **Boot + regression**: the ROM boots, a wild battle, a trainer battle, the nuzlocke tests, and a full-move sweep of old
   moves is unchanged (compare outcome rows with the sweep of the unmodified rc8).
3. **Per ability, trainer battle** (donor species patched to carry the ability, or a trainer record), with the move set
   fixed and the opponent given a known move; assert by RAM and by banner text:

| Ability | Scenario | Expected |
|---|---|---|
| Sea Ghost Emperor | foe Water Gun at the holder (damaged to 3/4 first); holder KOs something | heals 1/4, no damage; highest stat +1 after the KO |
| Scarlet Bloom | holder at turn end; foe sets Stealth Rock | Speed +1 each turn; no rock damage; can still be burned |
| Stealth Chopper | foe Earthquake and Spikes | immune; holder's move crit rate up one stage (many rolls) |
| Crystal Body | foe Growl, Will-O-Wisp, Yawn; foe Intimidate | no stat drop, no status, no Yawn; self-inflicted Close Combat drop still happens |
| Egg Armor | foe attack at full HP vs after 1 HP lost; foe Toxic | half damage only at full HP; no status |
| Radiation Eater | foe Sludge Bomb, foe Toxic (and a second foe in a double battle) | heals 1/4, no poison; Poison moves are redirected to it in doubles |
| Fossil Armor | foe Shadow Ball, Crunch, Tackle | Ghost and Dark half damage, Tackle unchanged |
| Ore Body | sandstorm for 3 turns | +1/16 HP each turn; not with rain |
| Subwoofer | Hyper Voice damage vs plain Normal move | x2 power vs the same without the ability |
| Heckler | switch-in vs a foe with Clear Body, Inner Focus, Contrary | foe Sp. Atk -1, banner; blocked or reversed like Intimidate |
| Wind Master / Aurora Dancer / Rocket Science | foe Air Cutter, Ice Beam, Flamethrower | no damage, Speed +1; Aurora/Rocket: Earthquake misses, Spikes ignored |
| Better Late | turns 1-3 | after 3 turns on the field, the holder moves before a +1 priority move |
| Cold-hearted / Leaf Mane | enter in snow/sun; start snow/sun while out; end it and start again | Attack +1 once each time |
| Lullaby | two sleeping mons on the field | each heals 1/8 per turn |
| Moves | each new move in a duel vs a known target | damage and secondary effect match the table in 1.3; animation plays (screenshot), no freeze in the move sweep |

4. **Cross-checks that need an extra look**: Mold Breaker vs each ignorable ability, Gastro Acid/Skill Swap/Trace/Role
   Play on the new ids (flag table), battle with the new ids in a double battle, soft reset, save and reload.
5. **melonDS** run of the whole list for ARM9 aborts (DeSmuME hides some; the English patch's notes say melonDS is the
   strict one).

---

## 5. Open questions / decisions for Arvind (short)

1. Names: 14 abilities and 6 moves are longer than 12 characters (list in 2.1/2.2). Pick short names (my suggestions can
   come with the first batch).
2. The 8 abilities used by species with no written effect (Nerd out, Smoked Up, Broken Swivel, Roll, Lick, Herald of the
   Apocalypse, Diver; plus Weather Switch is done): who writes them?
3. Leftover Vortex is a move in the abilities file; keep it as a move?
4. Scarlet Bloom: "immune to every hazard" vs Magic Guard (blocks all indirect damage); Pickle Armor: also Leech Seed?; Toxic
   Voice: poison chance; Spinner: exact list; Boiling Downpour: "not weakened" or "x1.5 in rain".
5. Origin's own abilities 312-327 read garbage flag bits today. Fix them as part of M0? (My recommendation: yes.)

## 6. Things that could bite (guesses, to check early)

- Donor handlers that check their own move id (Pollen Puff, Jaw Lock, Snipe Shot): found by reading them at the start of M4.
- Any code that reads the ability flag table with ids >= 312 (7 readers listed in 2.1) must be repointed together, or the
  game reads half old, half new data.
- Overlay 14 is reloaded for every battle; our section is resident, so patches live in the overlay file, tables and code
  in the section. Absolute addresses are only valid for this exact rc8 build (same refusal checks as nuzlocke).
- `arm-none-eabi-gcc` Thumb functions called as ability handlers must preserve r4-r7 like the originals (normal AAPCS does).
- Empty animation member for a new move: do not leave one.
