// "Already playing? Update": which app, the save (read right here, never sent), the old game, and a short numbered recipe.
// Rule of the whole flow: nothing the player already has is changed. The new game and the copy of the save get a NEW name,
// so the old game and its save stay as they are until the new one works.
import {readSave} from "../lab/save.js";

export const STEPS = ["update", "save", "old", "done"];
const RAW = 0x80000, KEEP = "sigma-update-save", DSV_END = "|-DESMUME SAVE-|";
export const APPS = {                                                           // on = the device it is played on: those come first
  manic: {name: "Manic EMU", about: "iPhone", ext: "sav", on: ["iphone"]},
  delta: {name: "Delta", about: "iPhone, iPad", ext: "dsv", on: ["iphone"]},
  computer: {name: "On this computer", about: "melonDS", on: ["computer"]},
  ds: {name: "3DS or DS", about: "SD card", on: ["computer"]},
  other: {name: "Android or a handheld", about: "melonDS, DraStic", on: ["android"]},
};
// one folder, and the page finds the rest
export const getFolder = {
  manic: [`Open your game and choose <i>SAVE</i> in its menu. Then close the game.`, `Tap <i>Choose the folder</i> here. Tap <i>Browse</i>, then <i>On My iPhone</i>.`, `Tap the folder <i>Manic EMU</i>, then <i>Open</i>.`],
  computer: [`Open your game and choose <i>SAVE</i> in its menu. Then close melonDS.`, `Click the button and choose the folder your game is in. The browser asks if we may save there: say yes.`],
};
export async function filesIn(dir, deep = 1) {                                   // the files of a folder and of the folders right inside it
  const list = [];
  for await (const e of dir.values()) {
    if (list.length > 2000) break;
    if (e.kind === "file") { if (/\.(nds|sav|srm|dsv)$/i.test(e.name)) try { list.push(await e.getFile()); } catch { } }
    else if (deep && e.name !== "backup" && !e.name.startsWith(".")) try { list.push(...await filesIn(e, deep - 1)); } catch { }
  }
  return list;
}

// ---- the save -------------------------------------------------------------------------------------------------------------------------------
// The file that goes back is the player's own bytes. Only for the two iPhone apps is a DeSmuME tail cut off (they want the plain 512 KB).
export function inspect(bytes, fileName, data) {
  const low = fileName.toLowerCase(), bad = (title, text) => ({ok: false, title, text});
  if (/\.nds$/.test(low)) return bad("That is the game", "Choose the save: a file that ends in .sav, .srm or .dsv.");
  if (/\.(zip|7z|rar)$/.test(low)) return bad("That is a packed file", "Choose the save itself: a file that ends in .sav, .srm or .dsv. If it lies inside this one, unpack it first.");
  if (/\.(ml\d|ds\d|dst|dss|state\d*|svs|deltasavestate|state\.auto)$/.test(low)) return bad("That is a save state", "You need the game's own save. Open your old game, choose SAVE in its menu, and get that file.");
  if (/\.(xdelta|deltaskin|jpg|png)$/.test(low)) return bad("That is not a save", "Choose the file that ends in .sav, .srm or .dsv.");
  if (!bytes.length || (bytes.length >= RAW && (bytes.every(b => b === 0xff) || bytes.every(b => !b)))) return bad("This save is empty", "It was made for a game with another name. Look for your other save file.");
  if (bytes.length < RAW || bytes.length > RAW + 512) return bad("This is not a whole save", `It is ${bytes.length.toLocaleString("en")} bytes and should be about ${RAW.toLocaleString("en")}.`);
  let s; try { s = readSave(bytes.subarray(0, RAW), data); } catch { return bad("This is not a Pokemon Glory save", "Or it is damaged. Nothing was changed. Save in your old game again and get a new copy."); }
  const tail = String.fromCharCode(...bytes.subarray(bytes.length - DSV_END.length));
  return {
    ok: true, footer: bytes.length > RAW && tail === DSV_END, older: s.older,
    view: {
      name: s.name, badges: s.badges.length, minutes: s.minutes,
      team: s.party.map(m => ({egg: !!m.egg, species: m.species, name: m.egg ? "Egg" : m.name, nick: m.nick || "", level: m.egg ? null : m.level, pic: m.species && data.mons[m.species] ? data.mons[m.species][0] : null})),
    },
  };
}
// A whole folder (Manic EMU's own, picked once): which of its games is a Glory we can update, and the save that belongs to it. Only names and sizes
// are looked at here; the game is checked by its SHA-1 afterwards and the save by inspect(). Newest save first. A save alone is worth having too.
export function findInFolder(files, olds) {
  const base = f => f.name.replace(/\.[^.]+$/, "").toLowerCase(), sizes = new Set(olds.map(o => o.size)), newest = (a, b) => b.lastModified - a.lastModified;
  const games = files.filter(f => /\.nds$/i.test(f.name) && sizes.has(f.size));
  const saves = files.filter(f => /\.(srm|sav|dsv)$/i.test(f.name) && f.size >= RAW && f.size <= RAW + 512).sort(newest);
  const pairs = games.map(game => ({game, save: saves.find(s => base(s) === base(game)) || null})).sort((a, b) => (b.save?.lastModified || 0) - (a.save?.lastModified || 0));
  return pairs[0] || {game: null, save: saves.find(s => base(s).includes("glory")) || null};
}
export function handBack(bytes, fileName, footer, app, gameName) {
  const own = (/\.(sav|dsv|srm)$/i.exec(fileName) || [])[1]?.toLowerCase();
  if (app === "manic" || app === "delta") return {name: `${gameName}.${APPS[app].ext}`, bytes: bytes.slice(0, RAW)};
  if (app === "computer") return footer ? {name: `${gameName}.dsv`, bytes} : {name: `${gameName}.sav`, bytes: bytes.slice(0, RAW)};
  return {name: `${gameName}.${own || "sav"}`, bytes};
}
export const playTime = m => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;

// ---- kept on this device until the player says it works (the browser may forget the page while the player is in the app) ---------------------
const b64 = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
export function keepSave(save) { memory = save; try { localStorage.setItem(KEEP, JSON.stringify({...save, bytes: b64(save.bytes)})); } catch { } }
export function keptSave() {
  if (memory) return memory;
  try { const s = JSON.parse(localStorage.getItem(KEEP)); if (s) memory = {...s, bytes: Uint8Array.from(atob(s.bytes), c => c.charCodeAt(0))}; } catch { }
  return memory;
}
export function forgetSave() { memory = null; try { localStorage.removeItem(KEEP); } catch { } }
let memory = null;

// ---- where the files are, and what one sees, app by app ----------------------------------------------------------------------------------------
export function getSave(app, G) {
  return {
    manic: [`Open your old game. Choose <i>SAVE</i> in the game's menu and wait for “saved the game”. Close it.`,
      `In Manic EMU's list, <i>hold your finger</i> on ${G} until a menu opens. Tap <i>Export Game Save</i>.`,
      `Choose <i>Save to Files</i>, then <i>Save</i>.`, `Come back here. Tap <i>Choose your save</i> and pick that file.`],
    delta: [`Open your old game. Choose <i>SAVE</i> in the game's menu and wait for “saved the game”. Go back to Delta's list.`,
      `<i>Hold your finger</i> on ${G}. Tap <i>Manage Save File</i>, then <i>Export Save File</i>.`,
      `Choose a place in <i>Files</i>, then <i>Save</i>.`, `Come back here. Tap <i>Choose your save</i> and pick that file.`],
    computer: [`Open your old game. Choose <i>SAVE</i> in the game's menu. Close the emulator.`,
      `Find the game on your computer. melonDS keeps your save <i>right beside it</i>, with the same name: <i>.nds</i> is the game, <i>.sav</i> is your save.`,
      `Choose <i>both</i> here: click one, hold <i>Ctrl</i> (<i>⌘</i> on a Mac) and click the other. Or drag them in.`],
    ds: [`Open your old game on the console. Choose <i>SAVE</i> in the game's menu. Turn the console off.`,
      `Put the SD card in this computer and find the folder with your old game, often <i>roms/nds</i>.`,
      `Your save is in the folder <i>saves</i> there, with the game's name, ending in <i>.sav</i>. On a flashcard it lies right beside the game.`,
      `Click <i>Choose your save</i> and pick that file.`],
    other: [`Open your old game. Choose <i>SAVE</i> in the game's menu. Close the app.`,
      `Find the save: a file with the game's name ending in <i>.sav</i>, <i>.srm</i> or <i>.dsv</i>, next to the game, or in a <i>saves</i> or <i>backup</i> folder.`,
      `Tap <i>Choose your save</i> and pick that file.`],
  }[app];
}
export function findGame(app, G) {
  return {
    manic: `Look in <i>Files</i>, in <i>Downloads</i> or <i>Recents</i>. Not there? Open <i>On My iPhone</i>, <i>Manic EMU</i>, <i>Datas</i>.`,
    delta: `In Delta, hold your finger on ${G}, tap <i>Share</i>, then <i>Save to Files</i>. Then pick that file here.`,
    computer: `It is where you open it from in melonDS, often <i>Downloads</i> or your games folder.`,
    ds: `It is on the SD card, often in <i>roms/nds</i>.`,
    other: `It is in the folder your app reads your DS games from.`,
  }[app];
}
// rows: [key, title, text, file to save or null]. folder: "" = two downloads, "choose" = the browser can write in a folder, "auto" = the one chosen at the start
export function recipe(app, N, save, folder) {
  const nds = `${N}.nds`, sav = save?.name, G = `<i>${N}</i>`;
  const goOn = save ? `choose <i>CONTINUE</i>` : `it starts from the beginning. Have a save after all? Go back to <i>Your save</i> first`;
  const last = `Start ${G}. On the title screen, press a button: ${goOn}. <i>Never load an old save state.</i>`;
  const rows = {
    manic: [
      ["game", "Save the new game", `Safari asks “Do you want to download?”. Tap <i>Download</i>.`, "game"],
      save && ["copy", "Save your save copy", `Tap <i>Download</i> again. It is called <i>${sav}</i>.`, "copy"],
      ["add", "Tap the game in Files", `Tap <i>Browse</i>, then <i>Downloads</i>. Tap <i>${nds}</i>, and Manic EMU opens with it. If it offers to start the game, say no. Then come back here.`, null],
      save && ["import", "Tap your save in Files", `In <i>Downloads</i> again, tap <i>${sav}</i>. Manic EMU gives it to the new game by itself. If it asks to replace, say yes.`, null],
      ["play", "Play", last, null]],
    delta: [
      ["game", "Save the new game", `Safari asks “Do you want to download?”. Tap <i>Download</i>.`, "game"],
      save && ["copy", "Save your save copy", `Tap <i>Download</i> again. It is called <i>${sav}</i>.`, "copy"],
      ["add", "Put the game in Delta", `In Delta, tap <i>+</i>, then <i>Files</i>. Pick <i>${nds}</i> in <i>Downloads</i>. It shows beside your old game.`, null],
      save && ["import", "Give it your save", `Do not start it yet. <i>Hold your finger</i> on ${G} (the new one). Tap <i>Manage Save File</i>, then <i>Import Save File</i>, and pick <i>${sav}</i>.`, null],
      ["play", "Play", last, null]],
    computer: folder ? [
      folder === "auto" ? ["folder", "We put it in your folder", ``, "folder"] : ["folder", save ? "Put the game and your save in a folder" : "Put the game in a folder", `Choose a folder, or make a new one called <i>Pokemon Glory</i>. ${save ? "We put both in it, side by side, and check them." : "We put it there and check it."} Not <i>Downloads</i> or <i>Documents</i> itself: the browser says no to those.`, "folder"],
      ["play", "Play", `In melonDS choose <i>File</i>, <i>Open ROM</i>, and pick <i>${nds}</i> in that folder. On the title screen, press a button: ${goOn}. <i>Never load an old save state.</i>`, null]] : [
      save && ["copy", "First: save your save copy", `It is called <i>${sav}</i>. Without it the new game starts from the beginning.`, "copy"],
      ["game", "Then: save the new game", save ? `It is called <i>${nds}</i>.` : `Put it where you keep your games.`, "game"],
      save && ["check", "Check that they lie together", save.name.endsWith(".dsv") ? `DeSmuME: put <i>${sav}</i> in the <i>Battery</i> folder, then choose both files here.` : `Put both in the <i>same folder</i>. Then choose both here, and we look if everything is right.`, "check"],
      ["play", "Play", `In ${save?.name.endsWith(".dsv") ? "DeSmuME" : "melonDS"} choose <i>File</i>, <i>Open ROM</i>, and pick <i>${nds}</i>: ${goOn}. <i>Never load an old save state.</i>`, null]],
    ds: [
      save && ["copy", "First: save your save copy", `It is called <i>${sav}</i>. Copy it to the SD card, into the folder <i>saves</i> where your old save is (flashcard: beside the games). <i>Do not change its name.</i>`, "copy"],
      ["game", "Then: save the new game", `It is called <i>${nds}</i>. Copy it to the SD card, into the folder with your old game. Keep the old one. ${save ? "Game and save must have <i>the same name</i>, or it starts from the beginning." : ""}`, "game"],
      ["off", "Turn cheats off", `And leave the new game's own settings in TWiLight Menu++ on <i>Default</i>.`, null],
      ["play", "Play", last, null]],
    other: [
      ["game", "Save the new game", `Move it to the folder with your old game. Keep the old one.`, "game"],
      save && ["copy", "Save your save copy", `Put <i>${sav}</i> where the old save is. Its name must match the game's.`, "copy"],
      ["off", "Turn off automatic save states", `WatermelonDS: <i>Auto load state on launch</i> off. DraStic: do not press <i>Continue</i> on DraStic's own start screen.`, null],
      ["play", "Play", last, null]],
  }[app];
  return rows.filter(Boolean);
}
// Both files as they lie on the player's computer: same name, right sizes, and the save is the very one we made. -> "" when all is well
export async function together(files, N, save, size) {
  const game = files.find(f => /\.nds$/i.test(f.name)), sav = files.find(f => /\.(sav|dsv)$/i.test(f.name)), cut = f => f.name.replace(/\.[^.]+$/, "");
  if (!game || !sav) return `Choose <i>two</i> files: the game (<i>.nds</i>) and the save (<i>${save.name.slice(-4)}</i>). ${game ? "The save is missing." : sav ? "The game is missing." : ""}`;
  if (game.size !== size) return `<i>${game.name}</i> is not the whole new game. Save it once more.`;
  if (cut(game) !== cut(sav)) return `The names are different: <i>${cut(game)}</i> and <i>${cut(sav)}</i>. Rename one so that they are the same.`;
  const b = new Uint8Array(await sav.arrayBuffer());
  return b.length === save.bytes.length && b.every((v, i) => v === save.bytes[i]) ? "" : `<i>${sav.name}</i> is another save than the one you showed us. Save your copy once more.`;
}
// Chrome and Edge on a computer: put the files into a folder the player picks, and read them back. A save that lies there already is never written over.
export async function intoFolder(dir, game, save) {
  const old = async name => { try { return await (await dir.getFileHandle(name)).getFile(); } catch (e) { if (e.name === "NotFoundError") return null; throw e; } };
  const put = async (where, name, data) => { const h = await where.getFileHandle(name, {create: true}), w = await h.createWritable(); await w.write(data); await w.close(); return h.getFile(); };
  const same = async (f, bytes) => f.size === bytes.length && new Uint8Array(await f.arrayBuffer()).every((v, i) => v === bytes[i]);
  if (save) {
    const there = await old(save.name);
    if (there && !await same(there, save.bytes)) return {ok: false, text: `There is already a save called <i>${save.name}</i> in that folder. We do not touch it. Choose another folder.`};
    if (!there && !await same(await put(dir, save.name, new Blob([save.bytes])), save.bytes)) return {ok: false, text: "Your save could not be written there. Choose another folder."};
    await put(await dir.getDirectoryHandle("backup", {create: true}), save.name.replace(/(\.[^.]+)$/, " from before the update$1"), new Blob([save.bytes]));
  }
  const g = await put(dir, game.name, game);
  return g.size === game.size ? {ok: true, file: g} : {ok: false, text: "The game could not be written there. Is the disk full?"};
}
export function noContinue(app, N, save) {
  const sav = save ? `<i>${save.name}</i>` : "your save copy";
  return {
    manic: `Hold your finger on <i>${N}</i>, tap <i>Import Game Save</i> and pick ${sav} again. Then open the game again.`,
    delta: `Hold your finger on <i>${N}</i>, tap <i>Manage Save File</i>, <i>Import Save File</i>, and pick ${sav} again. Then open the game again.`,
    computer: `The two files must have <i>exactly</i> the same name, in the same folder. A file called <i>${N} (1)</i> does not count: rename it.`,
    ds: `The save must lie in the folder <i>saves</i> beside the game (flashcard: right beside it) and have <i>exactly</i> the game's name: <i>${N}.nds</i> and <i>${N}.sav</i>.`,
    other: `The save must have the same name as the game and lie where your app looks for saves. Put it there again.`,
  }[app];
}
