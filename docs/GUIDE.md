# The help pages (site/guide/)

Made 2026-12-26, after the launch: people need help while they play. To read only.

- `site/guide/index.html`, `guide.js`, `guide.css`: one page with addresses: `#walkthrough`, `#ch5`, `#ch5/q-0070`, `#trainers`, `#who-casper`, `#t253`, `#places`, `#place-oslo`, `#items`, `#item-honey`, `#mon-leaflet`, `#move-...`, `#ability-...`, `#faq`.
- `site/guide/search.js`, `search.css`: the search of the whole website. Every page loads it; the button sits in the header, "/" or Ctrl/Cmd + K opens it.
- `site/guide/data/*.json`: read out of the finished Glory (trainers, places, items, moves, abilities, where every Pokemon lives), and the written pages (`chapters.json`, `faq.json`). They are made by a tool outside this repository that reads the game file; do not edit the numbers by hand. A wrong sentence in a chapter or an answer may be corrected in the JSON, but tell the one who keeps the tool, or the next build takes it back.
- `site/guide/theme.css`: the colours and frames, copied from `scripts/site_template.html`. Copy them again when the template's `:root` blocks change.
- The front page (HOME), the tabs and "Where to find it" on a Pokemon's page are in `scripts/site_template.html` (`renderHome`, `MAIN_TABS`, `whereBox`).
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
- A quest: `where`, `need`, `how`, `table`, `get`, `notes`, `miss`, `b` (battles), `more` (behind a tap).
- "You play" (`sigma-guide-game`) puts the right name where the text says "Pinky or Sunniva (the one you do not play)".

**Where the words come from:** the quests were written anew from the version of the Origin HeartGold guide that its makers gave away as CC0 (their commit d229cf98, 17 October 2026), and every claim was checked against Glory's own scenes. Later versions of that guide are not free to copy: link to them.
