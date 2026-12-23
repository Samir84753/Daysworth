// Year: every day so far on one page, what goes with the good ones, and how the months compare.
import { $, draw, el, longDate, money, show, state, todayIso, views } from "./app";
import { columns } from "./chart";
import { fullDay } from "./days";
import { toCents } from "./finance";
import { MOODS } from "./month";
import { byPart, lifts, monthsSoFar, trends, verdicts, yearDays } from "./patterns";

let year = "";
const monthName = (month: string, style: "short" | "long" = "long") => longDate(`${month}-01`, { month: style });

function dots() {
  const months = yearDays(state.data, year, new Date());
  const days = months.flatMap((m) => m.days);
  // One huge day would make every other dot tiny, so sizes level off at the 95th in a hundred.
  const costs = days.map((d) => d.spent).filter(Boolean).sort((a, b) => a - b);
  const most = costs[Math.floor(costs.length * 0.95)] ?? 1;
  const tip = $("#year-tip"), grid = $("#year-dots");
  const tell = (cell: HTMLElement, d: (typeof days)[number]) => {
    tip.replaceChildren(el("strong", {}, fullDay(d.date)), el("span", {}, [d.spent ? `${money(d.spent)} day to day` : "Nothing spent", d.mood && MOODS[d.mood].toLowerCase()].filter(Boolean).join(", ")),
      ...(d.text.trim() ? [el("span", { className: "voice" }, d.text.trim().slice(0, 110) + (d.text.trim().length > 110 ? "…" : ""))] : []));
    tip.hidden = false;
    const at = cell.getBoundingClientRect(), box = grid.getBoundingClientRect();
    tip.style.left = `${Math.max(0, Math.min(at.left - box.left + at.width / 2 - tip.offsetWidth / 2, box.width - tip.offsetWidth))}px`;
    tip.style.top = `${at.top - box.top - tip.offsetHeight - 6}px`;
  };
  const cells: HTMLButtonElement[] = [];
  grid.replaceChildren(
    ...Array.from({ length: 31 }, (_, i) => el("span", { className: "nth", ariaHidden: "true", style: `grid-area: 1 / ${i + 2}` }, i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : "")),
    ...months.flatMap(({ month, days }, m) => [
      el("span", { className: "row", style: `grid-area: ${m + 2} / 1` }, monthName(month, "short")),
      ...days.map((d) => {
        const size = d.spent ? 5 + 13 * Math.sqrt(Math.min(1, d.spent / most)) : 4;
        const cell = el("button", {
          type: "button", tabIndex: -1, style: `grid-area: ${m + 2} / ${Number(d.date.slice(8)) + 1}`,
          ariaLabel: `${fullDay(d.date)}: ${d.spent ? `${money(d.spent)} spent` : "nothing spent"}${d.mood ? `, ${MOODS[d.mood].toLowerCase()}` : ""}`,
          onclick: () => show("journal", d.date), onpointerenter: () => tell(cell, d), onfocus: () => tell(cell, d), onblur: () => { tip.hidden = true; },
        }, el("i", { className: d.mood ? `mood-${d.mood}` : "", style: `width: ${size}px` }));
        cell.dataset.date = d.date;
        cells.push(cell);
        return cell;
      }),
    ]),
  );
  grid.onpointerleave = () => { tip.hidden = true; };
  // One stop for the Tab key. The arrow keys go from day to day, and up and down between months.
  const last = cells.at(-1);
  if (last) last.tabIndex = 0;
  grid.onkeydown = (e) => {
    const at = cells.indexOf(document.activeElement as HTMLButtonElement);
    const date = cells[at]?.dataset.date;
    if (!date) return;
    const beside = (by: number) => cells.find((c) => c.dataset.date === `${year}-${String(Number(date.slice(5, 7)) + by).padStart(2, "0")}${date.slice(7)}`);
    const to = { ArrowLeft: cells[at - 1], ArrowRight: cells[at + 1], ArrowUp: beside(-1), ArrowDown: beside(1) }[e.key];
    if (!to) return;
    e.preventDefault();
    cells[at].tabIndex = -1;
    to.tabIndex = 0;
    to.focus();
  };
  return days;
}

function drawFeelings(from: string, to: string) {
  const all = lifts(state.data, from, to).filter((l) => Math.abs(l.difference) >= 0.1);
  const some = all.length > 8 ? [...all.slice(0, 4), ...all.slice(-4)] : all;
  const most = Math.max(0.5, ...some.map((l) => Math.abs(l.difference)));
  $("#feelings").replaceChildren(...(some.length ? [
    el("ul", {}, ...some.map((l) => el("li", { title: `${l.days} days with ${l.name}: ${l.mood.toFixed(1)} of 5. Other days: ${l.others.toFixed(1)} of 5.` },
      el("strong", {}, l.name),
      el("span", { className: "track" }, el("i", { className: l.difference < 0 ? "worse" : "", style: `width: ${(Math.abs(l.difference) / most) * 50}%` })),
      el("span", {}, `${Math.abs(l.difference).toFixed(1)} ${l.difference < 0 ? "worse" : "better"}`), el("span", { className: "quiet" }, `${l.days} days`)))),
    el("p", { className: "quiet" }, "How days with each kind of spending felt, against all other days, on the scale of 5 from rough to great. It shows what goes together, not what causes what."),
  ] : [el("p", { className: "quiet" }, "Mark how your days felt and log what you spend. Once a kind of spending is on five days with a mood, you will see here whether those days felt better or worse.")]));

  const { yes, no } = verdicts(state.data, from, to);
  const names = (list: string[]) => new Intl.ListFormat("en").format(list);
  $("#verdicts").replaceChildren(...[
    yes.count && `You called ${money(yes.amount)} worth it, most of all ${names(yes.names)}.`,
    no.count && `You called ${money(no.amount)} not worth it, most of all ${names(no.names)}.`,
  ].filter((t) => typeof t === "string").map((t) => el("p", {}, t)));
}

function drawMonths(months: string[]) {
  const rows = trends(state.data, months, new Date());
  const labels = months.map((m) => monthName(m, "short")), full = months.map((m) => longDate(`${m}-01`, { month: "long", year: "numeric" }));
  const chart = (title: string, values: number[]) => el("figure", {}, el("figcaption", {}, title), columns(title, values, labels, full));
  $("#trend-charts").replaceChildren(
    chart("Spent", rows.map((r) => r.spent)),
    ...(rows.some((r) => r.came) ? [chart("Kept: income less spending", rows.map((r) => r.kept))] : []),
    ...(state.data.accounts.length ? [chart("At hand at the end of the month", rows.map((r) => r.atHand))] : []),
  );
  const cell = (text: string, over = false) => el("td", { className: over ? "over" : "" }, text);
  const signed = (n: number) => (n < 0 ? `\u2212${money(-n)}` : money(n));
  $("#trend-table tbody").replaceChildren(...rows.map((r, i) => el("tr", {}, el("th", { scope: "row" }, full[i]), cell(money(r.came)), cell(money(r.spent)),
    cell(signed(r.kept), r.kept < 0), cell(signed(r.atHand), r.atHand < 0), cell(r.mood ? `${r.mood.toFixed(1)} of 5` : ""))));

  // The month under way would drag the average down, so it is left out once there is another.
  const whole = months.at(-1) === todayIso().slice(0, 7) && months.length > 1 ? months.length - 1 : months.length;
  const parts = byPart(state.data, months);
  const average = (amounts: number[]) => amounts.slice(0, whole).reduce((a, b) => a + b, 0) / whole;
  $("#parts tbody").replaceChildren(...parts.map((p) => {
    const most = Math.max(...p.amounts);
    return el("tr", {}, el("th", { scope: "row" }, p.name),
      el("td", {}, el("span", { className: "sparks", role: "img", ariaLabel: p.amounts.map((a, i) => `${labels[i]} ${money(a)}`).join(", ") },
        ...p.amounts.map((a, i) => el("i", { title: `${full[i]}: ${money(a)}`, style: `height: ${a ? Math.max(6, (a / most) * 100) : 0}%` })))),
      cell(money(Math.round(average(p.amounts)))), cell(money(toCents(p.amounts.at(-1)!))));
  }));
}

const years = () => [...new Set([...state.data.spending, ...state.data.journal].map((e) => e.date.slice(0, 4)).concat(todayIso().slice(0, 4)))].sort();
const step = (by: number) => () => {
  year = String(Number(year) + by);
  draw();
};
$("#year-back").onclick = step(-1);
$("#year-on").onclick = step(1);

views.year = {
  open() { year = todayIso().slice(0, 4); },
  draw() {
    const now = todayIso(), known = years();
    $("#year-name").textContent = year;
    $<HTMLButtonElement>("#year-back").disabled = year <= known[0];
    $<HTMLButtonElement>("#year-on").disabled = year >= known.at(-1)!;
    const days = dots();
    const told = days.filter((d) => d.mood || d.text.trim()).length, free = days.filter((d) => !d.spent).length;
    const best = days.filter((d) => d.mood >= 4).length;
    $("#year-words").textContent = [
      `${days.length} ${days.length === 1 ? "day" : "days"} so far.`,
      best && `${best} good or great.`, free && `${free} on which you spent nothing day to day.`, told && `${told} with a mood or a few words.`,
    ].filter(Boolean).join(" ");
    $("#year-months").hidden = $("#year-parts").hidden = !state.data.spending.length;
    drawFeelings(`${year}-01-01`, `${year}-12-31`);
    const end = year === now.slice(0, 4) ? new Date() : new Date(Number(year), 11, 31);
    drawMonths(monthsSoFar(state.data, end));
  },
};
