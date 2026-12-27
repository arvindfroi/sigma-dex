# The help pages (site/guide/)

Made 2026-12-26, after the launch: people need help while they play. To read only.

- `site/guide/index.html`, `guide.js`, `guide.css`: one page with addresses: `#walkthrough`, `#ch5`, `#ch5/q-0070`, `#trainers`, `#who-casper`, `#t253`, `#places`, `#place-oslo`, `#items`, `#item-honey`, `#mon-leaflet`, `#move-...`, `#ability-...`, `#faq`.
- `site/guide/search.js`, `search.css`: the search of the whole website. Every page loads it; the button sits in the header, "/" or Ctrl/Cmd + K opens it.
- `site/guide/data/*.json`: read out of the finished Glory (trainers, places, items, moves, abilities, where every Pokemon lives), and the written pages (`chapters.json`, `faq.json`). They are made by a tool outside this repository that reads the game file; do not edit the numbers by hand. A wrong sentence in a chapter or an answer may be corrected in the JSON, but tell the one who keeps the tool, or the next build takes it back.
- `site/guide/theme.css`: the colours and frames, copied from `scripts/site_template.html`. Copy them again when the template's `:root` blocks change.
- The front page (HOME), the tabs and "Where to find it" on a Pokemon's page are in `scripts/site_template.html` (`renderHome`, `MAIN_TABS`, `whereBox`).
- The SPOILERS switch (localStorage `sigma-nospoil`) works here too: NAMES ONLY hides pictures, NONE also the names of our Pokemon. Story twists wait behind a tap: `"spoil": true` covers a step or quest, `"more"` an extra piece of it, and flagged rows in the data (a 4th value 1 in mons, `"s": 1` in trainers, a 5th value in a place's `s`, a 6th in search) are covered too; the search only finds those when the whole name is typed. Titles never tell.
- Progress (`sigma-guide-done`, `sigma-guide-last`) stays on the player's device.

**The walkthrough** (rebuilt 28 December 2026: Arvind wanted it to give as much as the original game's guide, and to be easy to follow). `chapterList` = all chapters to the left (a drop-down on a phone), `book` = the page, `contents` = "on this page" to the right. `#missable` lists everything that closes for good.
- A chapter: `main` = the road in short; the steps stand under the sign of their place, one sentence a line; `first` in a step = quests that close for good there (the red box); `q` = quests that open (the gold box). "What is here" and "Items along the way" come from `places.json`; items can be ticked off too.
- A quest: `where`, `need`, `how`, `table`, `get`, `notes`, `miss`, `b` (battles), `more` (behind a tap).
- "You play" (`sigma-guide-game`) puts the right name where the text says "Pinky or Sunniva (the one you do not play)".

**Where the words come from:** the quests were written anew from the version of the Origin HeartGold guide that its makers gave away as CC0 (their commit d229cf98, 17 October 2026), and every claim was checked against Glory's own scenes. Later versions of that guide are not free to copy: link to them.
