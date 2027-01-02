// The set-up: game, device, emulator, HeartGold, extras, play. "Already playing? Update" (#update) is its own road, in update.js: app, save, old game, recipe.
// One question at a time; each step is a #hash, so the phone's own Back works.
// The heavy work (checksums, zip, xdelta) is in patch-tool/worker.js, from the website of the English translation of Origin HeartGold
// (Apache License 2.0); changed there: a trimmed HeartGold is filled up again. Everything stays in the browser.
import * as U from "./update.js?v=9";
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
const mb = n => (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + " MB";
const REGION = {E: "the USA", P: "Europe", D: "Germany", F: "France", I: "Italy", S: "Spain", J: "Japan", K: "Korea"};
const LAUNCH_AT = Date.UTC(2026, 11, 25, 14, 0, 0);                            // 15:00 in Norway on 25 December 2026: until then MAKE counts down

// ---- what we recommend, and the extras each game has -----------------------------------------------------------------------------------------
const UA = navigator.userAgent, IPAD = /iPad/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const HERE = /iPhone|iPod/.test(UA) || IPAD ? "iphone" : /Android/.test(UA) ? "android" : "computer";
const DEVICES = {
  iphone: {name: "iPhone or iPad", app: "Manic EMU", about: "Free on the App Store.", store: "OPEN THE APP STORE", link: "https://apps.apple.com/app/id6743335790"},
  android: {name: "Android", app: "melonDS", about: "Free. On its official page, take the file that ends in .apk.", store: "OPEN THE DOWNLOAD PAGE", link: "https://github.com/rafaelvcaetano/melonDS-android/releases/latest"},
  ds: {name: "3DS or DS", app: "TWiLight Menu++", about: "Free. It needs a 3DS or DSi that can run homebrew; its guide shows how. On a DS you need a flashcard.", store: "OPEN ITS GUIDE", link: "https://wiki.ds-homebrew.com/twilightmenu/"},
  computer: {name: "Computer", app: "melonDS", about: "Free, for Windows, Mac and Linux.", store: "OPEN THE DOWNLOAD PAGE", link: "https://melonds.kuribo64.net/downloads.php"},
};
const EXTRAS = {glory: {
  skin: {on: ["iphone"], file: "Pokemon Glory.deltaskin", type: "application/octet-stream", img: "img/skin_glory.webp", name: "Controller skin", text: "For iPhones without a home button. In Glory’s colours."},
  cover: {on: ["iphone"], file: "Pokemon Glory cover.jpg", type: "image/jpeg", img: "img/cover_glory.webp", name: "Cover", text: "For the game in your library."},
  art: {on: ["android", "computer"], file: "Pokemon Glory art.zip", type: "application/zip", img: "img/cover_glory.webp", name: "Art folder", text: "Cover, logo, icon and background for Cocoon and ES-DE."},
}};
const extras = () => Object.entries(EXTRAS[game?.id] || {}).filter(([k, x]) => x.on.includes(me.device) && !(k === "skin" && IPAD));

// ---- state ------------------------------------------------------------------------------------------------------------------------------------
const STEPS = ["game", "device", "emulator", "heartgold", "extras", "play"], steps = () => me.update ? U.STEPS : STEPS;
let doc, game = null, clean = null, made = null, worker = null, busy = false, ready = {};      // clean = the file that passed: HeartGold, or (update) an older Glory; made = the finished File
let me = {}; try { me = JSON.parse(localStorage.getItem("sigma-setup")) || {}; } catch { }     // {game, device, update, app, nosave, skip: {skin: true}, sent: {game: sha1, skin: 1}, opened: {game: 1}}
me.skip ||= {}; me.sent ||= {}; me.opened ||= {};
const keep = () => { try { localStorage.setItem("sigma-setup", JSON.stringify(me)); } catch { } };
const go = step => { if (location.hash === "#" + step) draw(); else location.hash = step; };
const finished = () => made || (game && me.sent.game === game.patched_sha1);     // the browser may forget the page while the player is in the app
function allowed(step) {
  if (step === "check") return step;
  if (U.STEPS.includes(step)) return update(step);
  if (!STEPS.includes(step) || !game) return "game";
  if (step !== "game" && me.update) return update("update");
  me.update = false; if (clean?.old) clean = null;                               // the first-time road is made from HeartGold only
  if (step !== "game" && step !== "device" && !me.device) return "device";
  if (step === "extras" && !clean) return "heartgold";
  if (step === "play" && !finished()) return clean ? "extras" : "heartgold";
  return step;
}
const updatable = () => doc.games.filter(g => g.file && g.old?.length);
const updating = () => location.hash === "#old";                                      // the update road's own file picker (not "Check a file")
const canFolder = () => HERE === "computer" && typeof showDirectoryPicker === "function";        // Chrome and Edge: we put the files in place ourselves
const newName = g => g.release ? `${g.name} v${g.release}` : g.name;                 // a new name: the old game and its save are left alone. Manic EMU looks up covers by this name and skips a "v1.1"
const both = () => me.app === "computer";                                       // the game and its save lie side by side there: take them together
const folders = () => me.app === "manic" && HERE === "iphone" && "webkitdirectory" in document.createElement("input");      // iOS 18.4 and newer
let found = null;                                                               // the old game, when it came with the whole folder
function update(step) {                                                         // -> the step the update road can show
  if (!me.update) { me.update = true; me.sent = {}; me.opened = {}; me.nosave = false; made = null; clean = null; U.forgetSave(); }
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
  const wait = on => { if (!$("work")) return; $("work").hidden = !on; $("drop").classList.toggle("busy", on); $("rom").disabled = on; };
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
  show(ok + `<div class="go"><button type="button" class="primary" id="next">${updating() ? "MAKE " + esc(newName(game).toUpperCase()) : "CONTINUE"}</button></div>` + (updating() ? `<p class="note">Downloads ${mb(clean.old ? clean.old.patch_size : game.size)}.</p>` : ""));
  if ($("next")) { $("next").onclick = () => updating() ? make() : go(game && me.device ? "extras" : "game"); $("next").focus({preventScroll: true}); $("next").scrollIntoView({block: "nearest"}); }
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
// from Files, where one tap starts the emulator. The cover does go through the share sheet: Save Image puts it in Photos.
const share = (key, f) => key === "cover" && HERE === "iphone" && !!navigator.canShare?.({files: [f]});
function fetchExtras() {                                                        // fetched before the tap: the phone only accepts a share right after it
  for (const [k, x] of extras()) if (!me.skip[k] && !(k in ready)) {
    ready[k] = undefined;                                                       // on its way; null = could not be fetched
    fetch("extras/" + encodeURIComponent(x.file)).then(r => { if (!r.ok) throw 0; return r.blob(); }).then(b => { ready[k] = new File([b], x.file, {type: x.type}); }, () => { ready[k] = null; })
      .then(() => { if (location.hash === "#play" && !busy) draw(true); });
  }
}
async function give(key, f) {
  if (share(key, f)) { try { await navigator.share({files: [f]}); } catch (e) { if (e.name === "AbortError") return; save(f); } } else save(f);
  me.sent[key] = key === "game" ? game.patched_sha1 : 1; keep(); draw(true);
}
function save(f) { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); }

// ---- the screens ------------------------------------------------------------------------------------------------------------------------------
const ask = (title, lead = "") => `<h2 tabindex="-1">${title}</h2>${lead ? `<p class="lead">${lead}</p>` : ""}`;
const picker = `<label class="drop" id="drop" for="rom"><b>Choose the file</b><span>.nds or .zip</span><input id="rom" type="file" accept=".nds,.zip,application/zip,application/octet-stream" aria-describedby="note"></label>
  <div class="work" id="work" hidden><span>Checking your file</span><progress id="bar" max="100"></progress></div><div id="out" role="status"></div>`;
function hookPicker() {
  const drop = $("drop"); let depth = 0;
  $("rom").addEventListener("change", ev => { const f = ev.target.files[0]; if (f) check(f); ev.target.value = ""; });
  drop.addEventListener("dragenter", e => { e.preventDefault(); depth++; if (!busy) drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; drop.classList.remove("over"); } });
  drop.addEventListener("drop", e => { e.preventDefault(); e.stopPropagation(); depth = 0; drop.classList.remove("over"); const f = e.dataTransfer?.files?.[0]; if (f) check(f); });
}
const SAFE = `<p class="safe"><b>Your save is safe.</b> We only make copies. Nothing you have is changed or deleted.</p>`;
const SCREENS = {
  game() {
    const news = updatable().length > 0, again = `<div class="go"><button type="button" id="other" class="${news ? "primary" : ""}">ALREADY PLAYING? UPDATE</button></div>`;      // when there is a new version, that is what most people come for
    $("screen").innerHTML = ask("Choose your game") + (news && updatable()[0].news ? `<div class="first"><b>${esc(updatable()[0].news.title)}</b><p>${esc(updatable()[0].news.text)}</p><p><a href="notes.html">Read everything that changed</a></p></div>` : "") + (news ? again : "") + `<div class="covers">` + doc.games.map(g => `<button type="button" class="cover" data-id="${esc(g.id)}" ${g.file ? "" : "disabled"} aria-label="${esc(g.name)}${g.file ? "" : ", coming soon"}"><img src="img/cover_${esc(g.id)}.webp?v=3" width="560" height="620" alt=""><span>${g.file ? "GET " + esc(g.name.split(" ").pop().toUpperCase()) + (g.release ? " " + esc(g.release) : "") : "COMING SOON"}</span></button>`).join("") + `</div>` + (news ? "" : again);
    $("other").onclick = () => { me.update = false; go("update"); };
    for (const b of $("screen").querySelectorAll(".cover:not([disabled])")) b.onclick = () => {
      me.update = false;
      const g = doc.games.find(x => x.id === b.dataset.id); if (g !== game) { made = null; ready = {}; } game = g; me.game = g.id; keep();
      if (!g.old?.length) return go("device");
      $("screen").innerHTML = ask(`Have you played ${esc(g.name)} before?`, "Then your save must come with you. We help you with that.") + `<div class="go"><button type="button" class="primary" id="been">YES: UPDATE AND KEEP MY SAVE</button><button type="button" id="new">NO, I AM NEW</button></div>`;
      $("been").onclick = () => go("update"); $("new").onclick = () => go("device"); scrollTo(0, 0); $("screen").querySelector("h2").focus({preventScroll: true});
    };
  },
  device() {
    $("screen").innerHTML = ask("Where will you play?") + `<div class="rows">` + Object.entries(DEVICES).map(([k, d]) => `<button type="button" class="row ${k === HERE ? "here" : ""}" data-id="${k}">${d.name}${k === HERE ? "<small>THIS DEVICE</small>" : ""}</button>`).join("") + `</div>`;
    for (const b of $("screen").querySelectorAll(".row")) b.onclick = () => { me.device = b.dataset.id; keep(); go("emulator"); };
  },
  emulator() {
    const d = DEVICES[me.device], sd = me.device === "ds";
    $("screen").innerHTML = ask(`Get ${d.app}`, d.about) + `<div class="go"><a class="save" href="${d.link}" target="_blank" rel="noopener">${d.store}</a><button type="button" id="next">I HAVE IT</button></div>` +
      (sd ? `<p class="tip">Do the rest on a computer, with the SD card in it.</p>` : me.device !== HERE && me.device !== "computer" ? `<p class="tip">Easiest: open this page on your ${me.device === "iphone" ? "iPhone" : "Android device"} and do it all there.</p>` : HERE === "iphone" ? `<p class="tip">Did you come from Discord or another app? Open this page in Safari first.</p>` : "");
    $("next").onclick = () => go("heartgold");
  },
  heartgold() {
    $("screen").innerHTML = ask("Your HeartGold", "The USA version, from your own cartridge.") + picker + `<p class="note" id="note">It never leaves your device. The game is made right here.</p>` + (updatable().some(g => g.id === game.id) ? `<p class="tip">Already playing ${esc(game.name)}? Do not make it here. <a href="#update">UPDATE</a> keeps your save.</p>` : "");
    hookPicker(); if (clean) fits();
  },
  check() {
    $("screen").innerHTML = ask("Check a file", "Clean HeartGold? Newest version? Damaged? Find out.") + picker + `<p class="note" id="note">It never leaves your device.</p>`; hookPicker();
  },
  extras() {
    const list = extras();
    $("screen").innerHTML = (list.length ? ask("Want these too?", "Tap one to leave it out.") : ask("Ready to make it")) + `<div class="rows">` + list.map(([k, x]) => `<label class="extra"><img src="${x.img}" alt=""><span><b>${x.name}</b><span>${x.text}</span></span><input type="checkbox" data-id="${k}" ${me.skip[k] ? "" : "checked"} aria-label="${x.name}"></label>`).join("") + `</div>
      <div class="go"><button type="button" class="primary" id="make"></button></div><p class="note">Downloads ${mb(game.size)}. The game takes ${mb(game.patched_size)}.</p><div id="out" role="status"></div>`;
    for (const i of $("screen").querySelectorAll("input")) i.onchange = () => { if (i.checked) delete me.skip[i.dataset.id]; else me.skip[i.dataset.id] = true; keep(); };
    $("make").onclick = make; tick();
  },
  play() {
    const phone = me.device === "iphone", there = phone && HERE === "iphone", G = esc(game.name), last = G.split(" ").pop(), todo = [];
    const files = k => there ? `<a class="${me.sent[k] && !me.opened[k] ? "save" : "open"}" href="shareddocuments://" data-open="${k}">OPEN FILES</a>` : "";
    const done = k => there && ["game", "skin"].includes(k) ? me.opened[k] : me.sent[k], tone = k => me.sent[k] ? "open" : "save";    // on the iPhone a file is in place when Files was opened after it
    const got = made ? `<button type="button" class="${tone("game")}" data-give="game" aria-label="Save the game">SAVE IT</button>${files("game")}` : `${files("game")}<button type="button" id="again">MAKE IT AGAIN</button>`;
    const extra = k => ready[k] === null ? `<a class="save" href="extras/${encodeURIComponent(EXTRAS[game.id][k].file)}" download>SAVE IT</a>` : `<button type="button" class="${tone(k)}" data-give="${k}" ${ready[k] ? "" : "disabled"} aria-label="Save: ${EXTRAS[game.id][k].name}">SAVE IT</button>`;
    const wants = k => extras().some(([x]) => x === k) && !me.skip[k];
    if (phone) {
      // Manic EMU keeps game and save under the file name (read in its source): a second game with the same name would share them with the old one
      const had = updatable().some(g => g.id === game.id) ? `Is <i>${G}</i> already in Manic EMU? Then stop here and use <a href="#update">UPDATE</a>. ` : "";
      todo.push(["game", "Put the game in Manic EMU", had + (there ? `Save it and tap <i>Download</i>. Then open <i>Files</i> and tap the game under <i>Recents</i>.` : "Save it and send it to your iPhone with AirDrop or iCloud Drive. There, tap it in <i>Files</i>."), got]);
      if (wants("skin")) todo.push(["skin", "Put on the skin", `Same way: save it, then tap it in <i>Files</i>. Choose <i>View</i>, and tap the ${last} skin under <i>Portrait</i> and <i>Landscape</i>.`, extra("skin") + files("skin")]);
      if (wants("cover")) todo.push(["cover", "Set the cover", there ? "Choose <i>Save Image</i>. In Manic EMU, hold the game, tap <i>Edit Cover</i>, then <i>Cover</i> and <i>Photos</i>." : "In Manic EMU, hold the game, tap <i>Edit Cover</i>, then <i>Cover</i>, and choose the picture.", extra("cover")]);
    } else {
      todo.push(["game", me.device === "android" ? "Put the game in your DS folder" : me.device === "ds" ? "Put the game on the SD card" : "Save the game", me.device === "android" ? "Save it, then move it to the folder with your DS games. melonDS asks for that folder the first time." : me.device === "ds" ? "Save it, then copy it to the folder <i>roms/nds</i> on the SD card. Start it from TWiLight Menu++. Turn cheats off." : "In melonDS, choose <i>File</i>, then <i>Open ROM</i>.", got]);
      if (wants("art")) todo.push(["art", "Add the art", `Unzip it where your front end keeps <i>downloaded_media</i>. The game must be called <i>${G}.nds</i>, or the pictures will not find it.`, extra("art")]);
    }
    const next = todo.findIndex(([k]) => !done(k));
    $("screen").innerHTML = ask(next < 0 ? `Have fun in ${G}` : `${G} is ready`, next < 0 ? "That was everything." : (game.release ? `The newest version, ${esc(game.release)}. ` : "") + (made ? "Every byte is checked." : "")) + `<ol class="todo">` +
      todo.map(([k, title, text, button], i) => `<li class="${done(k) ? "done" : i === next ? "now" : ""}"><b>${title}</b><p>${text}</p><div class="do">${button}</div></li>`).join("") + `</ol>
      ${me.device === "ds" ? `<p class="tip"><b>Your progress is its own file:</b> <i>${G}.sav</i>, in the folder <i>saves</i> beside the game (on a flashcard: right beside it). It belongs to the game with the same name. Copy it to your computer now and then.</p>` : ""}${me.device === "computer" ? `<p class="tip"><b>Your progress is its own file:</b> <i>${G}.sav</i>, beside the game, made the first time you save. Keep the two together, and copy it somewhere safe now and then.</p>` : ""}<p class="tip">Save with <i>SAVE</i> in the game's own menu. Save states do not work in a new version. Keep your HeartGold file.</p>
      ${phone ? `<details class="later"><summary>Did another app open?</summary><p>In Manic EMU, tap <i>Import</i>, then <i>Files</i>, and choose the game there.</p></details>` : ""}
      <details class="later"><summary>When a new version comes</summary><p>The game cannot update itself. Come back here and choose <i>Already playing? Update</i>: it takes a minute and your save goes with you.</p></details>`;
    for (const b of $("screen").querySelectorAll("[data-give]")) b.onclick = () => give(b.dataset.give, b.dataset.give === "game" ? made : ready[b.dataset.give]);
    for (const a of $("screen").querySelectorAll("[data-open]")) a.onclick = () => { if (!me.sent[a.dataset.open]) return; me.opened[a.dataset.open] = 1; keep(); setTimeout(() => draw(true), 500); };
    if ($("again")) $("again").onclick = () => { me.sent = {}; me.opened = {}; keep(); go(clean ? "extras" : "heartgold"); };
    fetchExtras();
  },

  // ---- the update road ---------------------------------------------------------------------------------------------------------------------
  update() {
    if (!game) { $("screen").innerHTML = ask("No new version yet", "What you made on this page is the newest. Come back when we say there is a new one."); return; }
    $("screen").innerHTML = ask(`Update to ${esc(newName(game))}`) + SAFE +
      `<div class="first"><b>First: save inside the game</b><p>Open your old game and choose <i>SAVE</i> in its menu. Wait until it says it has saved.</p><p><b>Never load an old save state in the new version.</b> It freezes.</p></div>` +
      `<h3>Which app do you play in?</h3><div class="rows">` + Object.entries(U.APPS).map(([k, d]) => `<button type="button" class="row ${k === me.app ? "here" : ""}" data-id="${k}">${d.name}<small>${d.about.toUpperCase()}</small></button>`).join("") + `</div>` +
      (HERE === "iphone" ? `<p class="tip">Did you come from Discord or another app? Open this page in Safari first.</p>` : "");
    for (const b of $("screen").querySelectorAll(".row")) b.onclick = () => { if (me.app !== b.dataset.id) { me.app = b.dataset.id; me.sent = {}; U.forgetSave(); made = null; } keep(); go("save"); };
  },
  save() {
    const phone = me.app === "manic" || me.app === "delta";
    const byHand = `<ol class="how-to">` + U.getSave(me.app, `<i>${esc(game.name)}</i>`).map(t => `<li><span>${t}</span></li>`).join("") + `</ol>` +
      (phone && HERE !== "iphone" ? `<p class="tip">Easiest: do all of this on your iPhone.</p>` : "") +
      `<label class="drop" id="drop" for="sav"><b>${both() ? "Choose the game and your save" : "Choose your save"}</b><span>${both() ? ".nds and .sav, both at once" : ".sav, .srm or .dsv"}</span><input id="sav" type="file" ${both() ? "multiple" : ""} aria-describedby="note"></label>`;
    const later = `<details class="later"><summary>I only used save states</summary><p>Open your <i>old</i> game, load your newest state there, then choose <i>SAVE</i> in the game's menu. Now you have a save.</p></details>`;
    const stuck = `<details class="later"><summary>I cannot get the file out</summary><p>${me.app === "manic" ? "In <i>Files</i>: <i>On My iPhone</i>, <i>Manic EMU</i>, <i>3DS</i>, <i>sdmc</i>, <i>saves</i>, <i>nds</i>. The save has the game's name." : both() ? "No <i>.sav</i> beside the game? In melonDS, <i>Config</i>, <i>Path settings</i> shows where the saves go. DeSmuME keeps a <i>.dsv</i> in its <i>Battery</i> folder. Do not delete anything, and ask us." : "Ask us. Do not delete anything."}</p></details>`;
    const note = `<p class="note" id="note">It never leaves your device.</p><div id="out" role="status"></div>`;
    $("screen").innerHTML = (folders() ? ask("Show us your games", "We find your game and your save, and make the new ones.") + `<ol class="how-to"><li><span>Close the game. Tap <i>Choose the folder</i> here.</span></li><li><span>Tap <i>Browse</i> at the bottom, then <i>On My iPhone</i>.</span></li><li><span>Tap the folder <i>Manic EMU</i>, then <i>Open</i>.</span></li></ol>
      <label class="drop" id="folder" for="dir"><b>Choose the folder</b><span>Manic EMU</span><input id="dir" type="file" webkitdirectory multiple aria-describedby="note"></label>${note}${later}<details class="later" id="hand"><summary>Choose the files one by one instead</summary>${byHand}</details>`
      : ask("Your save", "So we can check it and hand you a copy for the new game.") + SAFE + byHand + note + later + stuck) +
      `<div class="go"><button type="button" class="quiet" id="none">SKIP: I HAVE NO SAVE</button></div>`;
    if ($("dir")) $("dir").onchange = ev => { const list = [...ev.target.files]; ev.target.value = ""; if (list.length) folder(list); };
    hookSave();
    $("none").onclick = () => { me.nosave = true; U.forgetSave(); keep(); go("old"); };
    const s = U.keptSave(); if (s) card(s, true);
  },
  old() {
    $("screen").innerHTML = ask(`Your old ${esc(game.name)}`, "The .nds or .zip you play now. Your HeartGold (USA) works too.") + `<p class="where">${U.findGame(me.app, `<i>${esc(game.name)}</i>`)}</p>` + picker + `<p class="note" id="note">It never leaves your device. It is only read.</p>`;
    hookPicker(); if (clean) fits(); else if (found) check(found);
  },
  done() {
    const s = me.nosave ? null : U.keptSave(), name = newName(game), N = esc(name), rows = U.recipe(me.app, N, s && {name: esc(s.name)}, canFolder() && !s?.name.endsWith(".dsv"));
    const button = k => k === "folder" ? (made ? `<button type="button" class="${me.sent.game ? "open" : "save"}" id="place">CHOOSE THE FOLDER</button><div id="placed" role="status">${me.sent.folder ? say("ok", s ? "The game and your save are in place" : "The game is in place", `In the folder <i>${esc(me.sent.folder)}</i>. Checked.${s ? " A spare copy of your save is in <i>backup</i>." : ""}`) : ""}</div>` : `<button type="button" class="open" id="again">MAKE IT AGAIN</button>`)
      : k === "check" ? `<label class="save pick" for="two">CHOOSE BOTH FILES<input id="two" type="file" multiple></label><div id="placed" role="status">${me.sent.check ? say("ok", "Everything is right", "The same folder, the same name, and it is your save.") : ""}</div>` : k === "game" ? (made ? `<button type="button" class="${me.sent.game ? "open" : "save"}" data-give="game">SAVE THE GAME</button>` : `<button type="button" class="open" id="again">MAKE IT AGAIN</button>`) : `<button type="button" class="${me.sent.copy ? "open" : "save"}" data-give="copy">SAVE MY SAVE</button>`;
    const order = rows.map(r => r[3]).filter(Boolean), isDone = k => k === "folder" ? me.sent.folder : me.sent[k], next = order.find(k => !isDone(k)) || "", waits = k => k === "game" && order.indexOf("copy") === 0 && !me.sent.copy;      // the save before the game where it is easily forgotten
    const see = s ? `<figure class="see"><figcaption>This is what you should see</figcaption>${game.release ? `<p>The title screen says <i>Council of the Sigma ${esc(game.release)}</i> in the corner. Then:</p>` : ""}<div class="frame"><b>CONTINUE</b><span>PLAYER</span><span>${esc(s.view.name)}</span><span>TIME</span><span>${U.playTime(s.view.minutes)}</span><span>BADGES</span><span>${s.view.badges}</span></div></figure>` : "";
    $("screen").innerHTML = ask(`${N} is ready`, "Do these in order.") + SAFE + `<ol class="todo">` +
      rows.map(([k, title, text, give]) => `<li class="${give && isDone(give) ? "done" : k === next ? "now" : ""}"><b>${title}</b><p>${text}</p>${give ? `<div class="do">${button(give)}</div>` : ""}</li>`).join("") + `</ol>` + see +
      (s ? `<div class="lost"><b>No CONTINUE?</b><p>Your save is safe. <b>Do not choose NEW GAME and do not save.</b> Close the game.</p><p>${U.noContinue(me.app, N, s && {name: esc(s.name)})}</p><p>Still not there? Play your old game as before and tell us.</p></div>` : "") +
      `<details class="later"><summary>After the update</summary><ul><li>Always choose <i>CONTINUE</i> and save with <i>SAVE</i> in the game.</li><li>New people appear when you leave a place and come back.</li><li>If a place in Ulriken stands empty, walk out and in again.</li><li>Cheats? Turn them off.</li><li>Keep the old game until you have saved once in the new one. Then you may delete it.</li></ul></details>` +
      (me.app === "manic" || me.app === "delta" ? `<details class="later"><summary>Cover${me.app === "manic" ? " and skin" : ""} again?</summary><div class="do">${Object.entries(EXTRAS[game.id] || {}).filter(([k, x]) => k === "cover" || (k === "skin" && me.app === "manic" && !IPAD)).map(([k, x]) => `<a class="open" href="extras/${encodeURIComponent(x.file)}" download>${x.name.toUpperCase()}</a>`).join("")}</div></details>` : "") +
      `<div class="go"><button type="button" class="${next ? "" : "primary"}" id="works">IT WORKS: I SEE MY GAME</button></div>`;
    for (const b of $("screen").querySelectorAll("[data-give]")) b.onclick = () => give(b.dataset.give, b.dataset.give === "game" ? made : new File([s.bytes], s.name, {type: "application/octet-stream"}));
    for (const b of $("screen").querySelectorAll('[data-give="game"]')) b.disabled = waits("game");
    if ($("place")) $("place").onclick = async () => {
      let dir; try { dir = await showDirectoryPicker({mode: "readwrite", id: "glory"}); } catch (e) { if (e.name !== "AbortError") $("placed").innerHTML = say("bad", "The browser said no", esc(e.message)); return; }
      $("place").disabled = true; $("placed").innerHTML = `<p class="note">Writing 285 MB. Wait here.</p>`;
      const no = text => { $("placed").innerHTML = say("bad", "Not finished", text); $("place").disabled = false; };
      try {
        const r = await U.intoFolder(dir, made, s); if (!r.ok) return no(r.text);
        start({cmd: "hash", file: r.file, wantSha1: game.patched_sha1}, m => { if (m.sha1 !== game.patched_sha1) return no("The game did not arrive whole. Try again, or choose another folder."); me.sent.game = game.patched_sha1; me.sent.copy = 1; me.sent.folder = dir.name; keep(); draw(true); }, () => { }, html => { $("placed").innerHTML = html; $("place").disabled = false; });
      } catch (e) { no(e.name === "NotAllowedError" ? "The browser needs your yes to write there. Choose the folder again and say yes." : esc(e.message)); }
    };
    if ($("two")) $("two").onchange = async ev => { const list = [...ev.target.files]; ev.target.value = ""; if (!list.length) return; const wrong = await U.together(list, name, s, game.patched_size); me.sent.check = wrong ? 0 : 1; keep(); if (wrong) $("placed").innerHTML = say("bad", "Not yet", wrong); else draw(true); };
    if ($("again")) $("again").onclick = () => { me.sent = {}; keep(); go("old"); };
    $("works").onclick = () => {
      U.forgetSave(); me.update = false; me.sent = {}; made = null; clean = null; keep();
      $("screen").innerHTML = ask(`Have fun in ${N}`, "Updated. Keep saving with SAVE in the game's menu.") + `<div class="go"><a class="save" href="../">HOME</a></div>`; $("path").hidden = true; $("back").hidden = true; scrollTo(0, 0); history.replaceState(null, "", "#game");
    };
  },
};
function card(s, kept = false) {                                                 // what is in the save, so the player sees it is the right one
  const v = s.view, hide = (() => { try { return localStorage.getItem("sigma-nospoil") || ""; } catch { return ""; } })();
  const mon = m => { const name = m.egg ? "Egg" : m.nick || (hide === "2" ? "Pokémon" : m.name || "Pokémon"); return `<li>${m.pic && !hide ? `<img src="../art/${encodeURIComponent(m.pic)}/ds-icon.png" alt="" width="32" height="32">` : ""}<span>${esc(name)}${m.level ? `<small>Lv ${m.level}</small>` : ""}</span></li>`; };
  const fresh = !v.badges && v.minutes < 10;
  show((s.older ? say("warn", "The newest part of this save is damaged", "This is the one before it. Save again in your old game, then choose the new file.") : "") +
    (fresh ? say("warn", "This looks like a brand new game", "Is it really your save?") : "") +
    `<div class="savecard"><h3>${esc(v.name)}</h3><p><b>${v.badges}</b> Badge${v.badges === 1 ? "" : "s"} <b>${U.playTime(v.minutes)}</b> played</p><ul>${v.team.map(mon).join("")}</ul></div>` +
    `<p class="ask">Is this where you are?</p><div class="go"><button type="button" class="primary" id="yes">YES, THAT IS ME</button><button type="button" id="no">NO</button></div>`);
  if (!$("yes")) return;
  $("yes").onclick = () => { me.nosave = false; U.keepSave(s); keep(); go("old"); };
  $("no").onclick = () => { U.forgetSave(); show(say("warn", "Then this is an old save", "Open your old game, choose <i>CONTINUE</i>, then <i>SAVE</i> in the menu. Close it and get the file again. Only used save states? Load your newest one in the <i>old</i> game first, then save.")); };
  if (!kept) $("yes").scrollIntoView({block: "nearest"});
}
function folder(list) {                                                         // the folder of the emulator: the newest save with its game
  const f = U.findInFolder(list, game.old); found = f.game; clean = null;
  if (!$("hand")) {                                                             // both files chosen on a computer
    if (f.save) return readFile(f.save);
    found = null; const nds = list.find(x => /\.nds$/i.test(x.name)), sav = list.find(x => /\.(sav|srm|dsv)$/i.test(x.name));
    if (sav) return readFile(sav);                                              // it says itself what is wrong with it
    show(say("bad", nds ? "That is the game alone" : "No save among these", nds ? "Your save lies beside it, with the same name and <i>.sav</i>. Choose both at once." : "Choose the game (<i>.nds</i>) and your save (<i>.sav</i>).")); $("out").scrollIntoView({block: "nearest"}); return;
  }
  const manic = list.some(x => /(^|\/)Datas\//.test(x.webkitRelativePath || "")), no = (title, text) => { found = null; $("hand").open = true; show(say("bad", title, text)); $("out").scrollIntoView({block: "nearest"}); };
  if (f.save) return readFile(f.save);
  if (f.game) return no("We found your game, but no save", "Open it, choose <i>SAVE</i> in the game's menu, close it, and choose the folder again.");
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
  const take = list => { if (both() && list.length) folder(list); else if (list[0]) readFile(list[0]); };
  $("sav").addEventListener("change", ev => { const list = [...ev.target.files]; ev.target.value = ""; take(list); });
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => { e.preventDefault(); e.stopPropagation(); drop.classList.remove("over"); take([...(e.dataTransfer?.files || [])]); });
}
function tick() {                                                               // MAKE opens at the launch, by itself
  const b = $("make"); if (!b) return;
  const left = Math.max(0, Math.ceil((LAUNCH_AT - Date.now()) / 1000)); b.disabled = !!left;
  b.textContent = left ? "OPENS IN " + [left / 3600, left / 60 % 60, left % 60].map(n => String(Math.floor(n)).padStart(2, "0")).join(":") : "MAKE " + game.name.toUpperCase();
  if (left) setTimeout(tick, 250);
}
function draw(still = false) {
  if (busy) rest();
  const want = location.hash.slice(1) || "game", step = allowed(want), list = steps(), at = list.indexOf(step);
  if (step !== want) history.replaceState(null, "", "#" + step);
  $("path").hidden = at < 0; $("path").innerHTML = list.map((s, i) => `<li class="${i < at ? "done" : i === at ? "now" : ""}" ${i === at ? 'aria-current="step"' : ""} aria-label="${s}"></li>`).join("");
  $("back").hidden = step === "game"; $("to-check").hidden = step === "check" || me.update;
  SCREENS[step]();
  if (still !== true) { scrollTo(0, 0); $("screen").querySelector("h2").focus({preventScroll: true}); }
}

$("back").onclick = () => { const list = steps(), i = list.indexOf(location.hash.slice(1)); if (i <= 0) { me.update = false; keep(); } go(i > 0 ? list[i - 1] : "game"); };
addEventListener("hashchange", () => draw());
addEventListener("dragover", e => e.preventDefault()); addEventListener("drop", e => e.preventDefault());
addEventListener("beforeunload", e => { if (busy || (made && !me.sent.game)) e.preventDefault(); });

if (typeof Worker !== "function" || typeof WebAssembly !== "object") $("screen").innerHTML = say("bad", "This browser is too old", "Use a new Chrome, Edge, Firefox or Safari.");
else fetch("patches/games.json", {cache: "no-cache"}).then(r => { if (!r.ok) throw 0; return r.json(); }).then(d => { doc = d; game = d.games.find(g => g.file && g.id === me.game) || null; draw(true); })
  .catch(() => { $("screen").innerHTML = say("warn", "The games are not here right now", "Come back in a little while."); });
