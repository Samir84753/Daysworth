// What a year of days shows: how it felt, what it cost, and what goes with the good days.
import { isoDate, toCents, total, type Data } from "./finance.ts";
import { MOODS, monthView, partOf, type Spend } from "./month.ts";
import { atHand } from "./worth.ts";

const firstDay = (data: Data, now: Date) => [...data.spending, ...data.journal].reduce((min, e) => (e.date < min ? e.date : min), isoDate(now));

/** The months from the first entry to today, at most this many, oldest first. */
export function monthsSoFar(data: Data, now: Date, most = 12): string[] {
  const first = firstDay(data, now).slice(0, 7);
  return Array.from({ length: most }, (_, i) => isoDate(new Date(now.getFullYear(), now.getMonth() - most + 1 + i, 1)).slice(0, 7)).filter((m) => m >= first);
}

/** The days of a year from the first entry to today, with what each cost day to day and how it felt. */
export function yearDays(data: Data, year: string, now: Date) {
  const until = isoDate(now), from = firstDay(data, now);
  return Array.from({ length: 12 }, (_, m) => `${year}-${String(m + 1).padStart(2, "0")}`).filter((m) => m >= from.slice(0, 7) && m <= until.slice(0, 7))
    .map((month) => ({ month, days: monthView(data, month, now).days.filter((d) => d.date >= from && d.date <= until) }));
}

export interface Lift { name: string; days: number; mood: number; others: number; difference: number }

/**
 * How days with a kind of spending felt, against the days without it. Only days with a mood count.
 * Says nothing about a kind with fewer than five days on either side, where chance would decide.
 */
export function lifts(data: Data, from: string, to: string): Lift[] {
  const moods = new Map(data.journal.filter((j) => j.mood && j.date >= from && j.date <= to).map((j) => [j.date, j.mood]));
  const parts = new Map<string, Set<string>>();
  const fixed = new Set([...data.expenses.filter((e) => e.bill !== false), ...data.debts].map((e) => e.id));
  for (const s of data.spending) {
    if (s.kind !== "spent" || !moods.has(s.date) || fixed.has(s.part ?? "")) continue;
    const name = partOf(data, s);
    parts.set(name, (parts.get(name) ?? new Set()).add(s.date));
  }
  const mean = (dates: string[]) => dates.reduce((n, d) => n + moods.get(d)!, 0) / dates.length;
  return [...parts].flatMap(([name, dates]) => {
    const without = [...moods.keys()].filter((d) => !dates.has(d));
    if (name === "Not in my plan" || dates.size < 5 || without.length < 5) return [];
    const mood = mean([...dates]), others = mean(without);
    return [{ name, days: dates.size, mood, others, difference: mood - others }];
  }).sort((a, b) => b.difference - a.difference);
}

/** Month by month: what came in, what was spent in all, what was at hand at the end, and the usual mood. */
export function trends(data: Data, months: string[], now: Date) {
  const today = isoDate(now);
  return months.map((month) => {
    const log = data.spending.filter((s) => s.date.startsWith(month));
    const sum = (kind: Spend["kind"]) => total(log.filter((s) => s.kind === kind).map((s) => s.amount));
    const moods = data.journal.filter((j) => j.mood && j.date.startsWith(month)).map((j) => j.mood);
    const [y, m] = month.split("-").map(Number);
    const end = isoDate(new Date(y, m, 0));
    return {
      month, came: sum("received"), spent: sum("spent"), kept: toCents(sum("received") - sum("spent")),
      atHand: atHand(data, end < today ? end : today),
      mood: moods.length >= 3 ? moods.reduce((a, b) => a + b) / moods.length : null,
    };
  });
}

/** Spending by part of the plan, month by month, the largest first. */
export function byPart(data: Data, months: string[]) {
  const rows = new Map<string, number[]>();
  for (const s of data.spending) {
    const at = months.indexOf(s.date.slice(0, 7));
    if (s.kind !== "spent" || at < 0) continue;
    const name = partOf(data, s);
    if (!rows.has(name)) rows.set(name, months.map(() => 0));
    rows.get(name)![at] += s.amount;
  }
  return [...rows].map(([name, amounts]) => ({ name, amounts: amounts.map(toCents), total: total(amounts) })).sort((a, b) => b.total - a.total);
}

/** What was marked worth it and not, with the names that were marked most. */
export function verdicts(data: Data, from: string, to: string) {
  const marked = data.spending.filter((s) => s.worth && s.date >= from && s.date <= to);
  const side = (worth: "yes" | "no") => {
    const some = marked.filter((s) => s.worth === worth);
    const names = new Map<string, number>();
    for (const s of some) names.set(s.name, (names.get(s.name) ?? 0) + s.amount);
    return { count: some.length, amount: total(some.map((s) => s.amount)), names: [...names].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name) };
  };
  return { yes: side("yes"), no: side("no") };
}

const KIND_WORDS = { spent: "", received: "income", saved: "saved", moved: "moved" };

/** Entries that hold every word asked for, in their name, their part of the plan, their account or their amount. */
export function findEntries(data: Data, query: string): Spend[] {
  const wanted = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!wanted.length) return [];
  const names = new Map(data.accounts.map((a) => [a.id, a.name]));
  return data.spending.filter((s) => {
    const words = `${s.name} ${partOf(data, s)} ${names.get(s.account ?? "") ?? ""} ${KIND_WORDS[s.kind]} ${s.amount}`.toLowerCase();
    return wanted.every((w) => words.includes(w) || (/^\d[\d,]*(\.\d+)?$/.test(w) && s.amount === Number(w.replaceAll(",", ""))));
  });
}

/** A month such as 2026-11 to its last day. */
export const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return isoDate(new Date(y, m, 0));
};

/** What the AI is given to write the look back at a month. */
export function reviewContext(data: Data, month: string, now: Date): string {
  const [y, m] = month.split("-").map(Number);
  const before = isoDate(new Date(y, m - 2, 1)).slice(0, 7);
  const figures = (which: string) => {
    const v = monthView(data, which, now), [t] = trends(data, [which], now);
    return {
      month: which, receivedInAll: t.came, spentInAll: t.spent, spentDayToDay: v.dayToDay, outsidePlan: v.unplanned, atHandAtTheEnd: t.atHand,
      parts: byPart(data, [which]).map((p) => ({ name: p.name, spent: p.total, planned: v.lines.find((l) => l.name === p.name)?.planned })),
    };
  };
  const from = `${month}-01`, to = lastDay(month);
  const log = data.spending.filter((s) => s.date.startsWith(month));
  return JSON.stringify({
    today: isoDate(now), monthIsOver: to < isoDate(now), currency: data.currency,
    thisMonth: figures(month), monthBefore: data.spending.some((s) => s.date.startsWith(before)) ? figures(before) : undefined,
    largest: log.filter((s) => s.kind === "spent").sort((a, b) => b.amount - a.amount).slice(0, 8).map((s) => ({ date: s.date, name: s.name, amount: s.amount, part: partOf(data, s), worth: s.worth })),
    verdicts: verdicts(data, from, to),
    // Leaves no trace of the journal unless the user shares it.
    ...(data.shareJournal && {
      moodsWithEachPart: lifts(data, from, to).map((l) => ({ name: l.name, days: l.days, moodOutOf5: l.mood, otherDays: l.others })),
      journal: data.journal.filter((j) => j.date.startsWith(month) && (j.mood || j.text.trim())).map((j) => ({ date: j.date, mood: MOODS[j.mood], text: j.text })),
    }),
  });
}
