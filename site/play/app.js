// The set-up: game, device, emulator, HeartGold, play. "Already playing? Update" (#update) is its own road, in update.js: app, save, old game, recipe.
// One thing to do on each screen, for people who have never done this (Arvind, 3 January 2027); everything else waits under "help". Each step is a #hash, so the phone's own Back works.
// The heavy work (checksums, zip, xdelta) is in patch-tool/worker.js, from the website of the English translation of Origin HeartGold
// (Apache License 2.0); changed there: a trimmed HeartGold is filled up again. Everything stays in the browser.
import * as U from "./update.js?v=11";
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
const mb = n => (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + " MB";
const REGION = {E: "the USA", P: "Europe", D: "Germany", F: "France", I: "Italy", S: "Spain", J: "Japan", K: "Korea"};

// ---- what we recommend, and the extras each game has -----------------------------------------------------------------------------------------
const UA = navigator.userAgent, IPAD = /iPad/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const HERE = /iPhone|iPod/.test(UA) || IPAD ? "iphone" : /Android/.test(UA) ? "android" : "computer";
const DEVICES = {
  iphone: {name: "iPhone or iPad", app: "Manic EMU", about: "This app plays the game. It is free on the App Store.", here: "ON THIS IPHONE OR IPAD", store: "OPEN THE APP STORE", link: "https://apps.apple.com/app/id6743335790"},
  android: {name: "Android", app: "melonDS", about: "This app plays the game. It is free. On its page, take the file that ends in .apk.", here: "ON THIS ANDROID DEVICE", store: "OPEN THE DOWNLOAD PAGE", link: "https://github.com/rafaelvcaetano/melonDS-android/releases/latest"},
  ds: {name: "3DS or DS", app: "TWiLight Menu++", about: "Free. It needs a 3DS or DSi that can run homebrew; its guide shows how. On a DS you need a flashcard.", store: "OPEN ITS GUIDE", link: "https://wiki.ds-homebrew.com/twilightmenu/"},
  computer: {name: "Computer", app: "melonDS", about: "This program plays the game. It is free, for Windows, Mac and Linux.", here: "ON THIS COMPUTER", store: "OPEN THE DOWNLOAD PAGE", link: "https://melonds.kuribo64.net/downloads.php"},
};
const EXTRAS = {glory: {
  art3: {on: ["iphone"], file: "Pokemon Glory cover.jpg", more: ["Pokemon Glory icon.jpg", "Pokemon Glory banner.jpg"], type: "image/jpeg", img: "img/box_glory.webp", name: "Cover, icon and banner", text: "For the game in your library."},      // the three pictures Manic EMU has a place for; it guesses a cover by the file name and may find nothing or nonsense
  skin: {on: ["iphone"], file: "Pokemon Glory.deltaskin", type: "application/octet-stream", img: "img/skin_glory.webp", name: "Controller skin", text: "For iPhones without a home button. In Glory’s colours."},
  art: {on: ["android", "computer"], file: "Pokemon Glory art.zip", type: "application/zip", img: "img/cover_glory.webp", name: "Art folder", text: "Cover, logo, icon and background for Cocoon and ES-DE."},
}};
const extras = () => Object.entries(EXTRAS[game?.id] || {}).filter(([k, x]) => x.on.includes(me.device) && !(k === "skin" && IPAD));          // offered after the game, as something one may want

// ---- state ------------------------------------------------------------------------------------------------------------------------------------
const STEPS = ["game", "device", "emulator", "heartgold", "play"], steps = () => me.update ? U.STEPS : STEPS;
let doc, game = null, clean = null, made = null, worker = null, busy = false, ready = {};      // clean = the file that passed: HeartGold, or (update) an older Glory; made = the finished File
let me = {}; try { me = JSON.parse(localStorage.getItem("sigma-setup")) || {}; } catch { }     // {game, device, update, app, nosave, sent: {game: sha1, skin: 1}, opened: {game: 1}}
me.sent ||= {}; me.opened ||= {};
const keep = () => { try { localStorage.setItem("sigma-setup", JSON.stringify(me)); } catch { } };
const go = step => { if (location.hash === "#" + step) draw(); else location.hash = step; };
const finished = () => made || (game && me.sent.game === game.patched_sha1);     // the browser may forget the page while the player is in the app
function allowed(step) {
  if (step === "check") return step;
  if (step === "pictures") { if (!game) game = doc.games.find(g => g.file) || null; return game ? step : "game"; }
  if (U.STEPS.includes(step)) return update(step);
  if (!STEPS.includes(step) || !game) return "game";
  if (step !== "game" && me.update) return update("update");
  me.update = false; if (clean?.old) clean = null;                               // the first-time road is made from HeartGold only
  if (step !== "game" && step !== "device" && !me.device) return "device";
  if (step === "play" && !finished()) return "heartgold";
  return step;
}
const updatable = () => doc.games.filter(g => g.file && g.old?.length);
const updating = () => location.hash === "#old";                                      // the update road's own file picker (not "Check a file")
const canFolder = () => HERE === "computer" && typeof showDirectoryPicker === "function";        // Chrome and Edge: we put the files in place ourselves
const newName = g => g.release ? `${g.name} v${g.release}` : g.name;                 // a new name: the old game and its save are left alone. Manic EMU looks up covers by this name and skips a "v1.1"
const both = () => me.app === "computer";                                       // the game and its save lie side by side there: take them together
const folders = () => me.app === "manic" && HERE === "iphone" && "webkitdirectory" in document.createElement("input");      // iOS 18.4 and newer
let found = null, place = null;                                                 // the old game, when it came with the whole folder; place = that folder, when we may write in it
function update(step) {                                                         // -> the step the update road can show
  if (!me.update) { me.update = true; me.sent = {}; me.opened = {}; me.nosave = false; made = null; clean = null; place = null; U.forgetSave(); }
  if (!game?.old?.length) { game = updatable()[0] || null; me.game = game?.id; }
  keep();
  if (!game || !me.app || step === "update") return "update";
  if (step === "save") return step;
  if (!U.keptSave() && !me.nosave) return "save";
  return step === "done" && !finished() ? "old" : step;
}

// ---- the worker -------------------------------------------------------------------------------------------------------------------------------
const say = (kind, title, text = "", facts = null) => `<div class="msg ${kind}"><p><b>${title}</b></p>${text ? `<p>${text}</p>` : ""}${facts ? `<details><summary>Details</summary><code>${esc(facts)}</code></details>` : ""}</div>`;
const show = html => { if ($("out")) $("out").innerHTML = html; };
function rest() { busy = false; worker?.terminate(); worker = null; }
function start(message, onDone, onProgress, onStop) {
  rest(); busy = true; worker = new Worker("patch-tool/worker.js", {type: "module"});
  const stop = html => { rest(); onStop(html); };
  worker.onmessage = ({data: m}) => {
    if (m.type === "progress") { onProgress(m, m.total ? Math.round(100 * m.done / m.total) : 0); return; }
    if (m.type === "error") return stop(m.kind === "memory" ? say("bad", "The browser ran out of memory", "Close other tabs and apps and try again. If it still fails, use a computer: the finished file works on your phone too.") : say("bad", "That did not work", esc(m.message)));
    rest(); onDone(m);
  };
  worker.onerror = e => { e.preventDefault(); stop(say("bad", "The browser stopped the work", "It is most likely short of memory, or too old. Close other tabs, or try a new Chrome, Edge, Firefox or Safari on a computer.")); };
  worker.postMessage(message);
}
function identify(m) {
  const facts = `${m.entryName ? m.entryName + "\n" : ""}${m.title} ${m.code}, ${m.size.toLocaleString("en")} bytes, CRC32 ${m.crc32}, SHA-1 ${m.sha1}`;
  for (const g of doc.games) {
    if (g.patched_sha1 === m.sha1) return say("ok", `This is ${esc(g.name)}`, `The newest version (${esc(g.version)}), complete and undamaged. Ready to play.`, facts);
    const old = (g.old || []).find(o => o.sha1 === m.sha1);
    if (old) return say("warn", `This is an older ${esc(g.name)}`, `Version ${esc(old.version)}. The newest is ${esc(g.version)}.`, facts) + `<div class="go"><a class="save" href="#update">UPDATE</a></div>`;
  }
  const kind = m.code.slice(0, 3), where = REGION[m.code[3]], big = m.size > doc.base.size;
  if (updating() && kind === "IPK" && big) return say("bad", "This is not a Glory we can update", "It is changed, cut short, or another game. Nothing was touched. Choose the file you really play, or your HeartGold (USA).", facts);
  if (!/^[A-Z0-9]{4}$/.test(m.code) || !m.title) return say("bad", "This is not a DS game", "Choose the .nds file from your own cartridge, or a .zip with it inside.", facts);
  if (kind === "IPG") return say("bad", "This is SoulSilver", "The games are made from HeartGold (USA).", facts);
  if (kind !== "IPK") return say("bad", "This is another DS game", `Its name is ${esc(m.title)}. You need Pokemon HeartGold (USA).`, facts);
  if (big) return say("bad", "This HeartGold is already changed", "It is bigger than the cartridge: another fan game, a test version, or a copy of ours that was cut short on the way. Start from your own HeartGold (USA).", facts);
  if (m.code[3] !== "E") return say("bad", `This is HeartGold from ${where ? esc(where) : "another region"}`, "Only the USA version works.", facts);
  if (m.size < doc.base.size) return say("bad", "This HeartGold is not complete", `It is ${mb(m.size)} and should be ${mb(doc.base.size)}. Copy it from your cartridge again.`, facts);
  return say("bad", "This HeartGold is not clean", "The size is right, but the inside is changed or damaged. Copy it from your cartridge again.", facts);
}
function check(file) {
  if (busy) return;
  if (/\.(7z|rar|tar|gz|xz|bz2)$/i.test(file.name)) return show(say("bad", "Unpack it first", "The page opens .nds and .zip files."));
  if (/\.(sav|dsv|srm|dst|state|xdelta)$/i.test(file.name)) return show(say("bad", /xdelta$/i.test(file.name) ? "That is a patch" : "That is a save file", "Choose the game itself: the .nds or .zip file."));
  const wait = on => { if (!on) $("screen").classList.remove("checking"); if (!$("work")) return; $("work").hidden = !on; $("drop").classList.toggle("busy", on); $("rom").disabled = on; };
  show(""); wait(true);
  start({cmd: "hash", file, preferCrc: doc.base.crc32, padTo: doc.base.size, padCode: "IPKE", wantSha1: doc.base.sha1}, m => {
    wait(false);
    const old = updating() && (game?.old || []).find(o => o.sha1 === m.sha1);
    if (old) { clean = {blob: m.source || file, old}; return fits(); }
    if (updating() && m.sha1 === game?.patched_sha1) return show(say("ok", "You already have the newest version", `${esc(game.name)} ${esc(game.version)}. There is nothing to update. Keep playing.`));
    if (m.sha1 !== doc.base.sha1) return show(identify(m));
    clean = {blob: m.source || file, trimmed: !!m.trimmed}; fits();
  }, (m, p) => { if ($("bar")) $("bar").value = p; }, html => { wait(false); show(html); });
}
function fits() {
  if (found && clean.old) { found = null; return make(); }
  const ok = clean.old ? say("ok", `This is your ${esc(game.name)} ${esc(clean.old.release || "")}`, "The right file. It stays as it is.") : say("ok", "Your HeartGold is right", clean.trimmed ? "The empty end was cut off. We filled it up again." : "Clean and complete.");
  const here = location.hash !== "#check"; if (here) $("screen").classList.add("asking");
  show(ok + `<div class="go"><button type="button" class="primary" id="next">${updating() ? "MAKE " + esc(newName(game).toUpperCase()) : here ? "MAKE " + esc(game.name.toUpperCase()) : "CONTINUE"}</button></div>` + (here ? `<p class="note">Downloads ${mb(clean.old ? clean.old.patch_size : game.size)}. The finished game takes ${mb(game.patched_size)}.</p>` : ""));
  if ($("next")) { $("next").onclick = () => here ? make() : go(game && me.device ? "heartgold" : "game"); $("next").focus({preventScroll: true}); $("next").scrollIntoView({block: "nearest"}); }
}
function make() {
  const g = game, name = me.update ? newName(g) : g.name, o = clean.old;          // from an older Glory the patch is small
  $("screen").innerHTML = `<h2 tabindex="-1">Making ${esc(name)}</h2><div class="bigwork"><img src="img/cover_${esc(g.id)}.webp" alt="" width="190" height="210"><span id="label">Starting</span><progress id="bar" max="100"></progress><button type="button" id="cancel">CANCEL</button></div>`;
  $("back").hidden = true; scrollTo(0, 0); $("screen").querySelector("h2").focus({preventScroll: true});
  $("cancel").onclick = () => { rest(); draw(); };
  start({cmd: "patch", source: clean.blob, patchUrl: new URL("patches/" + encodeURIComponent(o ? o.file : g.file), location.href).href, patchSize: o ? o.patch_size : g.size, expectSha1: g.patched_sha1, ...(o ? {blockSize: 1 << 20, blocks: 128} : {})}, m => {
    if (!m.verified) { draw(); return show(say("bad", "The finished game is not right", "Do not play this one. Try again, and tell us if it happens again.", "SHA-1 " + m.sha1)); }
    made = new File([m.blob], name + ".nds", {type: "application/octet-stream"}); me.sent = {}; me.opened = {}; keep(); go(me.update ? "done" : "play");
  }, (m, p) => {
    if (!$("label")) return;
    $("bar").value = m.phase === "download" ? p / 2 : 50 + p / 2; $("label").textContent = m.phase === "download" ? `Downloading: ${mb(m.done)} of ${mb(m.total)}` : `Building: ${p} %`;
  }, html => { draw(); show(html); });
}

// ---- giving the files to the player ------------------------------------------------------------------------------------------------------------
// iPhone, tried in Safari 26.5: the share sheet of a web page does not offer apps that open files, so the game and the skin are downloaded and opened
// from Files, where one tap starts the emulator. The pictures do go through the share sheet, all at once: Save Images puts them in Photos.
const share = (key, list) => key === "art3" && HERE === "iphone" && !!navigator.canShare?.({files: list});
function fetchExtras(list = extras()) {                                                        // fetched before the tap: the phone only accepts a share right after it
  for (const [k, x] of list) if (!(k in ready)) {
    ready[k] = undefined;                                                       // on its way; null = could not be fetched
    Promise.all([x.file, ...(x.more || [])].map(f => fetch("extras/" + encodeURIComponent(f)).then(r => { if (!r.ok) throw 0; return r.blob(); }).then(b => new File([b], f, {type: x.type})))).then(l => { ready[k] = l; }, () => { ready[k] = null; })
      .then(() => { if (["#play", "#done", "#pictures"].includes(location.hash) && !busy) for (const b of $("screen").querySelectorAll(`[data-give="${k}"]`)) b.disabled = !ready[k]; });
  }
}
async function give(key, f) {
  const list = Array.isArray(f) ? f : [f];
  if (share(key, list)) { try { await navigator.share({files: list}); } catch (e) { if (e.name === "AbortError") return; list.forEach(save); } } else list.forEach(save);
  if (key in EXTRAS[game.id]) return;                                           // a picture or a skin is no step of the list
  me.sent[key] = key === "game" ? game.patched_sha1 : 1; keep();
  const b = HERE === "iphone" && $("screen").querySelector(`[data-give="${key}"]`);      // Safari needs a few seconds before it asks: stay on this step until then
  if (b) { b.textContent = "WAIT, THEN TAP DOWNLOAD"; b.disabled = true; }
  setTimeout(() => { if (["#play", "#done"].includes(location.hash) && !busy) draw(true); }, b ? (key === "game" ? 7000 : 2000) : 0);
}
function save(f) { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); }

// ---- the screens ------------------------------------------------------------------------------------------------------------------------------
const ask = (title, lead = "") => `<h2 tabindex="-1">${title}</h2>${lead ? `<p class="lead">${lead}</p>` : ""}`;
// The steps at the end, one open at a time: the first that is not done. rows = {k, title, text, button, done}; a step without a file of its own is done when its button was pressed.
const FILES = "shareddocuments://", next_ = k => `<button type="button" class="save" data-next="${k}">DONE</button>`, files_ = k => `<a class="save" href="${FILES}" data-next="${k}">OPEN FILES</a>`;
function stepList(rows) {
  const now = rows.findIndex(r => !r.done);
  return `<ol class="todo">` + rows.map((r, i) => `<li class="${r.done ? "done" : i === now ? "now" : ""}"><details ${i === now ? "open" : ""}><summary>${r.title}</summary>${r.text ? `<p>${r.text}</p>` : ""}${r.button ? `<div class="do">${r.button}</div>` : ""}</details></li>`).join("") + `</ol>`;
}
function pretty(list, app) {                                                     // pictures and skin, after the game: nice to have
  const last = esc(game.name.split(" ").pop()), pics = HERE === "iphone" ? "Choose <i>Save 3 Images</i>." : "Send them to your iPhone.", how = {
    art3: app === "delta" ? pics + " In Delta, hold the game, tap <i>Change Artwork</i>, then <i>Choose from Photo Library</i>, and take the cover." : pics + " In Manic EMU, hold the game and tap <i>Edit Cover</i>. Tap the small camera on each of the three, then <i>Photos</i>.",
    skin: `Save it, then tap it in <i>Files</i>, <i>Downloads</i>. Choose <i>View</i>, and tap the ${last} skin under <i>Portrait</i> and <i>Landscape</i>.`, art: `Unzip it where your front end keeps <i>downloaded_media</i>. The game must be called <i>${esc(game.name)}.nds</i>.`};
  return !list.length ? "" : `<details class="later"><summary>The right pictures${list.some(([k]) => k === "skin") ? " and skin" : ""}</summary>${list.map(([k, x]) => `<div class="extra"><img src="${x.img}" alt=""><span><b>${x.name}</b><span>${how[k]}</span></span><button type="button" class="open" data-give="${k}" ${ready[k] ? "" : "disabled"} aria-label="Save: ${x.name}">${x.more ? "SAVE THE PICTURES" : "SAVE IT"}</button></div>`).join("")}</details>`;
}
function hookSteps() { for (const a of $("screen").querySelectorAll("[data-next]")) a.onclick = () => { me.opened[a.dataset.next] = 1; keep(); setTimeout(() => draw(true), a.href ? 500 : 0); }; }
const picker = `<label class="drop" id="drop" for="rom"><b>Choose the file</b><span>.nds or .zip</span><input id="rom" type="file" accept=".nds,.zip,application/zip,application/octet-stream" aria-describedby="note"></label>
  <div class="work" id="work" hidden><span>Checking your file</span><progress id="bar" max="100"></progress></div><div id="out" role="status"></div>`;
function hookPicker() {
  const drop = $("drop"); let depth = 0;
  $("rom").addEventListener("change", ev => { const f = ev.target.files[0]; if (f) check(f); ev.target.value = ""; });
  drop.addEventListener("dragenter", e => { e.preventDefault(); depth++; if (!busy) drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; drop.classList.remove("over"); } });
  drop.addEventListener("drop", e => { e.preventDefault(); e.stopPropagation(); depth = 0; drop.classList.remove("over"); const f = e.dataTransfer?.files?.[0]; if (f) check(f); });
}
const SAFARI = `<p class="tip">Did you come from Discord or another app? Open this page in Safari first.</p>`;
const SAFE = `<p class="safe"><b>Your save is safe.</b> We only make copies. Nothing you have is changed or deleted.</p>`;
const SCREENS = {
  game() {
    const open = doc.games.filter(g => g.file), pick = g => { if (g !== game) { made = null; ready = {}; } game = g; me.game = g.id; keep(); };
    if (open.length === 1) {                                                    // one game: one question
      const g = open[0], later = doc.games.filter(x => !x.file).map(x => esc(x.name)).join(", ");
      $("screen").innerHTML = ask(`${esc(g.name)}${g.release ? " " + esc(g.release) : ""}`) + `<div class="start"><img src="img/cover_${esc(g.id)}.webp?v=3" width="560" height="620" alt=""><div class="go">
        <button type="button" class="${g.old?.length ? "primary" : ""}" id="other">ALREADY PLAYING? UPDATE<small>Your save comes with you</small></button><button type="button" class="${g.old?.length ? "" : "primary"}" id="new">NEW HERE? GET THE GAME<small>Free, made from your own HeartGold</small></button></div></div>` +
        (g.news ? `<p class="news">${esc(g.news.text)} <a href="notes.html">Everything that changed</a></p>` : "") + (later ? `<p class="note">${later} comes later.</p>` : "");
      $("new").onclick = () => { me.update = false; pick(g); go("device"); };
    } else {
      $("screen").innerHTML = ask("Choose your game") + `<div class="covers">` + doc.games.map(g => `<button type="button" class="cover" data-id="${esc(g.id)}" ${g.file ? "" : "disabled"} aria-label="${esc(g.name)}${g.file ? "" : ", coming soon"}"><img src="img/cover_${esc(g.id)}.webp?v=3" width="560" height="620" alt=""><span>${g.file ? "GET " + esc(g.name.split(" ").pop().toUpperCase()) + (g.release ? " " + esc(g.release) : "") : "COMING SOON"}</span></button>`).join("") + `</div><div class="go"><button type="button" id="other">ALREADY PLAYING? UPDATE</button></div>`;
      for (const b of $("screen").querySelectorAll(".cover:not([disabled])")) b.onclick = () => { me.update = false; pick(doc.games.find(x => x.id === b.dataset.id)); go("device"); };
    }
    $("other").onclick = () => { me.update = false; go("update"); };
  },
  device() {
    const row = ([k, d]) => `<button type="button" class="row" data-id="${k}">${d.name}</button>`, rest = Object.entries(DEVICES).filter(([k]) => k !== HERE);
    $("screen").innerHTML = ask("Where will you play?") + `<div class="go"><button type="button" class="primary" data-id="${HERE}">${DEVICES[HERE].here}</button></div><details class="later"><summary>Somewhere else</summary><div class="rows">${rest.map(row).join("")}</div></details>`;
    for (const b of $("screen").querySelectorAll("[data-id]")) b.onclick = () => { me.device = b.dataset.id; keep(); go("emulator"); };
  },
  emulator() {
    const d = DEVICES[me.device], sd = me.device === "ds";
    $("screen").innerHTML = ask(`Get ${d.app}`, d.about) + `<div class="go"><a class="save" href="${d.link}" target="_blank" rel="noopener">${d.store}</a><button type="button" id="next">I HAVE IT</button></div>` +
      (sd ? `<p class="tip">Do the rest on a computer, with the SD card in it.</p>` : me.device !== HERE && me.device !== "computer" ? `<p class="tip">Easiest: open this page on your ${me.device === "iphone" ? "iPhone" : "Android device"} and do it all there.</p>` : HERE === "iphone" ? SAFARI : "");
    $("next").onclick = () => go("heartgold");
  },
  heartgold() {
    $("screen").innerHTML = ask("Choose your HeartGold", "The USA version, from your own cartridge: a file that ends in .nds or .zip.") + picker + `<p class="note" id="note">It never leaves your device. The game is made right here.</p>` + (updatable().some(g => g.id === game.id) ? `<p class="tip">Already playing? <a href="#update">UPDATE</a> instead: it keeps your save.</p>` : "");
    hookPicker(); if (clean) fits();
  },
  pictures() {                                                                  // for those who have the game and see a wrong cover, or none
    const all = Object.entries(EXTRAS[game.id] || {}).filter(([k]) => HERE === "iphone" ? k === "art3" || (k === "skin" && !IPAD) : true);
    $("screen").innerHTML = ask("The right pictures", "Your emulator guesses the cover from the file's name. These are the real ones.") + pretty(all, "manic").replace("<details ", "<details open ");
    for (const b of $("screen").querySelectorAll("[data-give]")) b.onclick = () => give(b.dataset.give, ready[b.dataset.give]);
    fetchExtras(all);
  },
  check() {
    $("screen").innerHTML = ask("Check a file", "Clean HeartGold? Newest version? Damaged? Find out.") + picker + `<p class="note" id="note">It never leaves your device.</p>`; hookPicker();
  },
  play() {
    const phone = me.device === "iphone", there = phone && HERE === "iphone", G = esc(game.name), last = G.split(" ").pop(), todo = [], N = `<i>${G}.nds</i>`;
    const got = made ? `<button type="button" class="${me.sent.game ? "open" : "save"}" data-give="game">SAVE THE GAME</button>` : `<button type="button" class="open" id="again">MAKE IT AGAIN</button>`;
    todo.push({k: "game", title: "Save the game", button: got, done: me.sent.game, text: there ? "Safari asks “Do you want to download?”. Tap <i>Download</i>." : phone ? "Then send it to your iPhone with AirDrop or iCloud Drive." : me.device === "computer" ? "Put it where you want to keep it. Your progress is saved beside it." : me.device === "android" ? "Then move it to the folder with your DS games. melonDS asks for that folder the first time." : "Then copy it to the folder <i>roms/nds</i> on the SD card."});
    if (there) todo.push({k: "add", title: "Tap it in Files", text: `Tap <i>Browse</i>, then <i>Downloads</i>. Tap ${N}, and Manic EMU opens with it.`, button: files_("add"), done: me.opened.add});
    todo.push({k: "play", title: "Play", text: phone ? (there ? `Tap ${G} in Manic EMU's list.` : `On the iPhone, tap ${N} in <i>Files</i>. Manic EMU opens with it.`) : me.device === "computer" ? `In melonDS choose <i>File</i>, then <i>Open ROM</i>, and pick ${N}.` : me.device === "android" ? `Tap ${G} in melonDS.` : `Start ${G} from TWiLight Menu++. Keep cheats off.`});
    $("screen").innerHTML = ask(`${G} is ready`, made ? "We checked it: nothing is missing." : "") + stepList(todo) + `
      <p class="tip"><b>To keep your progress,</b> choose <i>SAVE</i> in the game's own menu.</p>` +
      pretty(extras(), me.device === "iphone" ? "manic" : "") +
      `<details class="later"><summary>Help</summary><ul>${phone ? "<li><b>Another app opened?</b> In Manic EMU, tap <i>Import</i>, then <i>Files</i>, and choose the game there.</li>" : ""}<li><b>A new version comes?</b> Come back here and choose <i>ALREADY PLAYING? UPDATE</i>. Your save goes with you.</li><li><b>Your save file</b> is called <i>${G}.sav</i>${me.device === "ds" ? " and lies in the folder <i>saves</i> beside the game (flashcard: right beside it)" : me.device === "computer" ? " and lies beside the game. Keep the two together" : ""}. Copy it somewhere safe now and then.</li></ul></details>`;
    for (const b of $("screen").querySelectorAll("[data-give]")) b.onclick = () => give(b.dataset.give, b.dataset.give === "game" ? made : ready[b.dataset.give]);
    hookSteps();
    if ($("again")) $("again").onclick = () => { me.sent = {}; me.opened = {}; keep(); go("heartgold"); };
    fetchExtras();
  },

  // ---- the update road ---------------------------------------------------------------------------------------------------------------------
  update() {
    if (!game) { $("screen").innerHTML = ask("No new version yet", "What you made on this page is the newest. Come back when we say there is a new one."); return; }
    const row = ([k, d]) => `<button type="button" class="row" data-id="${k}">${d.name}<small>${d.about.toUpperCase()}</small></button>`, all = Object.entries(U.APPS), mine = all.filter(([, d]) => d.on.includes(HERE)), rest = all.filter(([, d]) => !d.on.includes(HERE));
    $("screen").innerHTML = ask("Where do you play?") + SAFE + `<div class="rows">${mine.map(row).join("")}</div><details class="later"><summary>Somewhere else</summary><div class="rows">${rest.map(row).join("")}</div></details>` + (HERE === "iphone" ? SAFARI : "");
    for (const b of $("screen").querySelectorAll(".row")) b.onclick = () => { if (me.app !== b.dataset.id) { me.app = b.dataset.id; me.sent = {}; U.forgetSave(); made = null; } keep(); go("save"); };
  },
  save() {
    const phone = me.app === "manic" || me.app === "delta", ours = folders() ? "manic" : both() && canFolder() ? "computer" : "";       // ours = one folder, and we find both files in it
    const byHand = `<ol class="how-to">` + U.getSave(me.app, `<i>${esc(game.name)}</i>`).map(t => `<li><span>${t}</span></li>`).join("") + `</ol>` +
      (phone && HERE !== "iphone" ? `<p class="tip">Easiest: do all of this on your iPhone.</p>` : "") +
      `<label class="drop" id="drop" for="sav"><b>${both() ? "Choose the game and your save" : "Choose your save"}</b><span>${both() ? ".nds and .sav, both at once" : ".sav, .srm or .dsv"}</span><input id="sav" type="file" ${both() ? "multiple" : ""}></label>`;
    const hand = ours ? `<details class="later" id="hand"><summary>${ours === "manic" ? "Choose the files one by one instead" : "The browser says no to my folder"}</summary>${ours === "computer" ? `<p>It does that when the game lies right in <i>Downloads</i>. Then do it this way:</p>` : ""}${byHand}</details>` : "";
    const help = `<details class="later"><summary>Help</summary><ul><li><b>I only used save states.</b> Open your <i>old</i> game, load your newest state there, then choose <i>SAVE</i> in the game's menu. Now you have a save.</li><li><b>I cannot find my save.</b> ${me.app === "manic" ? "In <i>Files</i>: <i>On My iPhone</i>, <i>Manic EMU</i>, <i>3DS</i>, <i>sdmc</i>, <i>saves</i>, <i>nds</i>. It has the game's name." : both() ? "In melonDS, <i>Config</i>, <i>Path settings</i> shows where the saves go. DeSmuME keeps a <i>.dsv</i> in its <i>Battery</i> folder." : "Ask us."} Do not delete anything.</li></ul><button type="button" class="quiet" id="none">I HAVE NO SAVE: START FROM THE BEGINNING</button></details>`;
    const big = ours === "manic" ? `<label class="drop" id="folder" for="dir"><b>Choose the folder</b><span>Manic EMU</span><input id="dir" type="file" webkitdirectory multiple></label>` : `<div class="go"><button type="button" class="primary" id="whole">CHOOSE THE FOLDER</button></div>`;
    $("screen").innerHTML = (ours ? ask("Show us your game", "We find it and your save, and make the new ones.") + `<ol class="how-to">` + U.getFolder[ours].map(t => `<li><span>${t}</span></li>`).join("") + `</ol>${big}` : ask("Your save", "We check it and hand you a copy for the new game.") + byHand) + `<div id="out" role="status"></div>` + hand + help;
    if ($("dir")) $("dir").onchange = ev => { const list = [...ev.target.files]; ev.target.value = ""; if (list.length) folder(list); };
    if ($("whole")) $("whole").onclick = async () => {
      let dir; try { dir = await showDirectoryPicker({mode: "readwrite", id: "glory"}); } catch (e) { $("hand").open = true; return show(say("warn", "No folder yet", e.name === "AbortError" ? "Did the browser say no to your folder? Then choose the two files below instead." : esc(e.message))); }
      show(`<p class="note">Looking for your game.</p>`); place = dir; folder(await U.filesIn(dir));
    };
    hookSave();
    $("none").onclick = () => { me.nosave = true; U.forgetSave(); keep(); go("old"); };
    const s = U.keptSave(); if (s) card(s, true);
  },
  old() {
    $("screen").innerHTML = ask(`Your old ${esc(game.name)}`, "The .nds or .zip you play now. Your HeartGold (USA) works too.") + `<p class="where">${U.findGame(me.app, `<i>${esc(game.name)}</i>`)}</p>` + picker + `<p class="note" id="note">It never leaves your device. It is only read.</p>`;
    hookPicker(); if (clean) fits(); else if (found) { $("screen").classList.add("checking"); check(found); }      // it came with the folder: only the bar is shown
  },
  done() {
    const s = me.nosave ? null : U.keptSave(), name = newName(game), N = esc(name), rows = U.recipe(me.app, N, s && {name: esc(s.name)}, !canFolder() || s?.name.endsWith(".dsv") ? "" : place ? "auto" : "choose");
    const button = k => k === "folder" ? (made ? `<button type="button" class="${me.sent.game ? "open" : "save"}" id="place" ${place ? "hidden" : ""}>CHOOSE THE FOLDER</button><div id="placed" role="status">${me.sent.folder ? say("ok", s ? "The game and your save are in place" : "The game is in place", `In the folder <i>${esc(me.sent.folder)}</i>. Checked.${s ? " A spare copy of your save is in <i>backup</i>." : ""}`) : ""}</div>` : `<button type="button" class="open" id="again">MAKE IT AGAIN</button>`)
      : k === "check" ? `<label class="save pick" for="two">CHOOSE BOTH FILES<input id="two" type="file" multiple></label><div id="placed" role="status">${me.sent.check ? say("ok", "Everything is right", "The same folder, the same name, and it is your save.") : ""}</div>` : k === "game" ? (made ? `<button type="button" class="${me.sent.game ? "open" : "save"}" data-give="game">SAVE THE GAME</button>` : `<button type="button" class="open" id="again">MAKE IT AGAIN</button>`) : `<button type="button" class="${me.sent.copy ? "open" : "save"}" data-give="copy">SAVE MY SAVE</button>`;
    const order = rows.map(r => r[3]).filter(Boolean), isDone = k => k === "folder" ? me.sent.folder : me.sent[k], waits = k => k === "game" && order.indexOf("copy") === 0 && !me.sent.copy;      // the save before the game where it is easily forgotten
    const see = s ? `<figure class="see"><figcaption>This is what you should see</figcaption>${game.release ? `<p>The title screen says <i>Council of the Sigma ${esc(game.release)}</i> in the corner. Then:</p>` : ""}<div class="frame"><b>CONTINUE</b><span>PLAYER</span><span>${esc(s.view.name)}</span><span>TIME</span><span>${U.playTime(s.view.minutes)}</span><span>BADGES</span><span>${s.view.badges}</span></div></figure>` : "";
    const there = me.app === "manic" && HERE === "iphone", play = see +
      (s ? `<details class="later lost"><summary>I do not see CONTINUE</summary><p>Your save is safe. <b>Do not choose NEW GAME and do not save.</b> Close the game.</p><p>${U.noContinue(me.app, N, s && {name: esc(s.name)})}</p><p>Still not there? Play your old game as before and tell us.</p></details>` : "") + `<div class="do"><button type="button" class="save" id="works">IT WORKS: I SEE MY GAME</button></div>`;
    me.device = me.app === "manic" || me.app === "delta" ? "iphone" : me.app === "other" ? "android" : me.app === "ds" ? "ds" : "computer";      // for extras()
    $("screen").innerHTML = ask(`${N} is ready`) + stepList(rows.map(([k, title, text, give]) => ({k, title, text, done: give ? isDone(give) : me.opened[k], button: give ? button(give) : k === "play" ? play : there ? files_(k) : next_(k)}))) +
      (me.device === "iphone" ? pretty(extras().filter(([k]) => k !== "skin" || me.app === "manic"), me.app) : "") +
      `<details class="later"><summary>Help</summary><ul><li><b>The old game:</b> keep it until you have saved once in the new one. Then you may delete it.</li><li><b>Cheats:</b> turn them off.</li><li><b>Somebody is missing?</b> New people appear when you leave a place and come back.</li></ul>` +
"" + `</details>`;
    hookSteps();
    for (const b of $("screen").querySelectorAll("[data-give]")) b.onclick = () => give(b.dataset.give, b.dataset.give === "game" ? made : b.dataset.give === "copy" ? new File([s.bytes], s.name, {type: "application/octet-stream"}) : ready[b.dataset.give]);
    fetchExtras();
    for (const b of $("screen").querySelectorAll('[data-give="game"]')) b.disabled = waits("game");
    if ($("place")) $("place").onclick = async () => {
      let dir; try { dir = await showDirectoryPicker({mode: "readwrite", id: "glory"}); } catch (e) { if (e.name !== "AbortError") $("placed").innerHTML = say("bad", "The browser said no", esc(e.message)); return; }
      putInPlace(dir);
    };
    if ($("place") && place && !me.sent.folder) putInPlace(place);               // the folder was chosen at the start: nothing more to ask
    if ($("two")) $("two").onchange = async ev => { const list = [...ev.target.files]; ev.target.value = ""; if (!list.length) return; const wrong = await U.together(list, name, s, game.patched_size); me.sent.check = wrong ? 0 : 1; keep(); if (wrong) $("placed").innerHTML = say("bad", "Not yet", wrong); else draw(true); };
    if ($("again")) $("again").onclick = () => { me.sent = {}; keep(); go("old"); };
    $("works").onclick = () => {
      U.forgetSave(); me.update = false; me.sent = {}; made = null; clean = null; keep();
      $("screen").innerHTML = ask(`Have fun in ${N}`, "Updated. Keep saving with SAVE in the game's menu.") + `<div class="go"><a class="save" href="../">HOME</a></div>`; $("path").hidden = true; $("back").hidden = true; scrollTo(0, 0); history.replaceState(null, "", "#game");
    };
  },
};
async function putInPlace(dir) {                                                 // the new game and the copy of the save into the player's folder, and read back
  const s = me.nosave ? null : U.keptSave(), no = text => { place = null; $("placed").innerHTML = say("bad", "Not finished", text); $("place").hidden = $("place").disabled = false; };
  $("place").disabled = true; $("placed").innerHTML = `<p class="note">Putting everything in <i>${esc(dir.name)}</i>. Wait here.</p>`;
  try {
    const r = await U.intoFolder(dir, made, s); if (!r.ok) return no(r.text);
    start({cmd: "hash", file: r.file, wantSha1: game.patched_sha1}, m => { if (m.sha1 !== game.patched_sha1) return no("The game did not arrive whole. Try again, or choose another folder."); me.sent.game = game.patched_sha1; me.sent.copy = 1; me.sent.folder = dir.name; keep(); draw(true); }, () => { }, html => { $("placed").innerHTML = html; $("place").disabled = false; });
  } catch (e) { no(e.name === "NotAllowedError" ? "The browser needs your yes to save there. Choose the folder again and say yes." : esc(e.message)); }
}
function card(s, kept = false) {                                                 // what is in the save, so the player sees it is the right one
  const v = s.view, hide = (() => { try { return localStorage.getItem("sigma-nospoil") || ""; } catch { return ""; } })();
  const mon = m => { const name = m.egg ? "Egg" : m.nick || (hide === "2" ? "Pokémon" : m.name || "Pokémon"); return `<li>${m.pic && !hide ? `<img src="../art/${encodeURIComponent(m.pic)}/ds-icon.png" alt="" width="32" height="32">` : ""}<span>${esc(name)}${m.level ? `<small>Lv ${m.level}</small>` : ""}</span></li>`; };
  const fresh = !v.badges && v.minutes < 10;
  show((s.older ? say("warn", "The newest part of this save is damaged", "This is the one before it. Save again in your old game, then choose the new file.") : "") +
    (fresh ? say("warn", "This looks like a brand new game", "Is it really your save?") : "") +
    `<div class="savecard"><h3>${esc(v.name)}</h3><p><b>${v.badges}</b> Badge${v.badges === 1 ? "" : "s"} <b>${U.playTime(v.minutes)}</b> played</p><ul>${v.team.map(mon).join("")}</ul></div>` +
    `<p class="ask">Is this where you are?</p><div class="go"><button type="button" class="primary" id="yes">YES, THAT IS ME</button><button type="button" id="no">NO</button></div>`);
  if (!$("yes")) return;
  $("screen").classList.add("asking");                                           // only the question stays
  $("yes").onclick = () => { me.nosave = false; U.keepSave(s); keep(); go("old"); };
  $("no").onclick = () => { U.forgetSave(); $("screen").classList.remove("asking"); show(say("warn", "Then this is an old save", "Open your old game, choose <i>CONTINUE</i>, then <i>SAVE</i> in the menu. Close it and get the file again. Only used save states? Load your newest one in the <i>old</i> game first, then save.")); };
  scrollTo(0, 0);
}
function folder(list) {                                                         // the folder of the emulator: the newest save with its game
  const f = U.findInFolder(list, game.old); found = f.game; clean = null;
  if (!$("dir") && !place) {                                                    // both files chosen on a computer
    if (f.save) return readFile(f.save);
    found = null; const nds = list.find(x => /\.nds$/i.test(x.name)), sav = list.find(x => /\.(sav|srm|dsv)$/i.test(x.name));
    if (sav) return readFile(sav);                                              // it says itself what is wrong with it
    show(say("bad", nds ? "That is the game alone" : "No save among these", nds ? "Your save lies beside it, with the same name and <i>.sav</i>. Choose both at once." : "Choose the game (<i>.nds</i>) and your save (<i>.sav</i>).")); $("out").scrollIntoView({block: "nearest"}); return;
  }
  const manic = list.some(x => /(^|\/)Datas\//.test(x.webkitRelativePath || "")), pc = !!place, no = (title, text) => { found = place = null; $("hand").open = true; show(say("bad", title, text)); $("out").scrollIntoView({block: "nearest"}); };
  if (f.save) return readFile(f.save);
  if (f.game) return no("We found your game, but no save", "Open it, choose <i>SAVE</i> in the game's menu, close it, and choose the folder again.");
  if (pc) return no(`No ${esc(game.name)} in there`, "Choose the folder where your <i>.nds</i> file is. Did you change the game yourself? Then we cannot update it.");
  return no(manic ? `No ${esc(game.name)} in there` : "That is not Manic EMU's folder", manic ? "Is the game stored in iCloud, or did you change its name? Choose the files one by one below." : "Choose <i>Browse</i>, <i>On My iPhone</i>, <i>Manic EMU</i>, then <i>Open</i>.");
}
let facts = null;
async function readFile(file) {
  show(""); const say_ = r => { show(say("bad", r.title, r.text)); $("out")?.scrollIntoView({block: "nearest"}); };
  if (/\.(nds|zip|7z|rar)$/i.test(file.name)) return say_(U.inspect(new Uint8Array(0), file.name));       // "That is the game": before reading 290 MB of it
  if (file.size > 2e6) return say_({title: "That is not a save", text: "It is far too big. A save state? Open your old game, choose SAVE in its menu, and get the file that ends in .sav, .srm or .dsv."});
  try {
    facts ||= await fetch("../lab/data.json").then(r => { if (!r.ok) throw 0; return r.json(); });
  } catch { return say_({title: "The page could not load", text: "Check your connection and choose the file again."}); }
  const bytes = new Uint8Array(await file.arrayBuffer()), r = U.inspect(bytes, file.name, facts);
  if (!r.ok) { U.forgetSave(); return say_(r); }
  const out = U.handBack(bytes, file.name, r.footer, me.app, newName(game));
  card({name: out.name, bytes: out.bytes, view: r.view, older: r.older});
}
function hookSave() {
  const drop = $("drop");
  const take = list => { place = null; if (both() && list.length) folder(list); else if (list[0]) readFile(list[0]); };
  $("sav").addEventListener("change", ev => { const list = [...ev.target.files]; ev.target.value = ""; take(list); });
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); e.stopPropagation(); drop.classList.remove("over"); take([...(e.dataTransfer?.files || [])]); });
}
function draw(still = false) {
  if (busy) rest();
  const want = location.hash.slice(1) || "game", step = allowed(want), list = steps(), at = list.indexOf(step);
  if (step !== want) history.replaceState(null, "", "#" + step);
  $("path").hidden = at < 0; $("path").innerHTML = list.map((s, i) => `<li class="${i < at ? "done" : i === at ? "now" : ""}" ${i === at ? 'aria-current="step"' : ""} aria-label="${s}"></li>`).join("");
  $("back").hidden = step === "game"; $("to-check").hidden = step === "check" || me.update; $("to-pictures").hidden = !["game", "check"].includes(step);
  $("screen").classList.remove("asking", "checking"); SCREENS[step]();
  if (still !== true) { scrollTo(0, 0); $("screen").querySelector("h2").focus({preventScroll: true}); }
}

$("back").onclick = () => { const list = steps(), i = list.indexOf(location.hash.slice(1)); if (i <= 0) { me.update = false; keep(); } go(i > 0 ? list[i - 1] : "game"); };
addEventListener("hashchange", () => draw());
addEventListener("dragover", e => e.preventDefault()); addEventListener("drop", e => e.preventDefault());
addEventListener("beforeunload", e => { if (busy || (made && !me.sent.game)) e.preventDefault(); });

if (typeof Worker !== "function" || typeof WebAssembly !== "object") $("screen").innerHTML = say("bad", "This browser is too old", "Use a new Chrome, Edge, Firefox or Safari.");
else fetch("patches/games.json", {cache: "no-cache"}).then(r => { if (!r.ok) throw 0; return r.json(); }).then(d => { doc = d; game = d.games.find(g => g.file && g.id === me.game) || null; draw(true); })
  .catch(() => { $("screen").innerHTML = say("warn", "The games are not here right now", "Come back in a little while."); });
