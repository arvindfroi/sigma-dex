// The page's own code. The heavy work (checksums, zip, xdelta) is in patch-tool/worker.js, from the website of the English translation of Origin
// HeartGold (Apache License 2.0); changed here: a trimmed HeartGold is filled up again. Everything stays in the browser.
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[c]);
const mb = n => (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + " MB";
const REGION = {E: "the USA", P: "Europe", D: "Germany", F: "France", I: "Italy", S: "Spain", J: "Japan", K: "Korea"};
let doc, game = null, worker = null, busy = false, url = "", clean = null;      // clean = a HeartGold that passed the check (Blob)

const say = (kind, title, text = "", facts = null) => `<div class="msg ${kind}"><p><b>${title}</b></p>${text ? `<p>${text}</p>` : ""}${facts ? `<details><summary>Details</summary><code>${esc(facts)}</code></details>` : ""}</div>`;
const show = html => { $("out").innerHTML = html; };
function setBusy(on, label = "") {
  busy = on; $("rom").disabled = on; $("drop").classList.toggle("busy", on); $("work").hidden = !on;
  if (on) { $("work-label").textContent = label; $("bar").removeAttribute("value"); }
}
function start(message, onDone, onProgress) {
  worker?.terminate();
  worker = new Worker("patch-tool/worker.js", {type: "module"});
  const stop = html => { setBusy(false); worker?.terminate(); worker = null; show(html); };
  worker.onmessage = ({data: m}) => {
    if (m.type === "progress") { const p = m.total ? Math.round(100 * m.done / m.total) : 0; $("bar").value = p; onProgress?.(m, p); return; }
    if (m.type === "error") {
      stop(m.kind === "memory" ? say("bad", "The browser ran out of memory", "Close other tabs and apps and try again. If it still fails, use a computer: the finished file works on your phone too.")
        : say("bad", "That did not work", esc(m.message))); return;
    }
    onDone(m);
  };
  worker.onerror = e => { e.preventDefault(); stop(say("bad", "The browser stopped the work", "It is most likely short of memory, or too old. Close other tabs, or try a new Chrome, Edge, Firefox or Safari on a computer.")); };
  worker.postMessage(message);
}

function drawGames() {
  $("games").replaceChildren(...doc.games.map(g => {
    const b = document.createElement("button"); b.type = "button"; b.className = "game"; b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(g === game)); b.setAttribute("aria-label", g.name + (g.file ? "" : ", not out yet")); b.disabled = !g.file;
    b.innerHTML = `<img src="img/${esc(g.id)}.png" alt="">${g.file ? "" : "<span>COMING LATER</span>"}`;
    b.onclick = () => { if (busy) return; game = g; drawGames(); if (clean) offer(); };
    return b;
  }));
}
function identify(m) {
  const facts = `${m.entryName ? m.entryName + "\n" : ""}${m.title} ${m.code}, ${m.size.toLocaleString("en")} bytes, CRC32 ${m.crc32}, SHA-1 ${m.sha1}`;
  for (const g of doc.games) {
    if (g.patched_sha1 === m.sha1) return say("ok", `This is ${esc(g.name)}`, `The newest version (${esc(g.version)}), complete and undamaged. Ready to play.`, facts);
    const old = (g.old || []).find(o => o.sha1 === m.sha1);
    if (old) return say("warn", `This is an older ${esc(g.name)}`, `Version ${esc(old.version)}. Make the newest one from your HeartGold; your save goes with it when the two files have the same name.`, facts);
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
function offer() {
  show(say("ok", "Your HeartGold is right", clean.trimmed ? "The empty end was cut off. We filled it up again." : "") + `<p class="get"><button type="button" class="primary" id="make">MAKE ${esc(game.name.toUpperCase())}</button></p><p class="note">Downloads ${mb(game.size)} and makes a file of ${mb(game.patched_size)}.</p>`);
  $("make").onclick = make; $("make").focus();
}
function check(file) {
  if (busy) return;
  clean = null; if (url) { URL.revokeObjectURL(url); url = ""; }
  if (/\.(7z|rar|tar|gz|xz|bz2)$/i.test(file.name)) return show(say("bad", "Unpack it first", "The page opens .nds and .zip files."));
  if (/\.(sav|dsv|srm|dst|state|xdelta)$/i.test(file.name)) return show(say("bad", /xdelta$/i.test(file.name) ? "That is a patch" : "That is a save file", "Drop the game itself here: the .nds file."));
  show(""); setBusy(true, "Checking your file");
  start({cmd: "hash", file, preferCrc: doc.base.crc32, padTo: doc.base.size, padCode: "IPKE", wantSha1: doc.base.sha1}, m => {
    setBusy(false); worker?.terminate(); worker = null;
    if (m.sha1 === doc.base.sha1) { clean = {blob: m.source || file, trimmed: !!m.trimmed}; if (game) offer(); else show(say("ok", "Your HeartGold is right", "Clean and complete.")); return; }
    show(identify(m)); $("out").focus();
  });
}
function make() {
  show(""); setBusy(true, "Starting"); const g = game;
  start({cmd: "patch", source: clean.blob, patchUrl: new URL("patches/" + encodeURIComponent(g.file), location.href).href, patchSize: g.size, expectSha1: g.patched_sha1}, m => {
    setBusy(false); worker?.terminate(); worker = null;
    if (!m.verified) return show(say("bad", "The finished game is not right", "Do not play this one. Try again, and tell us if it happens again.", "SHA-1 " + m.sha1));
    url = URL.createObjectURL(m.blob);
    show(say("ok", `${esc(g.name)} is ready`, "Checked: every byte is right.") + `<p class="get"><a class="save" href="${url}" download="${esc(g.name)}.nds">SAVE ${esc(g.name.toUpperCase())}.NDS</a></p><p class="note">Keep your HeartGold file. You need it for the next version.</p>`);
    $("out").focus();
  }, (m, p) => { $("work-label").textContent = m.phase === "download" ? `Downloading: ${mb(m.done)} of ${mb(m.total)}` : `Making ${g.name}: ${p} %`; });
}

$("cancel").onclick = () => { worker?.terminate(); worker = null; setBusy(false); show(""); if (clean) offer(); };
$("rom").addEventListener("change", ev => { const f = ev.target.files[0]; if (f) check(f); ev.target.value = ""; });
let depth = 0; const drop = $("drop");
drop.addEventListener("dragenter", e => { e.preventDefault(); depth++; if (!busy) drop.classList.add("over"); });
drop.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; drop.classList.remove("over"); } });
drop.addEventListener("drop", e => { e.preventDefault(); e.stopPropagation(); depth = 0; drop.classList.remove("over"); const f = e.dataTransfer?.files?.[0]; if (f) check(f); });
addEventListener("dragover", e => e.preventDefault()); addEventListener("drop", e => e.preventDefault());
addEventListener("beforeunload", e => { if (busy) e.preventDefault(); });

if (typeof Worker !== "function" || typeof WebAssembly !== "object") { $("tool").innerHTML = say("bad", "This browser is too old", "Use a new Chrome, Edge, Firefox or Safari."); }
else fetch("patches/games.json", {cache: "no-cache"}).then(r => { if (!r.ok) throw 0; return r.json(); }).then(d => { doc = d; game = d.games.find(g => g.file) || null; drawGames(); })
  .catch(() => { $("tool").innerHTML = say("warn", "The games are not here right now", "Come back in a little while."); });

// The launch: 15:00 in Norway on 25 December 2026. Until then the page counts down, then it opens by itself.
const LAUNCH_AT = Date.UTC(2026, 11, 25, 14, 0, 0);
(function countDown() {
  const left = Math.max(0, Math.ceil((LAUNCH_AT - Date.now()) / 1000));
  $("wait").hidden = !left; $("tool").hidden = !!left;
  if (!left) return;
  $("clock").textContent = [left / 3600, left / 60 % 60, left % 60].map(n => String(Math.floor(n)).padStart(2, "0")).join(":");
  setTimeout(countDown, 250);
})();
