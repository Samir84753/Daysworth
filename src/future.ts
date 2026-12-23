// Ahead: where the money is going, and what an idea would do to it.
import { $, commit, draw, el, longDate, money, show, state, todayIso, views } from "./app";
import { ahead, goalsAhead, lowest, runsOut, type WhatIf } from "./ahead";
import { moneyLines } from "./chart";
import { debtOwed, goalSaved, isoDate } from "./finance";
import { wishActions } from "./days";
import { settledWishes, wanted } from "./wish";
import { dayCost, reach } from "./worth";

const day = (iso: string) => longDate(iso, { month: "long", day: "numeric", year: iso.slice(0, 4) === todayIso().slice(0, 4) ? undefined : "numeric" });
const names = (ideas: WhatIf[]) => new Intl.ListFormat("en").format([...new Set(ideas.map((i) => i.name))]);
const EVERY = { once: "once", week: "every week", fortnight: "every 2 weeks", month: "every month", year: "every year" };

/** Both futures, and in words what is different. */
function compare(ideas: WhatIf[], days: number) {
  const now = new Date();
  const plain = ahead(state.data, now, days).points, changed = ahead(state.data, now, days, ideas).points;
  const low = lowest(changed), was = lowest(plain), out = runsOut(changed), end = changed.at(-1)!, endWas = plain.at(-1)!;
  const span = days < 400 ? "In a year" : `In ${Math.round(days / 365)} years`;
  const cost = dayCost(state.data, todayIso()), left = Math.floor(low.money / cost);
  const difference = Math.round(Math.abs(endWas.money - end.money) / cost), some = (n: number) => `${n.toLocaleString()} ${n === 1 ? "day" : "days"}`;
  const whole = (n: number) => money(Math.round(n));
  const text = [
    out && !runsOut(plain) ? `With ${names(ideas)}, your money runs out on ${day(out)}. At the lowest point you would be ${money(Math.round(-low.money))} short.`
      : out ? `Your money runs out on ${day(runsOut(plain)!)} without ${names(ideas)}, and on ${day(out)} with it.`
        : left < 30 && low.money < was.money ? `There is enough for ${names(ideas)}, but it is tight. On ${day(low.date)} you would be down to ${whole(low.money)}, ${left ? `enough for ${some(left)}` : "less than a day of living"}.`
          : `There is enough for ${names(ideas)}. The lowest point would be ${whole(low.money)} on ${day(low.date)}, instead of ${whole(was.money)}.`,
    `${span} you would have ${whole(end.money)} instead of ${whole(endWas.money)}.`,
    difference && Number.isFinite(difference) && `The difference is ${some(difference)} of living.`,
  ].filter(Boolean).join(" ");
  return { plain, changed, text, bad: Boolean(out) };
}
const lines = (plain: ReturnType<typeof compare>["plain"], changed: ReturnType<typeof compare>["changed"], ideas: WhatIf[]) =>
  [{ label: "As planned", points: plain, quiet: true }, { label: `With ${names(ideas)}`, points: changed }];

/** For the chat: the answer drawn, with the way to play with it. */
export function ideaCard(ideas: WhatIf[]) {
  const latest = ideas.reduce((max, i) => (i.date > max ? i.date : max), "");
  const { plain, changed, text, bad } = compare(ideas, latest > isoDate(new Date(Date.now() + 300 * 86_400_000)) ? 1825 : 365);
  return el("div", { className: "changes idea" }, el("p", { className: bad ? "bad" : "" }, text), moneyLines(lines(plain, changed, ideas), 190),
    el("div", { className: "actions" }, el("button", { type: "button", onclick: () => show("ahead") }, "Change the amount or the date")));
}

let days = 365;
/** Follows the sliders at once. The records follow when the slider is let go. */
let ideas: WhatIf[] = [];
const keep = () => commit((data) => ({ ...data, whatIfs: ideas }), false);
const change = (id: string, to: Partial<WhatIf>) => {
  ideas = ideas.map((i) => (i.id === id ? { ...i, ...to } : i));
  drawLines();
};

function drawLines() {
  const on = ideas.filter((i) => i.on);
  const now = new Date();
  const { points, debtsEnd } = ahead(state.data, now, days, on);
  const low = lowest(points), lasts = reach(state.data, now);
  const fact = (label: string, value: string, note = "", over = false) => el("div", {}, el("dt", {}, label), el("dd", { className: over ? "over" : "" }, value), ...(note ? [el("dd", { className: "quiet" }, note)] : []));
  const free = debtsEnd.map((d) => d.date).sort().at(-1);
  $("#ahead-facts").replaceChildren(
    ...(lasts ? [fact("With nothing coming in", `${lasts.days.toLocaleString()} days`, `until ${day(lasts.until)}`)] : []),
    fact("Lowest point", money(Math.round(low.money)), low.date === todayIso() ? "today" : `on ${day(low.date)}`, low.money < 0),
    fact(days === 365 ? "In a year" : `In ${days / 365} years`, money(Math.round(points.at(-1)!.money)), "", points.at(-1)!.money < 0),
    ...(free && debtsEnd.length === state.data.debts.filter((d) => debtOwed(d, state.data.spending, todayIso()) > 0).length ? [fact("Free of debt", longDate(free, { month: "long", year: "numeric" }))] : []),
  );
  const both = on.length ? compare(on, days) : null;
  $("#ahead-chart").replaceChildren(moneyLines(both ? lines(both.plain, both.changed, on) : [{ label: "At hand", points }]));
  $("#ahead-words").textContent = both?.text ?? (runsOut(points) ? `At this pace your money runs out on ${day(runsOut(points)!)}.` : "");
  $("#ahead-words").className = both?.bad || low.money < 0 ? "bad" : "";

  const goals = goalsAhead(state.data, points, (g) => g.target - goalSaved(g, state.data.spending));
  $("#ahead-goals").hidden = !goals.length;
  $("#ahead-goals ul").replaceChildren(...goals.map(({ goal, short }) => el("li", {},
    el("strong", {}, goal.name), el("span", { className: "quiet" }, `${money(goal.target)} by ${day(goal.by)}`),
    el("span", { className: short ? "over" : "" }, short ? `${money(Math.ceil(short))} short` : "Covered"))));
}

function ideaRow(idea: WhatIf) {
  const tick = el("input", { type: "checkbox", checked: idea.on, ariaLabel: `Count ${idea.name}` });
  tick.onchange = () => { change(idea.id, { on: tick.checked }); keep(); };
  const amount = el("input", { type: "number", min: "0", step: "any", value: String(idea.amount), ariaLabel: `Amount for ${idea.name}` });
  const most = idea.amount * 2;
  const slide = el("input", { type: "range", min: "0", max: String(most), step: String(10 ** Math.max(0, Math.floor(Math.log10(most)) - 2)), value: String(idea.amount), ariaLabel: `Amount for ${idea.name}` });
  slide.oninput = () => { amount.value = slide.value; change(idea.id, { amount: Number(slide.value) }); };
  amount.oninput = () => { if (Number(amount.value) >= 0) { slide.value = amount.value; change(idea.id, { amount: Number(amount.value) }); } };
  const today = Date.parse(todayIso()), span = 730;
  const said = el("span", { className: "quiet" }, day(idea.date));
  const when = el("input", { type: "range", min: "0", max: String(span), value: String(Math.round((Date.parse(idea.date) - today) / 86_400_000)), ariaLabel: `When ${idea.name} happens` });
  when.oninput = () => {
    const date = new Date(today + Number(when.value) * 86_400_000).toISOString().slice(0, 10);
    said.textContent = day(date);
    change(idea.id, { date });
  };
  slide.onchange = amount.onchange = when.onchange = keep;
  const goal = el("button", { type: "button", className: "plain" }, "Make it a goal");
  goal.onclick = async () => {
    const now = ideas.find((i) => i.id === idea.id)!;
    const ok = await commit((data) => ({
      ...data, goals: [...data.goals, { id: crypto.randomUUID(), name: now.name, target: now.amount, saved: 0, by: now.date }], whatIfs: data.whatIfs.filter((i) => i.id !== idea.id),
    }), false);
    if (ok) show("plan");
  };
  const drop = el("button", { type: "button", className: "plain" }, "Remove");
  drop.onclick = async () => {
    ideas = ideas.filter((i) => i.id !== idea.id);
    if (await keep()) draw();
  };
  return el("li", {},
    el("label", { className: "name" }, tick, el("strong", {}, idea.name), el("span", { className: "quiet" }, `${idea.way === "in" ? "comes in" : "goes out"} ${EVERY[idea.every]}${idea.until ? ` until ${day(idea.until)}` : ""}`)),
    el("div", { className: "slide" }, slide, amount), el("div", { className: "slide" }, when, said),
    el("div", { className: "actions" }, ...(idea.every === "once" && idea.way === "out" ? [goal] : []), drop));
}

function drawWishes() {
  const { gone, kept, days: worth, since } = settledWishes(state.data, todayIso());
  $("#wish-list").replaceChildren(...wanted(state.data).map((w) => el("li", {},
    el("strong", {}, w.name), el("span", {}, money(w.amount)), el("span", { className: "quiet" }, w.until <= todayIso() ? "Waiting on Today" : `Comes back on ${day(w.until)}`), wishActions(w))));
  $("#wish-tally").textContent = gone ? `Since ${longDate(since, { month: "long", year: "numeric" })} you let go of ${gone} ${gone === 1 ? "thing" : "things"} worth ${money(kept)}${worth ? `, or ${worth.toLocaleString()} ${worth === 1 ? "day" : "days"} of living` : ""}.` : "";
}

document.querySelectorAll<HTMLButtonElement>("#ahead-range button").forEach((b) => (b.onclick = () => {
  days = Number(b.dataset.days);
  draw();
}));

views.ahead = {
  draw() {
    const { accounts, income, expenses, whatIfs } = state.data;
    ideas = whatIfs;
    drawWishes();
    const ready = accounts.length > 0 && income.length + expenses.length > 0;
    $("#ahead-empty").hidden = ready;
    $("#ahead-body").hidden = !ready;
    document.querySelectorAll<HTMLButtonElement>("#ahead-range button").forEach((b) => (b.ariaPressed = String(Number(b.dataset.days) === days)));
    if (!ready) return;
    $("#idea-list").replaceChildren(...ideas.map(ideaRow));
    drawLines();
  },
};
$("#ahead-chat").onclick = () => show("advisor", "What if ");
$("#wish-chat").onclick = () => show("advisor", "I want ");
