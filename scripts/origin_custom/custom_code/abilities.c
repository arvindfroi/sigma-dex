/* Our abilities' own event handlers for Origin HeartGold rc8 (overlay 14's Black/White style battle engine).
 * A handler gets (r0 = engine context, r1 = the battle id of the Pokemon that has the ability, r2 = work area).
 * Each one is a copy of an Origin handler with a constant changed (docs/CUSTOM_CODE_PLAN.md section 1.2); the
 * donor is named above each. Game functions are called through their addresses in overlay 14 / arm9 (Thumb, so +1).
 * build_custom_code.py lists which events each ability uses (RECIPES) and makes the tables. */
typedef unsigned int u32;

#define GAME(addr, ret, args) ((ret (*) args)(addr))
#define GetEventVar     GAME(0x0220FCC1, u32, (u32 var))                  /* 0xA attacker, 0xB defender, 0x29 move, 0x2C move type */
#define RewriteEventVar GAME(0x0220FD31, void, (u32 var, u32 value))      /* 0x27 = 1: the move does nothing more */
#define MulEventVar     GAME(0x0220FDD5, void, (u32 var, u32 q12))        /* x q12/4096 */
#define MoveHasFlag     GAME(0x0201A5D5, int, (u32 move, u32 flag))       /* 0x25 = sound */
#define IsHitByType     GAME(0x0223AD4D, int, (u32 poke, u32 type))       /* the move aimed at it has this type */
#define AbsorbHeal      GAME(0x0223AD95, void, (u32 poke, u32 divisor))   /* heals max HP / divisor, "restored HP" */
#define BoostStat       GAME(0x0223AF89, void, (u32 poke, u32 stat, u32 stages))   /* stat 3 Sp. Atk, 5 Speed */
#define DrawIn          GAME(0x0223AF41, void, (u32 poke, u32 type, u32 a, u32 b))  /* Storm Drain's redirection */
#define WeatherHeal     GAME(0x0223AFE9, void, (u32 poke, u32 weather))   /* Ice Body / Rain Dish body: 3 sand, 4 snow */

enum { T_FLYING = 2, T_POISON = 3, T_GHOST = 7, T_FIRE = 0xA, T_WATER = 0xB, T_ICE = 0xF, T_DARK = 0x11 };
enum { STAT_SPEED = 5 };

/* Water Absorb {88} with another type: no damage, heals 1/4 */
static void absorb(u32 poke, u32 type) { if (IsHitByType(poke, type)) AbsorbHeal(poke, 4); }
/* Motor Drive {88} with another type: no damage, Speed +1 */
static void speed_absorb(u32 poke, u32 type) {
    if (IsHitByType(poke, type)) {
        BoostStat(poke, STAT_SPEED, 1);
        RewriteEventVar(0x27, 1);
    }
}

void sg_frost_absorb_88(void *c, u32 poke) { (void)c; absorb(poke, T_ICE); }           /* 342 Frost Absorb */
void sg_radiation_88(void *c, u32 poke) { (void)c; absorb(poke, T_POISON); }           /* 333 Radiation Eater */
void sg_radiation_159(void *c, u32 poke) { (void)c; DrawIn(poke, T_POISON, 1, 1); }    /*   draws Poison moves in */
void sg_wind_88(void *c, u32 poke) { (void)c; speed_absorb(poke, T_FLYING); }          /* 339 Wind Master */
void sg_wind_159(void *c, u32 poke) { (void)c; DrawIn(poke, T_FLYING, 1, 1); }         /*   draws Flying moves in */
void sg_aurora_88(void *c, u32 poke) { (void)c; speed_absorb(poke, T_ICE); }           /* 340 Aurora Dancer */
void sg_rocket_88(void *c, u32 poke) { (void)c; speed_absorb(poke, T_FIRE); }          /* 341 Rocket Science */
void sg_ore_body_20(void *c, u32 poke) { (void)c; WeatherHeal(poke, 3); }              /* 335 Ore Body: Ice Body in sand */

/* 334 Fossil Armor: Thick Fat {117} for Ghost and Dark: the attacker's attacking stat x0.5 when it hits this Pokemon */
void sg_fossil_117(void *c, u32 poke) {
    (void)c;
    if (GetEventVar(0xB) == poke) {
        u32 t = GetEventVar(0x2C) & 0xFF;
        if (t == T_GHOST || t == T_DARK)
            MulEventVar(0x47, 0x800);
    }
}

/* 336 Subwoofer: Punk Rock {113} at x2 instead of x1.3 (sound moves of this Pokemon) */
void sg_subwoofer_113(void *c, u32 poke) {
    (void)c;
    if (GetEventVar(0xA) == poke && MoveHasFlag(GetEventVar(0x29) & 0xFFFF, 0x25))
        MulEventVar(0x1C, 0x2000);
}
