// "Already playing? Update": which app, the save (read right here, never sent), the old game, and a short numbered recipe.
// Rule of the whole flow: nothing the player already has is changed. The new game and the copy of the save get a NEW name,
// so the old game and its save stay as they are until the new one works.
import {readSave} from "../lab/save.js";

export const STEPS = ["update", "save", "old", "done"];
const RAW = 0x80000, KEEP = "sigma-update-save", DSV_END = "|-DESMUME SAVE-|";
export const APPS = {
  manic: {name: "Manic EMU", about: "iPhone", ext: "sav"},
  delta: {name: "Delta", about: "iPhone, iPad", ext: "dsv"},
  computer: {name: "Computer", about: "melonDS"},
  other: {name: "Another app", about: "Android, handheld"},
};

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
      `melonDS keeps the save <i>next to the game</i>, with the same name: <i>${G}.sav</i>. DeSmuME keeps <i>.dsv</i> in its <i>Battery</i> folder.`,
      `Tap <i>Choose your save</i> and pick that file.`],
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
    other: `It is in the folder your app reads your DS games from.`,
  }[app];
}
// rows: [key, title, text, file to save or null]
export function recipe(app, N, save) {
  const nds = `${N}.nds`, sav = save?.name, G = `<i>${N}</i>`;
  const goOn = save ? `choose <i>CONTINUE</i>` : `it starts from the beginning. Have a save after all? Go back to <i>Your save</i> first`;
  const last = `Start ${G}. On the title screen, press a button: ${goOn}. <i>Never load an old save state.</i>`;
  const rows = {
    manic: [
      ["game", "Save the new game", `Safari asks “Do you want to download?”. Tap <i>Download</i>.`, "game"],
      save && ["copy", "Save your save copy", `Tap <i>Download</i> again. It is called <i>${sav}</i>.`, "copy"],
      ["add", "Tap the game in Files", `Open <i>Files</i>, then <i>Downloads</i>. Tap <i>${nds}</i>. Manic EMU opens and shows ${G} beside your old game. If it offers to start it, say no.`, null],
      save && ["import", "Tap your save in Files", `Go back to <i>Files</i> and tap <i>${sav}</i>. Manic EMU gives it to the new game by itself. If it asks to replace, say yes.`, null],
      ["play", "Play", last, null]],
    delta: [
      ["game", "Save the new game", `Safari asks “Do you want to download?”. Tap <i>Download</i>.`, "game"],
      save && ["copy", "Save your save copy", `Tap <i>Download</i> again. It is called <i>${sav}</i>.`, "copy"],
      ["add", "Put the game in Delta", `In Delta, tap <i>+</i>, then <i>Files</i>. Pick <i>${nds}</i> in <i>Downloads</i>. It shows beside your old game.`, null],
      save && ["import", "Give it your save", `Do not start it yet. <i>Hold your finger</i> on ${G} (the new one). Tap <i>Manage Save File</i>, then <i>Import Save File</i>, and pick <i>${sav}</i>.`, null],
      ["play", "Play", last, null]],
    computer: [
      ["game", "Save the new game", `Put it in the <i>same folder</i> as your old game. Keep the old one.`, "game"],
      save && ["copy", "Save your save copy", save.name.endsWith(".dsv") ? `DeSmuME: put it in the <i>Battery</i> folder.` : `Put it <i>next to the new game</i>. Both names must match: <i>${nds}</i> and <i>${sav}</i>.`, "copy"],
      ["play", "Play", `In ${save?.name.endsWith(".dsv") ? "DeSmuME" : "melonDS"} choose <i>File</i>, <i>Open ROM</i>, and pick <i>${nds}</i>: ${goOn}. <i>Never load an old save state.</i>`, null]],
    other: [
      ["game", "Save the new game", `Move it to the folder with your old game. Keep the old one.`, "game"],
      save && ["copy", "Save your save copy", `Put <i>${sav}</i> where the old save is. Its name must match the game's.`, "copy"],
      ["off", "Turn off automatic save states", `WatermelonDS: <i>Auto load state on launch</i> off. DraStic: do not press <i>Continue</i> on DraStic's own start screen.`, null],
      ["play", "Play", last, null]],
  }[app];
  return rows.filter(Boolean);
}
export function noContinue(app, N, save) {
  const sav = save ? `<i>${save.name}</i>` : "your save copy";
  return {
    manic: `Hold your finger on <i>${N}</i>, tap <i>Import Game Save</i> and pick ${sav} again. Then open the game again.`,
    delta: `Hold your finger on <i>${N}</i>, tap <i>Manage Save File</i>, <i>Import Save File</i>, and pick ${sav} again. Then open the game again.`,
    computer: `The two files must have <i>exactly</i> the same name, in the same folder. A file called <i>${N} (1)</i> does not count: rename it.`,
    other: `The save must have the same name as the game and lie where your app looks for saves. Put it there again.`,
  }[app];
}
