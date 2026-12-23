// Month: a calendar of what each day held and cost, then what it adds up to.
import { $, draw, el, longDate, money, roughly, show, state, todayIso, views } from "./app";
import { bsDate, toBs } from "./bs";
import { isoDate, toCents } from "./finance";
import { MOODS, monthView } from "./month";
import { picture } from "./photos";
import { drawReview } from "./review";

let month = "";
const bsMonth = (iso: string) => bsDate(iso).replace(/^\d+ /, "");

const shift = (by: number) => {
  const [y, m] = month.split("-").map(Number);
  return isoDate(new Date(y, m - 1 + by, 1)).slice(0, 7);
};
const fact = (label: string, value: string, over = false) => el("div", {}, el("dt", {}, label), el("dd", { className: over ? "over" : "" }, value));

function calendar(days: ReturnType<typeof monthView>["days"]) {
  // Newer than TypeScript's list of what browsers know. 7 is Sunday.
  const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } };
  const first = (locale.getWeekInfo?.().firstDay ?? 7) % 7;
  const blanks = (new Date(`${days[0].date}T00:00`).getDay() - first + 7) % 7;
  const today = todayIso();
  const most = Math.max(...days.map((d) => d.spent), 1);
  return [
    ...Array.from({ length: 7 }, (_, i) => el("span", { className: "weekday", ariaHidden: "true" }, new Date(2023, 0, 1 + first + i).toLocaleDateString(undefined, { weekday: "short" }))),
    ...days.map((d, i) => {
      const facts = [d.spent && `${money(d.spent)} spent`, d.mood && MOODS[d.mood].toLowerCase()].filter(Boolean).join(", ");
      const cell = el("button", {
        type: "button", className: d.date === today ? "date today" : "date", disabled: d.date > today,
        ariaLabel: `${longDate(d.date)}${facts ? `: ${facts}` : ""}`, onclick: () => show("journal", d.date),
      },
        el("span", { className: "top" }, el("span", {}, String(i + 1)), ...(state.data.bikramSambat ? [el("span", { className: "bs" }, String(toBs(d.date)?.day ?? ""))] : []), ...(d.mood ? [el("span", { className: `dot mood-${d.mood}` })] : [])),
        ...(d.photo ? [picture(d.photo, "")] : [el("span", { className: "voice" }, d.text)]),
        el("span", { className: "cost" }, ...(d.spent ? [money(d.spent), el("i", { style: `width: ${(d.spent / most) * 100}%` })] : [])),
      );
      if (!i) cell.style.gridColumnStart = String(blanks + 1);
      return cell;
    }),
  ];
}

function drawMonth() {
  const v = monthView(state.data, month, new Date());
  const now = todayIso().slice(0, 7);
  const oldest = [...state.data.spending, ...state.data.journal].map((e) => e.date.slice(0, 7)).concat(now).sort()[0];
  $("#month-name").textContent = longDate(`${month}-01`, { month: "long", year: "numeric" });
  const ends = [v.days[0].date, v.days.at(-1)!.date].map((d) => bsMonth(d));
  $("#month-bs").textContent = state.data.bikramSambat && ends[0] ? [...new Set([ends[0].slice(0, -5), ends[1]])].join(" and ") : "";
  $("#month-now").hidden = month === now;
  $<HTMLButtonElement>("#month-back").disabled = month <= oldest;
  $<HTMLButtonElement>("#month-on").disabled = month >= now;
  $("#month-facts").replaceChildren(
    fact("Spent day to day", money(v.dayToDay)),
    ...(v.income || v.received ? [fact(v.left < 0 ? "Over" : month === now ? "Left" : "Left at the end", v.left < 0 ? money(-v.left) : roughly(v.left), v.left < 0)] : []),
    ...(v.notWorth ? [fact("Marked not worth it", money(v.notWorth))] : []),
  );
  $("#calendar").replaceChildren(...calendar(v.days));

  drawReview(month);

  const flexible = v.lines.filter((l) => !l.fixed);
  const over = flexible.filter((l) => l.spent > l.planned);
  const facts = [
    v.moodSpend && v.moodSpend.hard !== v.moodSpend.good
      && `On rough and low days you usually spent ${money(v.moodSpend.hard)}. On good and great days, ${money(v.moodSpend.good)}.`,
    over.length && `Over plan: ${over.map((l) => `${l.name} by ${money(toCents(l.spent - l.planned))}`).join(", ")}.`,
    v.unplanned && `${money(v.unplanned)} went on things outside your plan.`,
  ].filter(Boolean) as string[];
  $("#insights").replaceChildren(...(facts.length ? facts : [
    "Log what you spend and note how days felt. After three hard days and three good ones, you will see here whether they cost differently.",
  ]).map((f) => el("p", {}, f)));

  const cells = (label: string, planned: number, spent: number) => {
    const left = toCents(planned - spent);
    return el("tr", { className: left < 0 ? "over" : "" },
      el("th", { scope: "row" }, label), el("td", {}, money(planned)), el("td", {}, money(spent)),
      el("td", {}, left < 0 ? `${money(-left)} over` : money(left)));
  };
  const bills = v.lines.filter((l) => l.fixed && l.spent);
  $("#compare tbody").replaceChildren(
    ...flexible.map((l) => cells(l.name, l.planned, l.spent)),
    ...(v.unplanned ? [cells("Not in my plan", 0, v.unplanned)] : []),
  );
  $("#compare tfoot").replaceChildren(cells("Total", toCents(flexible.reduce((n, l) => n + l.planned, 0)), v.dayToDay));
  $("#compare-note").textContent = [
    month === now ? "" : "Compared with your plan as it is today.",
    bills.length ? `Bills you logged: ${bills.map((l) => `${l.name} ${money(l.spent)} (planned ${money(l.planned)})`).join(", ")}.` : "",
  ].join(" ").trim();
}

const go = (to: () => string) => () => {
  month = to();
  draw();
};
$("#month-back").onclick = go(() => shift(-1));
$("#month-on").onclick = go(() => shift(1));
$("#month-now").onclick = go(() => todayIso().slice(0, 7));

views.month = {
  /** Opens on the month given, or on this one. */
  open(at) {
    month = at ?? todayIso().slice(0, 7);
  },
  draw: drawMonth,
};
