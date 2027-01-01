# The help pages (site/guide/)

Made 2026-12-26, after the launch: people need help while they play. To read only.

- `site/guide/index.html`, `guide.js`, `guide.css`: one page with addresses: `#walkthrough`, `#ch5`, `#ch5/q-0070`, `#trainers`, `#who-casper`, `#t253`, `#places`, `#place-oslo`, `#items`, `#item-honey`, `#mon-leaflet`, `#move-...`, `#ability-...`, `#faq`, `#quiz` (every quiz, riddle and password in one place, read from the quests' tables in `chapters.json`; the answers wait behind a tap when the SPOILERS switch is on).
- `site/guide/search.js`, `search.css`: the search of the whole website. Every page loads it; the button sits in the header, "/" or Ctrl/Cmd + K opens it.
- `site/guide/name.js`, `name.css`: who you are, the button to the right in every header (`search.js` brings it along, the lab takes it itself). A name and no password, kept as `sigma-editor` on the device; the boards in the lab, the walkthrough's profile and the group's saves use it. A new name = the same player renamed, LOG OUT = the next one is somebody else. The window hears `sigma-name` when it changes.
- `site/guide/data/*.json`: read out of the finished Glory (trainers, places, items, moves, abilities, where every Pokemon lives), and the written pages (`chapters.json`, `faq.json`). They are made by a tool outside this repository that reads the game file; do not edit the numbers by hand. After a rebuild run `python3 scripts/guide/wild_pages.py "Pokemon Glory.nds" --write`: it reads the wild tables from the game's own map headers (the builder took two maps' tables from the base game). A wrong sentence in a chapter or an answer may be corrected in the JSON, but tell the one who keeps the tool, or the next build takes it back.
- `site/guide/theme.css`: the colours and frames, copied from `scripts/site_template.html`. Copy them again when the template's `:root` blocks change.
- The front page (HOME), the tabs and "Where to find it" on a Pokemon's page are in `scripts/site_template.html` (`renderHome`, `MAIN_TABS`, `whereBox`). So are the arrows and keys on a Pokemon's page (`stepBar`, `dexKeys`, `dexSwipe`): they follow the list behind it, with its filters and sorting.
- The SPOILERS switch (localStorage `sigma-nospoil`) works here too: NAMES ONLY hides pictures, NONE also the names of our Pokemon. Story twists wait behind a tap: `"spoil": true` covers a step or quest, `"more"` an extra piece of it, and flagged rows in the data (a 4th value 1 in mons, `"s": 1` in trainers, a 5th value in a place's `s`, a 6th in search) are covered too; the search only finds those when the whole name is typed. Titles never tell.
- Progress: see the companion below.

**The companion** (28 December 2026; Arvind: a map that shows almost exactly where to go and what to do, a checklist, everybody's team, progress on the profile, for a child, somebody who does not play, and a Nuzlocke player alike). `#ch3` opens it: objectives to the left, the map to the right, one line at a time at the bottom (DONE, N and B on the keyboard).
- `map.js`: the drawing. Every place of the game is a grid of letters in `data/world.json` (one letter = one step you can take: floor, grass, water, house, ledge ...). **Nothing of the game's own pictures is used**: the page draws it, in the colours `--m-...` of `companion.css`. `path()` finds the dotted line.
- `companion.js`: pins, the panels (a person, a battle, a Pokemon's set, a move), the tabs STORY, SIDE QUESTS, HERE and ME, the Nuzlocke extras (level cap, first encounters), "read it to me", the small window.
- `progress.js`: every tick with the second it was made (`sigma-guide-done`), on this device and, when the player wants, on a profile: `guide_sync` in `supabase/migrations/2026-12-28_guide_profiles.sql`. A profile is a name and a code of eight letters. Only the code's hash is stored; nobody can list profiles. Two devices: the newest tick or untick of each line wins.
- The player's save (ME, `../lab/save.js`) is read in the browser and sent nowhere. It ticks off battles, items, steps and quests (`fl` in the chapters: `f` a flag that is up, `c` one that is down, `v` a story number, `b` a Badge), shows where the player stands, and which people are there right now. A step that lies behind the player but whose sign is missing for certain (`fs`; `flu` = trusted only until that step) stays open, and the player is told: "You went past this". Without a save, `data/time.json` says who is there at every step.
- `#map-sandnes` opens a place, `#find-255` a battle, `#read3` the same chapter as a page to read, `#sync-CODE` a profile.
- A step in `chapters.json`: `do` = the small actions `{t, at, k, b, say, lose, if, opt}`; `at` = pins `[map, x, y, what]`. A quest: `at`, `tat` (table), `hb` (battles) line by line.

**As a page to read** (`#read3`): `chapterList` = all chapters to the left (a drop-down on a phone), `book` = the page, `contents` = "on this page" to the right. `#missable` lists everything that closes for good.
- A chapter: `main` = the road in short; the steps stand under the sign of their place, one sentence a line; `first` in a step = quests that close for good there (the red box); `q` = quests that open (the gold box). "What is here" and "Items along the way" come from `places.json`; items can be ticked off too.
- `code` = the password box of `code.js` (the Persian statue in chapter 5, by weekday and hour): `1` on a small action, the number of the line on a quest. In the companion the tables of a step's story quests stand in the step itself; one is open when the step's text says table, password or answer.
- A quest: `where`, `need`, `how`, `table`, `get`, `notes`, `miss`, `b` (battles), `more` (behind a tap).
- "You play" (`sigma-guide-game`) puts the right name where the text says "Pinky or Sunniva (the one you do not play)".

**Where the words come from:** the quests were written anew from the version of the Origin HeartGold guide that its makers gave away as CC0 (their commit d229cf98, 17 October 2026), and every claim was checked against Glory's own scenes. Later versions of that guide are not free to copy: link to them.

## Get the game and update it (site/play/)

`app.js` is the set-up for a new player; `update.js` is "Already playing? Update": which app, the save (read in the browser with `lab/save.js`, never sent; name, Badges, time, team), the old game (an older Glory: a small patch; or HeartGold), and a numbered recipe for that app. Nothing the player has is changed: the new game and the copy of the save get a new name.

**A new version**, from the finished game file (the version number must be on its title screen and in its banner):

    python3 scripts/play/release.py NEW.nds --release 1.1 --date "5 January 2027" --heartgold "HeartGold (USA).nds" --old "1.0=Pokemon Glory.nds"

It makes the patch from HeartGold and one from every older version, decodes each with xdelta3 and with the page's own patcher, and writes `patches/games.json`. Keep NEW.nds: the next release needs it as `--old`.

## The battle page (site/showdown/)

Made 29 December 2026 (Arvind: "sett opp ... en showdown fane på nettsiden ... regelene den bruker skal alltid matche den nyeste offentlig versjonen av spillet. random singles, OU, Ubers, vgc (doubles), vgc (restrcited doubles(2 restricted mons))"). Battles in the browser with our Pokémon, against the computer or a friend. It went online the same day behind `?showdown`; on 30 December he said "legg den ut", and SHOWDOWN is a tab and a card on the front page for everybody.

**How it runs.** Pokémon Showdown's simulator (`@pkmn/sim`, MIT licence) runs inside the visitor's browser, in a Web Worker (`engine.js`), as a mod with our game's rules. No server and no database: the page reads built files. Showdown's own client is AGPL and its code is not used; the page is ours. The sentences of the battle are Showdown's (MIT).

**How it looks.** Arvind, 29 December 2026: "bruk så mye av showdown nettsiden og utformingen som mulig siden den er godt laget, men få det til å passe stilen til våres nettside". So things stand where they stand on Showdown (looked at, then written by us), in the website's colours, fonts and boxes: tabs for Home, Teambuilder, Tiers and the battle; the menu with format, team and "Battle!" on the left (`app.js`); teams in folders, a card for each Pokémon and a list under it that follows the field you write in, Enter goes on to the next (`builder.js`); the field with a trainer on each side, the log beside it, moves in the colour of their type, tips under the mouse or after a long press, a replay at the end and a chat in rooms (`battle.js`). The backdrops are drawn by `scripts/showdown/backdrops.py`; the trainers are the pictures the help pages already show. New here: nicknames, shinies and levels are left out, because the formats do not use them.

**The rules are always those of the newest PUBLIC version of the game.** One step makes them:

1. Export the released game's data (first step of "The website's help pages" in the private folder: species, moves, abilities, items as JSON).
2. Copy `scripts/showdown/releases/glory-1.0.json` to the new version (name, date, folder, what was wrong in that very version).
3. `cd scripts/showdown && npm ci && node build.mjs --id glory-1.1 --date "<day of release>"`

A release file may also say: `new` (moves, abilities and items of our own that the website does not list yet), `sets` (suggested sets written for this release, where the website's are for old types or moves) and `avoid` (moves the suggested sets no longer take). The rules in `src/` are those of the newest release only.

`build.mjs` reads the release, writes `src/generated.json` (engine), `site/showdown/data.json` (page), `words.json` and `engine.js`, and ends with `check.mjs`: every species, form and learnset, every move and item is held against the release again, and the built engine plays all five formats to the end. It stops when a new move, ability or form has no rule yet, and says where to write it. Never build from unreleased data.

- `release.mjs`: reads the release. Only what the public POKEDEX shows gets in; a row nobody public has is not copied, not even its name. `names.json`: the 12-letter names of the game -> the real ones.
- `src/origin.mjs`: what the base game changed in official abilities and moves. `src/ours.mjs`: our own abilities, moves, weathers and forms. Numbers are never written there; they come from the release.
- `src/teams.mjs`: what a format allows. `src/ai.mjs`: the computer player; of the other side it uses only what it has seen. `src/mod.mjs`: the formats.
- `tiers.json`: AG (in none of the formats: "Withstar er AG"), restricted, and what else is out of OU. Arvind said yes to the lists on 29 December 2026. `random_levels.json`: the levels of Random Singles, found by `balance_random.mjs` (thousands of battles until nobody wins too much).
- Tests: `node test/rules.mjs` (every own ability and move, and the base game's changes), `node test/smoke.mjs 60` (random teams in all formats, looks for crashes), `node test/game.mjs` (82 cases, single turns, against what the released game did in an emulator: every result the game gave must be one the page can give).
- The team builder uses the same saved teams as TEAMS (localStorage `sigma-teams`) and the same suggested sets (`site/league_sets.json`, `site/sets.json`), cut to what the release teaches.
- `scripts/sim/mod/` is the older mod of the balance simulations (November 2026); the rules here are newer.

**A friend.** "Challenge a friend" gives a link and a code. The host's browser runs the battle; the guest gets only what he may see, over Supabase Realtime (Broadcast, nothing stored). Both may reload. What the free way cannot do: the host could look into his own browser's memory and see the guest's team and choice, so it is for friends, not for a ladder; no accounts, no ranking, no spectators, no battle when the host's page is closed. The free plan carries 200 people at once and 2 million messages a month (a battle is a few hundred).
