// The battle in words: turns a line of the simulator into a sentence. The sentences are Showdown's (MIT licence, words.json); the reading of the lines is ours.
import { D, id, label, monId } from "./base.js";
let W = {};
export const loadWords = async () => { W = await (await fetch("words.json")).json(); };
const STAT = {atk: "Attack", def: "Defense", spa: "Sp. Atk", spd: "Sp. Def", spe: "Speed", accuracy: "accuracy", evasion: "evasiveness"};
const effectId = e => id(String(e || "").replace(/^(item|move|ability):\s*/i, "")), effectName = e => String(e || "").replace(/^(item|move|ability):\s*/i, "");
/** One template of an effect ("start", "end" ...), following "#other" links; "" when there is none. */
function find(key, ...ids) {
  for (const i of ids) { let t = W[i] && W[i][key]; for (let n = 0; n < 4 && t && t[0] === "#"; n++) { const [to, k] = t.slice(1).split("."); t = k ? W[to] && W[to][k] : W[to] && W[to][key]; } if (t) return t; }
  return "";
}
const base = k => W.default[k] || "";
export function args(line) {                                            // "|-damage|p1a: X|50/100|[from] brn" -> {cmd, a: [...], k: {from: "brn"}}
  const parts = line.split("|"), k = {}, a = [];
  for (const p of parts.slice(2)) { const m = p.match(/^\[([a-z]+)\]\s?(.*)$/i); if (m) k[m[1]] = m[2] || true; else a.push(p); }
  return {cmd: parts[1] || "", a, k};
}
/** say(line, state) -> [sentences]; state knows who "me" is ("p1"), the players' names and who stands where. */
export function say(line, state) {
  const {cmd, a, k} = typeof line === "string" ? args(line) : line, me = state.me;
  const who = p => { if (!p) return ""; const side = String(p).slice(0, 2), slot = state.slot(p), name = slot ? state.shownName(slot) : String(p).replace(/^p\d[a-c]?: /, ""); return side === me ? name : base("opposingPokemon").replace("{NICKNAME}", name); };
  const team = s => String(s).slice(0, 2) === me ? base("team") : base("opposingTeam"), trainer = s => state.names[String(s).slice(0, 2)] || "";
  const fill = (t, v) => t.replace(/\{INFLECT:(\w+):s=([^:}]*):p=([^}]*)\}/g, (all, n, one, more) => +v[n] > 1 ? more : one).replace(/\{(\w+)(?::[^}]*)?\}/g, (all, n) => v[n] ?? all).replace(/\*\*/g, "");
  const from = effectId(k.from), of = k.of, out = [], put = (t, v = {}) => { if (t) { const s = fill(t, v); out.push(s[0] === " " ? s : s); } };
  const P = {POKEMON: who(a[0]), TARGET: who(a[1]), SOURCE: who(of || a[0]), TEAM: team(a[0])};
  if (k.silent !== undefined && !["-damage", "-heal"].includes(cmd)) return out;
  // an ability that is the reason of something shows its name first
  if (/^ability:/.test(String(k.from || "")) && !["-ability", "-weather"].includes(cmd)) put(base("abilityActivation"), {POKEMON: who(cmd === "-damage" || cmd === "-boost" || cmd === "-unboost" ? of || a[0] : a[0]), ABILITY: effectName(k.from)});
  switch (cmd) {
    case "turn": out.push("== Turn " + a[0]); break;
    case "switch": case "drag": case "replace": {
      const side = a[0].slice(0, 2), name = state.shownName({species: monId(a[1]), name: a[0].slice(5)});
      put(cmd === "drag" ? base("drag") : side === me ? base("switchInOwn") : base("switchIn"), {FULLNAME: name, TRAINER: trainer(a[0])}); break; }
    case "faint": put(base("faint"), P); break;
    case "move": if (k.from !== "lockedmove" || true) put(base("move"), {...P, MOVE: a[1]}); break;
    case "cant": put(find("cant", effectId(a[1])) || (a[2] ? base("cant") : base("cantNoMove")), {...P, MOVE: a[2]}); break;
    case "swap": put(base("swap"), {...P, TARGET: "its partner"}); break;
    case "detailschange": case "-formechange": {
      const now = monId(a[1]), t = find("transform", from) || (id(a[1]).startsWith("phantomb") || id(a[1]).startsWith("phantail") ? find("transform", "disguise") : "");
      put(t || "  {POKEMON} changed into " + (now ? label(now) : a[1]) + "!", P); break; }
    case "-transform": put(find("transform", "transform") || base("transform"), {...P, SPECIES: who(a[1])}); break;
    case "-damage": {
      if (k.silent !== undefined) break;
      if (k.partiallytrapped !== undefined) { put(base("damageFromPartialTrapping"), {...P, MOVE: effectName(k.from)}); break; }
      if (k.from) { const own = find("damage", from); put(own || (/^item:/.test(k.from) ? base(of ? "damageFromPokemon" : "damageFromItem") : base("damage")), {...P, ITEM: effectName(k.from), SOURCE: who(of)}); }
      else { const p = state.lost(a[0], a[1]); if (p) put(base("damagePercentage"), {...P, PERCENTAGE: p}); }
      break; }
    case "-heal": if (k.silent === undefined) put(find("heal", from) || (k.from && !/^(drain|silent)/.test(k.from) ? base("healFromEffect") : base("heal")), {...P, SOURCE: who(of), EFFECT: effectName(k.from), NICKNAME: state.names[a[0].slice(0, 2)]}); break;
    case "-sethp": put(find("activate", from), P); break;
    case "-status": put((/^item:/.test(k.from || "") && find("startFromItem", a[1])) || (/Rest/.test(k.from || "") && find("startFromRest", a[1])) || find("start", a[1]), {...P, ITEM: effectName(k.from)}); break;
    case "-curestatus": if (k.silent === undefined) put((/^item:/.test(k.from || "") && find("endFromItem", a[1])) || find("end", a[1]), {...P, POKEMON: who(a[0]), ITEM: effectName(k.from)}); break;
    case "-cureteam": put(find("activate", from), P); break;
    case "-boost": case "-unboost": {
      const n = Math.min(3, +a[2]), key = cmd.slice(1) + (n === 1 ? "" : n), item = /^item:/.test(k.from || "");
      put(base(key + (item && n ? "FromItem" : "")) || base(key), {...P, STAT: STAT[a[1]], ITEM: effectName(k.from)}); break; }
    case "-setboost": put(find("boost", from) || base("boost3"), {...P, STAT: STAT[a[1]]}); break;
    case "-swapboost": put(base("swapBoost"), P); break; case "-copyboost": put(base("copyBoost"), P); break; case "-invertboost": put(base("invertBoost"), P); break;
    case "-clearboost": put(base("clearBoost"), P); break; case "-clearallboost": put(base("clearAllBoost")); break; case "-clearpositiveboost": case "-clearnegativeboost": put(base("clearBoost"), P); break;
    case "-weather": { const w = id(a[0]); if (w === "none" || !w) { put(find("end", id(state.wasWeather))); break; } if (k.upkeep !== undefined) { put(find("upkeep", w)); break; }
      if (/^ability:/.test(k.from || "")) put(base("abilityActivation"), {POKEMON: who(of), ABILITY: effectName(k.from)}); put(find("start", w)); break; }
    case "-fieldstart": put(find("start", effectId(a[0])) || base("startFieldEffect"), {...P, POKEMON: who(of), EFFECT: effectName(a[0])}); break;
    case "-fieldend": put(find("end", effectId(a[0])) || base("endFieldEffect"), {EFFECT: effectName(a[0])}); break;
    case "-fieldactivate": put(find("activate", effectId(a[0])), P); break;
    case "-sidestart": put(find("start", effectId(a[1])) || base("startTeamEffect"), {...P, EFFECT: effectName(a[1]), PARTY: a[0].slice(0, 2) === me ? base("party") : base("opposingParty")}); break;
    case "-sideend": put(find("end", effectId(a[1])) || base("endTeamEffect"), {...P, POKEMON: who(of), EFFECT: effectName(a[1]), PARTY: a[0].slice(0, 2) === me ? base("party") : base("opposingParty")}); break;
    case "-start": {
      const e = effectId(a[1]);
      if (e === "typechange") { put(k.from ? base("typeChangeFromEffect") : base("typeChange"), {...P, TYPE: a[2], EFFECT: effectName(k.from)}); break; }
      if (e === "typeadd") { put(base("typeAdd"), {...P, TYPE: a[2]}); break; }
      if (/^perish\d/.test(e)) { put(find("activate", "perishsong"), {...P, NUMBER: e.slice(-1)}); break; }
      const best = e.match(/^(quarkdrive|protosynthesis)(\w+)$/); if (best) { put(find("start", best[1]) || "  {POKEMON}'s {STAT} was heightened!", {...P, STAT: STAT[best[2]]}); break; }
      if (/^stockpile/.test(e)) { put(find("start", "stockpile"), {...P, NUMBER: e.slice(-1)}); break; }
      put((k.fatigue !== undefined && find("startFromFatigue", e)) || find("start", e) || base("start"), {...P, SOURCE: who(of), TARGET: who(of), EFFECT: effectName(a[1]), MOVE: a[2] || effectName(k.from)}); break; }
    case "-end": put(find("end", effectId(a[1])) || base("end"), {...P, SOURCE: who(of), EFFECT: effectName(a[1])}); break;
    case "-crit": put(base("crit"), P); break;
    case "-supereffective": put(base("superEffective"), P); break; case "-resisted": put(base("resisted"), P); break;
    case "-immune": put(k.ohko !== undefined ? base("immuneOHKO") : base("immune"), P); break;
    case "-miss": put(a[1] ? base("miss") : base("missNoPokemon"), {POKEMON: who(a[1]), SOURCE: who(a[0])}); break;
    case "-fail": { const e = effectId(a[1]), t = e === "unboost" ? find(a[2] ? "fail" : "failNoStat", "unboost") : STAT[a[1]] || ["brn", "par", "psn", "tox", "slp", "frz"].includes(e) ? find("alreadyStarted", e) : find("fail", e, from);
      put(t || base("fail"), {...P, STAT: STAT[a[2]] || a[2]}); break; }
    case "-block": put(find("block", effectId(a[1])) || find("block", from) || base("fail"), {...P, SOURCE: who(of), MOVE: a[2]}); break;
    case "-notarget": put(base("noTarget")); break; case "-nothing": put(find("activate", "splash") || base("fail")); break; case "-ohko": put(base("ohko")); break; case "-combine": put(base("combine")); break;
    case "-hitcount": out.push(`  Hit ${a[1]} time${a[1] === "1" ? "" : "s"}!`); break;
    case "-item": put(/^ability: Frisk|Nerd out/.test(k.from || "") ? "  {POKEMON} is holding: {ITEM}." : find("activate", from) && /move: (Trick|Switcheroo)/.test(k.from) ? base("addItem") : find("addItem", from, effectId(a[1])) || (/Thief|Covet|Magician|Pickpocket/.test(k.from || "") ? base("takeItem") : find("start", effectId(a[1])) || base("addItem")), {...P, SOURCE: who(of), ITEM: a[1]}); break;
    case "-enditem": { const e = effectId(a[1]); put(k.eat !== undefined ? base("eatItem") : /knockoff/.test(from) ? find("removeItem", "knockoff") : k.weaken !== undefined ? base("activateWeaken") : find("end", e) || find("activate", e) || base("activateItem"), {...P, ITEM: a[1], SOURCE: who(of)}); break; }
    case "-ability": { const e = id(a[1]); if (k.identify !== undefined) { out.push(`  ${cap(who(a[0]))} has the Ability ${a[1]}.`); break; } put(base("abilityActivation"), {...P, ABILITY: a[1]}); put(/changeAbility|trace/i.test(k.from || "") ? find("changeAbility", from) || base("changeAbility") : find("start", e), {...P, SOURCE: who(of), ABILITY: a[1]}); break; }
    case "-endability": put(find("start", "gastroacid"), P); break;
    case "-prepare": put(find("prepare", id(a[1])) || "  {POKEMON} is getting ready!", {...P, TARGET: who(a[2])}); break;
    case "-mustrecharge": break;
    case "-singleturn": case "-singlemove": put(find("start", effectId(a[1])), {...P, TEAM: team(a[0]), SOURCE: who(of)}); break;
    case "-activate": {
      const e = effectId(a[1]);
      if (/^ability:/.test(a[1] || "")) put(base("abilityActivation"), {...P, ABILITY: effectName(a[1])});
      if (e === "confusion") { put(find("activate", "confusion"), P); break; }
      if (e === "trapped") { put(find("start", "trapped"), P); break; }
      if (/^(bind|clamp|firespin|infestation|magmastorm|sandtomb|snaptrap|thundercage|whirlpool|wrap)$/.test(e)) { put(find("start", e) || "  {POKEMON} was trapped by {MOVE}!", {...P, MOVE: effectName(a[1])}); break; }
      put(find("activate", e) || find("block", e) || find("start", e) || (/^ability:/.test(a[1] || "") ? "" : base("activate")), {...P, TARGET: who(of || a[2]), SOURCE: who(of), EFFECT: effectName(a[1]), MOVE: a[2], ITEM: a[2], ABILITY: a[2], NUMBER: a[2]}); break; }
    case "-message": out.push("  " + a[0]); break;
    case "-hint": out.push("  (" + a[0] + ")"); break;
    case "win": put(base("winBattle"), {TRAINER: a[0]}); break; case "tie": put(base("tieBattle"), {TRAINER1: state.names.p1, TRAINER2: state.names.p2}); break;
  }
  return out.map(s => { const pad = s.startsWith("  "), t = s.trim(); return (pad ? "  " : "") + cap(t); }).filter(s => s.trim() && !/\{\w+\}/.test(s));
}
const cap = s => s.replace(/^([([]?)([a-zé])/, (all, p, c) => p + c.toUpperCase());
