// The set-up: game, device, emulator, HeartGold, extras, play; "Already playing? Update" (#update) skips the emulator and the extras. One question at a time; each step is a #hash, so the phone's own Back works.
// The heavy work (checksums, zip, xdelta) is in patch-tool/worker.js, from the website of the English translation of Origin HeartGold
// (Apache License 2.0); changed there: a trimmed HeartGold is filled up again. Everything stays in the browser.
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
  computer: {name: "Computer", app: "melonDS", about: "Free, for Windows, Mac and Linux.", store: "OPEN THE DOWNLOAD PAGE", link: "https://melonds.kuribo64.net/downloads.php"},
};
const EXTRAS = {glory: {
  skin: {on: ["iphone"], file: "Pokemon Glory.deltaskin", type: "application/octet-stream", img: "img/skin_glory.webp", name: "Controller skin", text: "For iPhones without a home button. In Glory’s colours."},
  cover: {on: ["iphone"], file: "Pokemon Glory cover.jpg", type: "image/jpeg", img: "img/cover_glory.webp", name: "Cover", text: "For the game in your library."},
  art: {on: ["android", "computer"], file: "Pokemon Glory art.zip", type: "application/zip", img: "img/cover_glory.webp", name: "Art folder", text: "Cover, logo, icon and background for Cocoon and ES-DE."},
}};
const extras = () => me.update ? [] : Object.entries(EXTRAS[game?.id] || {}).filter(([k, x]) => x.on.includes(me.device) && !(k === "skin" && IPAD));

// ---- state ------------------------------------------------------------------------------------------------------------------------------------
const STEPS = ["game", "device", "emulator", "heartgold", "extras", "play"], steps = () => me.update ? STEPS.filter(s => s !== "emulator") : STEPS;
let doc, game = null, clean = null, made = null, worker = null, busy = false, ready = {};      // clean = the HeartGold that passed; made = the finished File
let me = {}; try { me = JSON.parse(localStorage.getItem("sigma-setup")) || {}; } catch { }     // {game, device, update, skip: {skin: true}, sent: {game: sha1, skin: 1}, opened: {game: 1}}
me.skip ||= {}; me.sent ||= {}; me.opened ||= {};
const keep = () => { try { localStorage.setItem("sigma-setup", JSON.stringify(me)); } catch { } };
const go = step => { if (location.hash === "#" + step) draw(); else location.hash = step; };
const finished = () => made || (game && me.sent.game === game.patched_sha1);     // the browser may forget the page while the player is in the app
function allowed(step) {
  if (step === "check") return step;
  if (step === "update") return update();
  if (!STEPS.includes(step) || !game) return "game";
  if (step !== "game" && step !== "device" && !me.device) return "device";
  if (step === "extras" && !clean) return "heartgold";
  if (step === "play" && !finished()) return clean ? "extras" : "heartgold";
  return step === "emulator" && me.update ? "heartgold" : step;
}
function update() {                                                             // -> the first step an update needs; with two games out it asks which
  const out = doc.games.filter(g => g.file); me.update = true; me.sent = {}; me.opened = {}; made = null;
  if (out.length === 1) { game = out[0]; me.game = game.id; }
  keep(); return out.length > 1 ? "game" : me.device ? "heartgold" : "device";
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
  if (/\.(sav|dsv|srm|dst|state|xdelta)$/i.test(file.name)) return show(say("bad", /xdelta$/i.test(file.name) ? "That is a patch" : "That is a save file", "Choose the game itself: the .nds file."));
  const wait = on => { if (!$("work")) return; $("work").hidden = !on; $("drop").classList.toggle("busy", on); $("rom").disabled = on; };
  show(""); wait(true);
  start({cmd: "hash", file, preferCrc: doc.base.crc32, padTo: doc.base.size, padCode: "IPKE", wantSha1: doc.base.sha1}, m => {
    wait(false);
    if (m.sha1 !== doc.base.sha1) return show(identify(m));
    clean = {blob: m.source || file, trimmed: !!m.trimmed}; fits();
  }, (m, p) => { if ($("bar")) $("bar").value = p; }, html => { wait(false); show(html); });
}
function fits() {
  show(say("ok", "Your HeartGold is right", clean.trimmed ? "The empty end was cut off. We filled it up again." : "Clean and complete.") + `<div class="go"><button type="button" class="primary" id="next">CONTINUE</button></div>`);
  if ($("next")) { $("next").onclick = () => go(game && me.device ? "extras" : "game"); $("next").focus({preventScroll: true}); $("next").scrollIntoView({block: "nearest"}); }
}
function make() {
  const g = game;
  $("screen").innerHTML = `<h2 tabindex="-1">Making ${esc(g.name)}</h2><div class="bigwork"><img src="img/cover_${esc(g.id)}.webp" alt="" width="190" height="210"><span id="label">Starting</span><progress id="bar" max="100"></progress><button type="button" id="cancel">CANCEL</button></div>`;
  $("back").hidden = true; scrollTo(0, 0); $("screen").querySelector("h2").focus({preventScroll: true});
  $("cancel").onclick = () => { rest(); draw(); };
  start({cmd: "patch", source: clean.blob, patchUrl: new URL("patches/" + encodeURIComponent(g.file), location.href).href, patchSize: g.size, expectSha1: g.patched_sha1}, m => {
    if (!m.verified) { draw(); return show(say("bad", "The finished game is not right", "Do not play this one. Try again, and tell us if it happens again.", "SHA-1 " + m.sha1)); }
    made = new File([m.blob], g.name + ".nds", {type: "application/octet-stream"}); me.sent = {}; me.opened = {}; keep(); go("play");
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
const SCREENS = {
  game() {
    const which = me.update && doc.games.filter(g => g.file).length > 1;
    $("screen").innerHTML = ask(which ? "Which one will you update?" : "Choose your game") + `<div class="covers">` + doc.games.map(g => `<button type="button" class="cover" data-id="${esc(g.id)}" ${g.file ? "" : "disabled"} aria-label="${esc(g.name)}${g.file ? "" : ", coming soon"}"><img src="img/cover_${esc(g.id)}.webp?v=2" width="560" height="620" alt=""><span>${g.file ? "GET " + esc(g.name.split(" ").pop().toUpperCase()) : "COMING SOON"}</span></button>`).join("") + `</div><div class="go"><button type="button" id="other">${which ? "FIRST TIME? START HERE" : "ALREADY PLAYING? UPDATE"}</button></div>`;
    $("other").onclick = () => { if (which) { me.update = false; keep(); draw(); } else go("update"); };
    for (const b of $("screen").querySelectorAll(".cover:not([disabled])")) b.onclick = () => {
      if (!which) me.update = false;
      const g = doc.games.find(x => x.id === b.dataset.id); if (g !== game) { made = null; ready = {}; } game = g; me.game = g.id; keep(); go("device");
    };
  },
  device() {
    $("screen").innerHTML = ask("Where will you play?") + `<div class="rows">` + Object.entries(DEVICES).map(([k, d]) => `<button type="button" class="row ${k === HERE ? "here" : ""}" data-id="${k}">${d.name}${k === HERE ? "<small>THIS DEVICE</small>" : ""}</button>`).join("") + `</div>`;
    for (const b of $("screen").querySelectorAll(".row")) b.onclick = () => { me.device = b.dataset.id; keep(); go(me.update ? "heartgold" : "emulator"); };
  },
  emulator() {
    const d = DEVICES[me.device];
    $("screen").innerHTML = ask(`Get ${d.app}`, d.about) + `<div class="go"><a class="save" href="${d.link}" target="_blank" rel="noopener">${d.store}</a><button type="button" id="next">I HAVE IT</button></div>` +
      (me.device !== HERE && me.device !== "computer" ? `<p class="tip">Easiest: open this page on your ${me.device === "iphone" ? "iPhone" : "Android device"} and do it all there.</p>` : HERE === "iphone" ? `<p class="tip">Did you come from Discord or another app? Open this page in Safari first.</p>` : "");
    $("next").onclick = () => go("heartgold");
  },
  heartgold() {
    $("screen").innerHTML = ask("Your HeartGold", me.update ? `The same file as last time. The newest ${esc(game.name)} is from ${esc(game.version)}.` : "The USA version, from your own cartridge.") + picker + `<p class="note" id="note">It never leaves your device. The game is made right here.</p>`;
    hookPicker(); if (clean) fits();
  },
  check() {
    $("screen").innerHTML = ask("Check a file", "Clean HeartGold? Newest version? Damaged? Find out.") + picker + `<p class="note" id="note">It never leaves your device.</p>`; hookPicker();
  },
  extras() {
    const list = extras();
    $("screen").innerHTML = (list.length ? ask("Want these too?", "Tap one to leave it out.") : ask(me.update ? "Ready to update" : "Ready to make it")) + `<div class="rows">` + list.map(([k, x]) => `<label class="extra"><img src="${x.img}" alt=""><span><b>${x.name}</b><span>${x.text}</span></span><input type="checkbox" data-id="${k}" ${me.skip[k] ? "" : "checked"} aria-label="${x.name}"></label>`).join("") + `</div>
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
    if (me.update && phone) {
      // Manic EMU keeps game and save under the file name (Data/<name>.nds, <name>.srm; read in its source, 2.1.0): with the same name the save goes on by itself,
      // and removing the old entry would delete the new game and the save too.
      const old = `If an old <i>${G}.nds</i> lies in <i>Files</i>, delete it there first: the new one must have the same name.`;
      todo.push(["copy", "Keep a copy of your save", "In Manic EMU, hold the game, tap <i>Export Game Save</i> and put it in <i>Files</i>.", `<button type="button" class="${me.sent.copy ? "open" : "save"}" data-done="copy">DONE</button>`]);
      todo.push(["game", "Put in the new game", there ? `${old} Then save this one and tap it in <i>Files</i>.` : `Send it to your iPhone with AirDrop or iCloud Drive. ${old} Then tap the new one.`, got]);
      todo.push(["look", "Check that your save is there", `Not there? Tap the copy in <i>Files</i>. <i>Never remove the old game from the list:</i> both share one file, and your save would go with it.`, `<button type="button" class="${me.sent.look ? "open" : "save"}" data-done="look">DONE</button>`]);
    } else if (me.update) {
      todo.push(["game", "Replace the old game", `Save it in the same folder, over the old one. It must be called exactly <i>${G}.nds</i>. Then you go on where you were.`, got]);
    } else if (phone) {
      todo.push(["game", "Put the game in Manic EMU", there ? `Save it and tap <i>Download</i>. Then open <i>Files</i> and tap the game under <i>Recents</i>.` : "Save it and send it to your iPhone with AirDrop or iCloud Drive. There, tap it in <i>Files</i>.", got]);
      if (wants("skin")) todo.push(["skin", "Put on the skin", `Same way: save it, then tap it in <i>Files</i>. Choose <i>View</i>, and tap the ${last} skin under <i>Portrait</i> and <i>Landscape</i>.`, extra("skin") + files("skin")]);
      if (wants("cover")) todo.push(["cover", "Set the cover", there ? "Choose <i>Save Image</i>. In Manic EMU, hold the game, tap <i>Edit Cover</i>, then <i>Cover</i> and <i>Photos</i>." : "In Manic EMU, hold the game, tap <i>Edit Cover</i>, then <i>Cover</i>, and choose the picture.", extra("cover")]);
    } else {
      todo.push(["game", me.device === "android" ? "Put the game in your DS folder" : "Save the game", me.device === "android" ? "Save it, then move it to the folder with your DS games. melonDS asks for that folder the first time." : "In melonDS, choose <i>File</i>, then <i>Open ROM</i>.", got]);
      if (wants("art")) todo.push(["art", "Add the art", `Unzip it where your front end keeps <i>downloaded_media</i>. The game must be called <i>${G}.nds</i>, or the pictures will not find it.`, extra("art")]);
    }
    const next = todo.findIndex(([k]) => !done(k));
    $("screen").innerHTML = ask(next < 0 ? `Have fun in ${G}` : `${G} is ready`, next < 0 ? "That was everything." : made ? "Every byte is checked." : "") + `<ol class="todo">` +
      todo.map(([k, title, text, button], i) => `<li class="${done(k) ? "done" : i === next ? "now" : ""}"><b>${title}</b><p>${text}</p><div class="do">${button}</div></li>`).join("") + `</ol>
      <p class="tip">Save in the game's own menu. Save states may stop working when a new version comes. Keep your HeartGold file.</p>
      ${phone ? `<details class="later"><summary>Did another app open?</summary><p>In Manic EMU, tap <i>Import</i>, then <i>Files</i>, and choose the game there.</p></details>` : ""}
      ${me.update ? "" : `<details class="later"><summary>When a new version comes</summary><p>The game cannot update itself. Come back here and choose <i>Already playing? Update</i>: you make it again from your HeartGold, and your save goes on.</p></details>`}`;
    for (const b of $("screen").querySelectorAll("[data-give]")) b.onclick = () => give(b.dataset.give, b.dataset.give === "game" ? made : ready[b.dataset.give]);
    for (const a of $("screen").querySelectorAll("[data-open]")) a.onclick = () => { if (!me.sent[a.dataset.open]) return; me.opened[a.dataset.open] = 1; keep(); setTimeout(() => draw(true), 500); };
    for (const b of $("screen").querySelectorAll("[data-done]")) b.onclick = () => { me.sent[b.dataset.done] = 1; keep(); draw(true); };
    if ($("again")) $("again").onclick = () => { me.sent = {}; me.opened = {}; keep(); go(clean ? "extras" : "heartgold"); };
    fetchExtras();
  },
};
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
  $("back").hidden = step === "game"; $("to-check").hidden = step === "check";
  SCREENS[step]();
  if (still !== true) { scrollTo(0, 0); $("screen").querySelector("h2").focus({preventScroll: true}); }
}

$("back").onclick = () => { const list = steps(), i = list.indexOf(location.hash.slice(1)); go(i > 0 ? list[i - 1] : "game"); };
addEventListener("hashchange", () => draw());
addEventListener("dragover", e => e.preventDefault()); addEventListener("drop", e => e.preventDefault());
addEventListener("beforeunload", e => { if (busy || (made && !me.sent.game)) e.preventDefault(); });

if (typeof Worker !== "function" || typeof WebAssembly !== "object") $("screen").innerHTML = say("bad", "This browser is too old", "Use a new Chrome, Edge, Firefox or Safari.");
else fetch("patches/games.json", {cache: "no-cache"}).then(r => { if (!r.ok) throw 0; return r.json(); }).then(d => { doc = d; game = d.games.find(g => g.file && g.id === me.game) || null; draw(true); })
  .catch(() => { $("screen").innerHTML = say("warn", "The games are not here right now", "Come back in a little while."); });
