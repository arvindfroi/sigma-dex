"""Emulator test of build_custom_code.py's abilities (py-desmume through the English patch's harness,
~/origin-en/work/tools/emu_harness.py). Runs on Arvind's own files; nothing here is committed data.

  ~/sigma-toolchain/venv312/bin/python scripts/origin_custom/custom_code/test_abilities.py ROM OUT_DIR ABILITY_ID

ROM = a build with --test-trainer. The save is ~/sigma-origin/saves/pallet_start_rc8_ai_all.dsv with the lead
(Pikachu, Lv 5) at 2 HP with Water Gun + Tackle and a full-HP copy in slot 2. Battle against trainer 497 (a Squirtle
with the ability under test and Tackle): turn 1 Water Gun into it, its Tackle knocks the lead out, then the copy Tackles
it down. Every change of the top screen's text box is saved as a picture in OUT_DIR, to read what the ability did.
"""
import struct
import sys
from pathlib import Path

EN = Path.home() / "origin-en"
sys.path[:0] = [str(EN / "work/tools"), str(EN / "work/advanced-ai/testbench/lib")]
import emu_harness as E  # noqa: E402
from savetool import Save, image, PARTY  # noqa: E402

SRC = Path.home() / "sigma-origin/saves/pallet_start_rc8_ai_all.dsv"
TACKLE, WATER_GUN = 33, 55
# the lead's moves per ability under test (slot 0 is used first; the copy then uses each other slot once, the last one until the end)
MOVES = {328: [WATER_GUN, TACKLE],          # Sea Ghost Emperor: Water absorbed; the KO of the lead raises its best stat
         329: [189, TACKLE],                # Stealth Chopper: Mud-Slap (Ground) does nothing
         330: [45, 86, TACKLE],             # Crystal Body: Growl lowers nothing, Thunder Wave paralyses nobody
         331: [86, TACKLE],                 # Egg Armor: Thunder Wave paralyses nobody
         332: [TACKLE]}


def prep(out, moves):
    """lead = Pikachu at 2 HP with `moves`, slot 2 = a full-HP copy (so the battle goes on after the KO)"""
    s = Save(data=image(SRC.read_bytes()))
    m = s.mon(0)
    struct.pack_into("<4H", m.blocks["B"], 0, *(moves + [0] * 4)[:4])
    m.blocks["B"][8:12] = bytes(([20] * len(moves) + [0] * 4)[:4])
    s.set_mon(1, m)
    m.set_hp(2)
    s.set_mon(0, m)
    s.put("<I", 0x94, 2)
    path = out / "start.sav"
    path.write_bytes(s.to_bytes())
    return path


def text_shots(h, shots, until, max_frames=4000):
    """step until `until(h)`, keeping a picture whenever the top screen's text box changes"""
    last = None
    for _ in range(0, max_frames, 10):
        if until(h):
            return True
        h.step(10)
        box = h.emu.screenshot().crop((8, 146, 248, 186)).tobytes()
        if box != last:
            last = box
            shots.append(h.screenshot("t%05d" % h.frame))
    return False


def main(rom, out, ability):
    out.mkdir(parents=True, exist_ok=True)
    moves = MOVES[ability]
    sav = prep(out, moves)
    h = E.Harness(str(rom), str(sav), out=str(out), verbose=False)
    shots = []
    try:
        h.boot_to_menu()
        h.continue_game()
        h.press("B", after=40)
        h.press("B", after=40)
        h.trainer_battle(497)
        print("battle start:", text_shots(h, shots, lambda h: h.on_screen("battle_menu")))
        try:
            r = h.battle_turn(0, shots=shots)          # Water Gun into the ability; the foe's Tackle knocks the lead out
        except RuntimeError as e:
            r = str(e)
        print("turn 1 (slot 0):", r)
        h.screenshot("forced_switch")
        if r != "menu":                                # the party screen: pick slot 2, then SHIFT
            h.touch(*E.PARTY_SLOTS[1], frames=10, after=60)
            h.screenshot("forced_switch_2")
            h.touch(128, 88, frames=10, after=60)
            text_shots(h, shots, lambda h: h.on_screen("battle_menu"), 3000)
        for turn in range(2, 14):
            slot = min(turn - 1, len(moves) - 1)
            try:
                r = h.battle_turn(slot, shots=shots)
            except RuntimeError as e:
                r = str(e)
            print("turn %d (slot %d): %s" % (turn, slot, r))
            if r != "menu":
                break
        text_shots(h, shots, lambda h: h.in_field(), 3000)
    finally:
        h.screenshot("end")
        h.close()
    print(len(shots), "pictures in", out)


if __name__ == "__main__":
    main(Path(sys.argv[1]).expanduser(), Path(sys.argv[2]).expanduser(), int(sys.argv[3]) if len(sys.argv) > 3 else 328)
