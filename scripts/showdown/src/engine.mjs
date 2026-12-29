// The battle engine of the page, a Web Worker: Showdown's simulator with the released game's rules. The page sends orders and
// gets back what each player may see. The same file runs the battle for a room with a friend (the one who made it is the host).
import {Dex, Battle, PRNG, Teams, toID, extractChannelMessages} from "@pkmn/sim";
import {sigmaDex, battleFormat, FORMATS} from "./mod.mjs";
import {decide} from "./ai.mjs";
import {randomTeam, validate} from "./teams.mjs";
import G from "./generated.json";
import facts from "./facts.mjs";

const dex = sigmaDex(Dex, G, facts), formats = {};
let D = null, B = null, game = null;                                    // the page's data, the battle, how it was started
const say = m => postMessage(m);

function start(o, replay = []) {
  const f = formats[o.format] ||= battleFormat(dex, o.format), seed = o.seed || PRNG.generateSeed();
  const teams = o.players.map((p, i) => p.team || randomTeam(D, o.format, new PRNG(String(seed).replace(/.$/, String(i)))));
  for (const [i, t] of teams.entries()) { const bad = o.players[i].team ? validate(D, dex, o.format, t) : []; if (bad.length) { say({type: "refused", player: i, problems: bad}); return; } }
  game = {o: {...o, seed}, teams, choices: [], quiet: true, fmt: FORMATS.find(x => x.id === o.format)};
  B = new Battle({format: f, formatid: f.id, seed, strictChoices: false, send() {}, p1: {name: o.players[0].name, team: teams[0].map(s => full(s, game.fmt.level))}, p2: {name: o.players[1].name, team: teams[1].map(s => full(s, game.fmt.level))}});
  for (const [side, choice] of replay) { apply(side, choice); }
  game.quiet = false;
  sent = [0, 0];
  send(true);
  computer();
}
// a set as the page keeps it -> as the simulator wants it; the holder of a Mega Stone is Mega from the start, as in the game
function full(s, level) {
  let sp = dex.species.get(s.species);
  const stone = dex.items.get(s.item).sigmaMega;
  if (stone && toID(dex.species.get(stone).baseSpecies) === sp.id) sp = dex.species.get(stone);
  const st = (list, or) => ({hp: list?.[0] ?? or, atk: list?.[1] ?? or, def: list?.[2] ?? or, spa: list?.[3] ?? or, spd: list?.[4] ?? or, spe: list?.[5] ?? or});
  const ability = Object.values(sp.abilities).find(a => toID(a) === toID(s.ability)) || sp.abilities[0];
  return {name: s.name || (sp.forme && !sp.requiredItem && sp.baseSpecies) || sp.baseSpecies, species: sp.name, item: s.item, ability, moves: s.moves.filter(Boolean), nature: s.nature || "Serious",
    gender: sp.gender || s.gender || "", evs: st(s.evs, 0), ivs: st(s.ivs, 31), level: level || s.level || 100, happiness: s.moves.some(m => toID(m) === "frustration") ? 0 : 255};
}
function apply(side, choice) {
  const s = B[side];
  if (B.ended || !s.activeRequest || s.activeRequest.wait || s.isChoiceDone()) return false;
  const ok = s.choose(choice);
  if (!ok) return s.choice.error || "That does not work.";
  game.choices.push([side, choice]);
  if (B.allChoicesDone()) { B.commitChoices(); return "turn"; }
  return true;
}
let sent = [0, 0];
function send(all) {
  B.sentLogPos = B.log.length;
  ["p1", "p2"].forEach((id, i) => {
    const lines = extractChannelMessages(B.log.slice(sent[i]).join("\n"), [i + 1])[i + 1];
    sent[i] = B.log.length;
    const r = B[id].activeRequest;
    say({type: "update", side: id, lines, all: !!all, request: B.ended ? null : r && JSON.parse(JSON.stringify(r)), done: B[id].isChoiceDone(), ended: B.ended, winner: B.winner, turn: B.turn});
  });
  say({type: "saved", o: {...game.o, players: game.o.players.map((p, i) => ({...p, team: p.team || game.teams[i]}))}, choices: game.choices, ended: B.ended});
}
function computer() {                                                   // the computer's side answers at once; it never sees the other choice
  if (!game.o.ai || B.ended) return;
  for (let n = 0; n < 8 && !B.ended; n++) {
    const s = B[game.o.ai];
    if (!s.activeRequest || s.activeRequest.wait || s.isChoiceDone()) return;
    let r = false;
    try { r = apply(game.o.ai, decide(B, s, game.o.level || "hard", game.fmt)); } catch (e) { console.warn("computer:", e); }
    if (r !== true && r !== "turn") { s.autoChoose(); game.choices.push([game.o.ai, "default"]); if (B.allChoicesDone()) { B.commitChoices(); r = "turn"; } }
    if (r !== "turn") return;
    send();
  }
}
const orders = {
  data(m) { D = m.data; say({type: "ready"}); },
  start(m) { start(m, m.replay); },
  choose(m) {
    if (!B) return;
    const r = apply(m.side, m.choice);
    if (r === "turn") { send(); computer(); }
    else if (r === true) { say({type: "waiting", side: m.side}); computer(); }
    else say({type: "error", side: m.side, text: String(r || "").replace(/^\[.*?\]\s*/, "")});
  },
  undo(m) { const s = B && B[m.side]; if (s && s.isChoiceDone() && !s.cantUndo && !B.ended) { s.clearChoice(); game.choices.splice(game.choices.map(c => c[0]).lastIndexOf(m.side), 1); say({type: "undone", side: m.side}); } },
  forfeit(m) { if (B && !B.ended) { B.forfeit ? B.forfeit(m.side) : B.win(m.side === "p1" ? "p2" : "p1"); send(); } },
  random(m) { say({type: "team", id: m.id, team: randomTeam(D, m.format, new PRNG())}); },
  check(m) { say({type: "checked", id: m.id, problems: validate(D, dex, m.format, m.team)}); },
};
onmessage = e => { const m = e.data; try { orders[m.type](m); } catch (err) { console.error(err); say({type: "crash", text: String(err && err.stack || err)}); } };
