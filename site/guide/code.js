// The password of the Persian statue in Team Rocket's base (chapter 5). It follows the weekday and the hour of the game's clock; checked against every day and hour in the game's own script.
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], FOUR = ["1654", "2431", "2431", "4365", "5412", "2513", "3465"], two = n => String(n).padStart(2, "0");
const pick = {day: null, part: null};                // null = follow the clock of this device
const clock = () => { const t = new Date(); return [pick.day ?? t.getDay(), pick.part ?? Math.floor(t.getHours() / 4)]; };
export const password = (day, part) => FOUR[day] + (part + 1);
export const passwordNow = () => password(...clock());
export const span = part => two(part * 4) + ":00 to " + two(part * 4 + 3) + ":59";
export function passwordBox(h) {
  const out = h("output", {class: "digits"}), sel = (label, names, k) => h("select", {"aria-label": label, onchange: ev => { pick[k] = +ev.currentTarget.value; draw(); document.dispatchEvent(new Event("sigma-password")); }}, names.map((t, i) => h("option", {value: String(i)}, t)));
  const day = sel("Day in the game", DAYS, "day"), part = sel("Time in the game", [0, 1, 2, 3, 4, 5].map(span), "part");
  const draw = () => { const [d, p] = clock(), v = password(d, p); day.value = String(d); part.value = String(p); if (out.dataset.v !== v) { out.dataset.v = v; out.setAttribute("aria-label", [...v].join(" ")); out.replaceChildren(...[...v].map(x => h("b", {}, x))); } };
  const box = h("div", {class: "pwbox"}, h("small", {}, "PASSWORD"), out, h("div", {class: "pwrow"}, day, part), h("small", {class: "muted"}, "Set to the clock of this device. Change it if the clock in your game is different.")); draw();
  let seen = false; const id = setInterval(() => { if (box.isConnected) { seen = true; draw(); } else if (seen) clearInterval(id); }, 5000); return box;
}
