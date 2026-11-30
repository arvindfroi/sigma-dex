# Dex audit: what Claude filled in, checked against all official Pokemon

Made by `scripts/dex_audit.py` (see its notes for the rules). Only Claude's own entries are judged.

## Numbers and facts (15)

| Pokemon | Field | What is odd | |
|---|---|---|---|
| Everdark | base exp | 182, official legendary Pokemon with BST 680 have about 322 (±53) | likely wrong |
| Iron Bulb | catch rate | 3, but single official Pokemon have 25-239 (95 %) | likely wrong |
| Panzerien | base exp | 189, official last Pokemon with BST 667 have about 311 (±66) | likely wrong |
| Zyzzfu | base exp | 184, official legendary Pokemon with BST 600 have about 276 (±53) | likely wrong |
| Charcadet | egg cycles | 35, which only 1 % of first official Pokemon have (most: 20, 15, 25) | check |
| Everdark | egg cycles | 20, which only 2 % of legendary official Pokemon have (most: 120, 50, 80) | check |
| Everdark | growth rate | medium_fast, which only 0 % of legendary official Pokemon have (most: slow) | check |
| Everdark | gender | 50, which only 2 % of legendary official Pokemon have | check |
| Iron Bulb | egg cycles | 120, which only 0 % of single official Pokemon have (most: 20, 25, 35) | check |
| Snownin | egg groups | amorphous is rare for Ice Pokemon (0.0 % of official ones) | check |
| Verrith | egg cycles | 25, which only 1 % of legendary official Pokemon have (most: 120, 50, 80) | check |
| Verrith | growth rate | medium_fast, which only 0 % of legendary official Pokemon have (most: slow) | check |
| Verrith | gender | 50, which only 2 % of legendary official Pokemon have | check |
| Zyzzfu | egg cycles | 20, which only 2 % of legendary official Pokemon have (most: 120, 50, 80) | check |
| Zyzzfu | gender | 50, which only 2 % of legendary official Pokemon have | check |

## Moves Claude added that do not fit (214)

| Pokemon | Move | Why |
|---|---|---|
| Abysspero | Charm | a Pokemon like this learns it 1.5 % of the time |
| Abysspero | Helping Hand | a Pokemon like this learns it 1.8 % of the time |
| Aminimonk | Yawn | a Pokemon like this learns it 1.7 % of the time |
| Ampeel | Coil | a Pokemon like this learns it 0.5 % of the time |
| Anjane | Hex | a Pokemon like this learns it 1.1 % of the time |
| Anjane | Confuse Ray | a Pokemon like this learns it 1.3 % of the time |
| Anjane | Recover | a Pokemon like this learns it 1.3 % of the time |
| Anjane | Curse | a Pokemon like this learns it 2.1 % of the time |
| Anjane | Trick Room | a Pokemon like this learns it 2.2 % of the time |
| Apeshii | Rock Throw | a Pokemon like this learns it 0.1 % of the time |
| Apeshii | Karate Chop | a Pokemon like this learns it 0.3 % of the time; a signature move (2 official Pokemon learn it) |
| Apeshii | Bullet Punch | a Pokemon like this learns it 0.5 % of the time |
| Apeshii | Recover | a Pokemon like this learns it 0.5 % of the time |
| Apeshii | Focus Blast | a Pokemon like this learns it 0.7 % of the time |
| Apeshii | Mach Punch | a Pokemon like this learns it 1.0 % of the time |
| Apeshii | Close Combat | a Pokemon like this learns it 1.2 % of the time |
| Apeshii | Hammer Arm | a Pokemon like this learns it 1.4 % of the time |
| Apeshii | Smelling Salts | a Pokemon like this learns it 1.7 % of the time |
| Apeshii | Drain Punch | a Pokemon like this learns it 1.8 % of the time |
| Apeshii | Revenge | a Pokemon like this learns it 1.8 % of the time |
| Apeshii | Bulk Up | a Pokemon like this learns it 2.3 % of the time |
| Apeshii | Dynamic Punch | a Pokemon like this learns it 2.6 % of the time |
| Aquat | Tail Slap | a Pokemon like this learns it 0.8 % of the time |
| Autuman | Leaf Tornado | a Pokemon like this learns it 2.5 % of the time |
| Balleisk | Dragon Rage | a Pokemon like this learns it 0.7 % of the time; a signature move (2 official Pokemon learn it) |
| Balleisk | Twineedle | a Pokemon like this learns it 3.0 % of the time |
| Beatld | Defense Curl | a Pokemon like this learns it 1.0 % of the time |
| Beatld | Encore | a Pokemon like this learns it 1.1 % of the time |
| Big musi | Rage | a Pokemon like this learns it 0.7 % of the time |
| Big musi | Pain Split | a Pokemon like this learns it 1.4 % of the time |
| Big musi | Flare Blitz | a Pokemon like this learns it 2.3 % of the time |
| Big musi | Karate Chop | a Pokemon like this learns it 2.3 % of the time; a signature move (2 official Pokemon learn it) |
| Big musi | Parting Shot | a Pokemon like this learns it 2.3 % of the time |
| Big musi | Rolling Kick | a Pokemon like this learns it 2.8 % of the time; a signature move (2 official Pokemon learn it) |
| Bulbtle | Stockpile | a Pokemon like this learns it 1.0 % of the time |
| Charcadet | Sacred Sword | a Pokemon like this learns it 0.2 % of the time |
| Charcadet | Aqua Jet | a Pokemon like this learns it 0.9 % of the time |
| Charcadet | Thrash | a Pokemon like this learns it 1.3 % of the time |
| Ciggiti | Smokescreen | a Pokemon like this learns it 1.6 % of the time |
| Cloudgnome | Hyper Beam | a Pokemon like this learns it 1.5 % of the time |
| Cloudgnome | Giga Impact | a Pokemon like this learns it 2.1 % of the time |
| Coatail | Pin Missile | a Pokemon like this learns it 2.9 % of the time |
| Conqrilla | Covet | a Pokemon like this learns it 2.9 % of the time |
| Cowfin | Rollout | a Pokemon like this learns it 1.8 % of the time |
| Crappy Meal | Head Smash | a Pokemon like this learns it 0.5 % of the time |
| Crappy Meal | Spiky Shield | a Pokemon like this learns it 2.1 % of the time |
| Crepawmon | Night Slash | a Pokemon like this learns it 2.4 % of the time |
| Croakble | Bubble | a Pokemon like this learns it 0.8 % of the time; a signature move (1 official Pokemon learn it) |
| Croakble | Throat Chop | a Pokemon like this learns it 1.3 % of the time |
| Cryoblade | Crush Claw | a Pokemon like this learns it 1.9 % of the time |
| Cryoblade | Ice Hammer | a signature move (2 official Pokemon learn it) |
| Crystax | Agility | a Pokemon like this learns it 2.0 % of the time |
| Dahrugula | Wood Hammer | a Pokemon like this learns it 0.3 % of the time |
| Dahrugula | Belch | a Pokemon like this learns it 1.9 % of the time |
| Dahrugula | Stockpile | a Pokemon like this learns it 2.3 % of the time |
| Dahrugula | Swallow | a Pokemon like this learns it 2.9 % of the time |
| Diedo | Confusion | a Pokemon like this learns it 1.3 % of the time |
| Diedo | Feint Attack | a Pokemon like this learns it 2.9 % of the time |
| Diedo | Razor Wind | a Pokemon like this learns it 3.0 % of the time |
| Dreadfang | Withdraw | a Pokemon like this learns it 0.4 % of the time |
| Dreadipede | Withdraw | a Pokemon like this learns it 0.5 % of the time |
| Endermon | Dragon Rush | a Pokemon like this learns it 2.0 % of the time |
| Entrigon | Quick Guard | a Pokemon like this learns it 1.0 % of the time |
| Erobi | Safeguard | a Pokemon like this learns it 2.9 % of the time |
| Fleuroom | Astonish | a Pokemon like this learns it 1.8 % of the time |
| Florantula | Charm | a Pokemon like this learns it 2.0 % of the time |
| Flurina | Power Gem | a Pokemon like this learns it 0.9 % of the time |
| Flurina | Quick Attack | a Pokemon like this learns it 1.7 % of the time |
| Flurina | Round | a Pokemon like this learns it 2.3 % of the time |
| Flurina | Cotton Guard | a Pokemon like this learns it 2.6 % of the time |
| G-Circuit | Tearful Look | a Pokemon like this learns it 1.1 % of the time |
| Galfrogtom | Razor Shell | a Pokemon like this learns it 2.5 % of the time |
| Galfrogtom | Bubble | a signature move (1 official Pokemon learn it) |
| Ghortoise | Tri Attack | a Pokemon like this learns it 0.4 % of the time |
| Ghortoise | Water Gun | a Pokemon like this learns it 0.4 % of the time |
| Ghortoise | Guard Split | a Pokemon like this learns it 0.7 % of the time |
| Ghortoise | Fury Swipes | a Pokemon like this learns it 2.1 % of the time |
| Ghortoise | Hyper Voice | a Pokemon like this learns it 2.2 % of the time |
| Ghurtle | Aromatic Mist | a Pokemon like this learns it 0.2 % of the time |
| Ghurtle | Water Gun | a Pokemon like this learns it 0.8 % of the time |
| Ghurtle | Tri Attack | a Pokemon like this learns it 1.2 % of the time |
| Ghurtle | Fury Swipes | a Pokemon like this learns it 1.2 % of the time |
| Ghurtle | Guard Split | a Pokemon like this learns it 1.3 % of the time |
| Ghurtle | Strength Sap | a Pokemon like this learns it 1.6 % of the time |
| Globzar | Growth | a Pokemon like this learns it 1.5 % of the time |
| Goatjo | Horn Attack | a Pokemon like this learns it 2.2 % of the time |
| Gorambe | Cross Chop | a Pokemon like this learns it 0.7 % of the time |
| Hairyen | Crabhammer | a Pokemon like this learns it 0.2 % of the time |
| Hairyen | Horn Leech | a Pokemon like this learns it 0.6 % of the time |
| Hairyen | Aqua Cutter | a Pokemon like this learns it 2.2 % of the time |
| Hairyen | Stockpile | a Pokemon like this learns it 2.4 % of the time |
| Hairyen | Yawn | a Pokemon like this learns it 2.5 % of the time |
| Hairyen | Grass Whistle | a Pokemon like this learns it 2.8 % of the time |
| Horaxander | Yawn | a Pokemon like this learns it 1.1 % of the time |
| Horaxander | Recover | a Pokemon like this learns it 2.5 % of the time |
| Iron Bulb | Wrap | a Pokemon like this learns it 0.6 % of the time |
| Iron Bulb | Heat Wave | a Pokemon like this learns it 1.6 % of the time |
| Janenon | Hex | a Pokemon like this learns it 0.5 % of the time |
| Janenon | Curse | a Pokemon like this learns it 2.8 % of the time |
| Jawbreaker | Jaw Lock | a Pokemon like this learns it 2.3 % of the time |
| Jawie | Dragon Rage | a Pokemon like this learns it 0.4 % of the time; a signature move (2 official Pokemon learn it) |
| Julius | Recover | a Pokemon like this learns it 0.8 % of the time |
| Julius | Rock Throw | a Pokemon like this learns it 1.0 % of the time |
| Julius | Outrage | a Pokemon like this learns it 1.3 % of the time |
| Julius | Overheat | a Pokemon like this learns it 3.0 % of the time |
| Lapper | Karate Chop | a signature move (2 official Pokemon learn it) |
| Leadleak | Magical Leaf | a Pokemon like this learns it 1.4 % of the time |
| Leadling | Haze | a Pokemon like this learns it 2.5 % of the time |
| Leafaxer | Sharpen | a signature move (0 official Pokemon learn it) |
| Leo | Mud Sport | a Pokemon like this learns it 2.6 % of the time |
| Leo | Ice Ball | a signature move (3 official Pokemon learn it) |
| Leorime | Tearful Look | a Pokemon like this learns it 0.5 % of the time |
| Leorime | Smokescreen | a Pokemon like this learns it 1.2 % of the time |
| Limulk | Bullet Punch | a Pokemon like this learns it 2.4 % of the time |
| Limulk | Karate Chop | a signature move (2 official Pokemon learn it) |
| Maagamad | Double Hit | a Pokemon like this learns it 0.7 % of the time |
| Maagamad | Hone Claws | a Pokemon like this learns it 1.7 % of the time |
| Maagamad | Ancient Power | a Pokemon like this learns it 2.5 % of the time |
| Maagamad | Night Slash | a Pokemon like this learns it 2.8 % of the time |
| Maagamad | Crunch | a Pokemon like this learns it 3.0 % of the time |
| Malenio | Mist | a Pokemon like this learns it 0.5 % of the time |
| McSkiirtle | Zing Zap | a signature move (2 official Pokemon learn it) |
| Minimonk | Poison Gas | a Pokemon like this learns it 0.4 % of the time |
| Mortbulk | Rage | a Pokemon like this learns it 2.4 % of the time |
| Mortbulk | Rolling Kick | a signature move (2 official Pokemon learn it) |
| Obsidog | Reversal | a Pokemon like this learns it 1.8 % of the time |
| Obsidog | Horn Attack | a Pokemon like this learns it 2.0 % of the time |
| Oraclaw | Withdraw | a Pokemon like this learns it 0.9 % of the time |
| Oraclaw | Foresight | a Pokemon like this learns it 1.8 % of the time |
| Oraclet | Slash | a Pokemon like this learns it 0.6 % of the time |
| Oraclet | Foresight | a Pokemon like this learns it 1.3 % of the time |
| Oraclet | Withdraw | a Pokemon like this learns it 1.6 % of the time |
| Oraclet | Curse | a Pokemon like this learns it 2.8 % of the time |
| Panzerien | Brine | a Pokemon like this learns it 2.8 % of the time |
| Phantomb | Feint Attack | a Pokemon like this learns it 2.2 % of the time |
| Pipwi | Double Kick | a Pokemon like this learns it 1.0 % of the time |
| Pipwi | Scratch | a Pokemon like this learns it 1.2 % of the time |
| Pipwi | Quick Attack | a Pokemon like this learns it 2.9 % of the time |
| Pipwi | Slash | a Pokemon like this learns it 2.9 % of the time |
| Pipwi | Fake Out | a Pokemon like this learns it 3.0 % of the time |
| Racedent | Copycat | a Pokemon like this learns it 1.0 % of the time |
| Racedent | Yawn | a Pokemon like this learns it 2.8 % of the time |
| Rainbro | Aqua Jet | a Pokemon like this learns it 0.4 % of the time |
| Rainbro | Aurora Beam | a Pokemon like this learns it 1.4 % of the time |
| Rainbro | First Impression | a Pokemon like this learns it 1.4 % of the time |
| Rainbro | Charge | a Pokemon like this learns it 1.9 % of the time |
| Rainbro | Fire Spin | a Pokemon like this learns it 2.1 % of the time |
| Rainbro | Psyshock | a Pokemon like this learns it 2.5 % of the time |
| Razox | Horn Attack | a Pokemon like this learns it 0.2 % of the time |
| Razox | Stomp | a Pokemon like this learns it 1.1 % of the time |
| Riftbloom | Hyper Beam | a Pokemon like this learns it 0.2 % of the time |
| Riftbloom | Giga Impact | a Pokemon like this learns it 0.4 % of the time |
| Riftbloom | Focus Blast | a Pokemon like this learns it 0.5 % of the time |
| Rosie | Defense Curl | a Pokemon like this learns it 1.8 % of the time |
| Rosievoir | Crunch | a Pokemon like this learns it 1.4 % of the time |
| Rosievoir | Defense Curl | a Pokemon like this learns it 2.7 % of the time |
| S.Rotom | Air Slash | a Pokemon like this learns it 1.1 % of the time |
| S.Rotom | Tearful Look | a Pokemon like this learns it 1.1 % of the time |
| S.Rotom | Sing | a Pokemon like this learns it 1.5 % of the time |
| S.Rotom | Copycat | a Pokemon like this learns it 1.8 % of the time |
| S.Rotom | Surf | a Pokemon like this learns it 2.3 % of the time |
| S.Rotom | Encore | a Pokemon like this learns it 2.6 % of the time |
| Sandrema | Sleep Powder | a Pokemon like this learns it 0.5 % of the time |
| Seraphinnen | Confusion | a Pokemon like this learns it 2.2 % of the time |
| Seraphinnen | Esper Wing | a signature move (0 official Pokemon learn it) |
| Shadeem | Shadow Sneak | a Pokemon like this learns it 1.0 % of the time |
| Shadeem | Flail | a Pokemon like this learns it 2.0 % of the time |
| Shadeem | Pay Day | a Pokemon like this learns it 2.8 % of the time |
| Sigmanian Eiscue | Present | a Pokemon like this learns it 0.6 % of the time |
| Sigmanian Eiscue | Pay Day | a Pokemon like this learns it 0.7 % of the time |
| Sigmanian Komala | Belch | a Pokemon like this learns it 0.4 % of the time |
| Sigmanian Sudowoodo | Barb Barrage | a Pokemon like this learns it 0.1 % of the time; a signature move (2 official Pokemon learn it) |
| Sigmanian Sudowoodo | Wood Hammer | a Pokemon like this learns it 0.4 % of the time |
| Sigmanian Sudowoodo | Mimic | a Pokemon like this learns it 2.3 % of the time |
| Sigmanian Unown | Simple Beam | a Pokemon like this learns it 1.1 % of the time |
| Skiirtle | Withdraw | a Pokemon like this learns it 0.2 % of the time |
| Skiirtle | Skull Bash | a Pokemon like this learns it 1.4 % of the time |
| Skiirtle | Rapid Spin | a Pokemon like this learns it 2.3 % of the time |
| Skiirtle | Iron Defense | a Pokemon like this learns it 2.9 % of the time |
| Slothbaby | Morning Sun | a Pokemon like this learns it 0.9 % of the time |
| Slothbaby | Rollout | a Pokemon like this learns it 1.9 % of the time |
| Slothbaby | Snore | a Pokemon like this learns it 2.9 % of the time |
| Stonma | Knock Off | a Pokemon like this learns it 2.7 % of the time |
| Strawboo | Bubble | a signature move (1 official Pokemon learn it) |
| Strawboo | Spike Cannon | a signature move (0 official Pokemon learn it) |
| Subwooca | Gastro Acid | a Pokemon like this learns it 1.3 % of the time |
| Subwooca | Disable | a Pokemon like this learns it 2.8 % of the time |
| Sukunomon | Growth | a Pokemon like this learns it 1.9 % of the time |
| Tinky | Rock Slide | a Pokemon like this learns it 0.9 % of the time |
| Tinky | Thunder Wave | a Pokemon like this learns it 2.0 % of the time |
| Tomaternader | Defense Curl | a Pokemon like this learns it 1.5 % of the time |
| Torchbat | Wing Attack | a Pokemon like this learns it 0.6 % of the time |
| Torchbat | Gust | a Pokemon like this learns it 0.7 % of the time |
| Torchbat | Fly | a Pokemon like this learns it 1.5 % of the time |
| Tortoplasm | Acid Armor | a Pokemon like this learns it 2.0 % of the time |
| Tropistrich | Jump Kick | a signature move (0 official Pokemon learn it) |
| Vires | Sticky Web | a Pokemon like this learns it 0.4 % of the time |
| Vires | Power Gem | a Pokemon like this learns it 0.5 % of the time |
| Vires | Cotton Guard | a Pokemon like this learns it 1.4 % of the time |
| Vires | Yawn | a Pokemon like this learns it 2.4 % of the time |
| Viridub Utvikling | Wild Charge | a Pokemon like this learns it 1.7 % of the time |
| Viridub Utvikling | Helping Hand | a Pokemon like this learns it 2.7 % of the time |
| Whyrmshade | Me First | a Pokemon like this learns it 2.5 % of the time |
| Wispole | Quick Attack | a Pokemon like this learns it 1.9 % of the time |
| Wispole | Bubble | a Pokemon like this learns it 2.4 % of the time; a signature move (1 official Pokemon learn it) |
| Wispole | Refresh | a Pokemon like this learns it 2.7 % of the time |
| Withstar | Mirror Coat | a Pokemon like this learns it 1.3 % of the time |
| Wreckingbo | Bubble | a signature move (1 official Pokemon learn it) |
| Wreckingbo | Spike Cannon | a signature move (0 official Pokemon learn it) |
| Wump | Scary Face | a Pokemon like this learns it 1.8 % of the time |
| Wump | Disable | a Pokemon like this learns it 1.8 % of the time |
| Zapana | Mud Sport | a Pokemon like this learns it 2.6 % of the time |
| Zapitera | Fly | a Pokemon like this learns it 1.1 % of the time |
| riftlees | Power Gem | a Pokemon like this learns it 2.4 % of the time |

## No strong attack of its own type (0)

