// The next months, day by day: what comes in, what goes out, and what an idea would change.
import { addPeriods, nextDue } from "./due.ts";
import { debtOwed, isoDate, monthly, toCents, type Data, type Per } from "./finance.ts";
import { atHand, dayToDay } from "./worth.ts";

/** Something the user is only thinking about. It never touches the records. */
export interface WhatIf {
  id: string;
  name: string;
  way: "out" | "in";
  amount: number;
  every: "once" | Per;
  /** YYYY-MM-DD. For something regular, the first time. */
  date: string;
  /** The last day it can happen. */
  until?: string;
  on: boolean;
}
export interface Point { date: string; money: number }

/**
 * Money at hand on each of the coming days.
 * Bills and income fall on their due dates. Those without one, and day-to-day spending, are spread evenly.
 * Goals stay in the accounts, so they change nothing here.
 */
export function ahead(data: Data, now: Date, days: number, ideas: WhatIf[] = []): { points: Point[]; debtsEnd: { name: string; date: string }[] } {
  const today = isoDate(now);
  const day = (n: number) => isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n));
  const last = day(days);
  const moves = new Map<string, number>();
  const move = (date: string, amount: number) => moves.set(date, (moves.get(date) ?? 0) + amount);
  // Whatever is late is expected tomorrow.
  const soon = (date: string) => (date <= today ? day(1) : date);
  const repeat = (from: string, per: Per, until: string, each: (date: string) => unknown) => {
    for (let n = 0, date = from; date <= until; date = addPeriods(from, per, ++n)) if (each(date) === false) return;
  };

  let evenly = -dayToDay(data, today);
  for (const { entry, sign } of [
    ...data.income.map((entry) => ({ entry, sign: 1 })),
    ...data.expenses.filter((e) => e.bill !== false).map((entry) => ({ entry, sign: -1 })),
  ]) {
    const due = nextDue(entry, entry.per, data.spending);
    if (due) repeat(due, entry.per, last, (date) => move(soon(date), sign * entry.amount));
    else evenly += (sign * monthly(entry.amount, entry.per) * 12) / 365;
  }

  const debtsEnd: { name: string; date: string }[] = [];
  for (const debt of data.debts) {
    let owed = debtOwed(debt, data.spending, today);
    if (owed <= 0) continue;
    // Looks past the end of the line, so a debt that ends later still has its date.
    repeat(nextDue(debt, "month", data.spending) ?? addPeriods(today, "month", 1), "month", addPeriods(today, "year", 40), (date) => {
      const pay = Math.min(debt.payment, owed);
      if (pay <= 0) return false;
      if (date <= last) move(soon(date), -pay);
      owed = (owed - pay) * (1 + debt.rate / 1200);
      if (owed >= 0.01) return true;
      debtsEnd.push({ name: debt.name, date: soon(date) });
      return false;
    });
  }

  for (const idea of ideas) {
    const amount = idea.way === "in" ? idea.amount : -idea.amount;
    if (idea.every === "once") move(soon(idea.date), amount);
    else repeat(idea.date, idea.every, idea.until && idea.until < last ? idea.until : last, (date) => { if (date > today) move(date, amount); });
  }

  let money = atHand(data, today);
  const points = [{ date: today, money }];
  for (let n = 1; n <= days; n++) {
    money += evenly + (moves.get(day(n)) ?? 0);
    points.push({ date: day(n), money: toCents(money) });
  }
  return { points, debtsEnd };
}

export const lowest = (points: Point[]) => points.reduce((low, p) => (p.money < low.money ? p : low));
/** The first day there is less than nothing. */
export const runsOut = (points: Point[]) => points.find((p) => p.money < 0)?.date;

/** Each goal with a date ahead, and whether the money at hand then covers it and every goal before it. */
export function goalsAhead(data: Data, points: Point[], need: (goal: Data["goals"][number]) => number) {
  let asked = 0;
  return data.goals.filter((g) => g.by > points[0].date && g.by <= points.at(-1)!.date && need(g) > 0).sort((a, b) => a.by.localeCompare(b.by)).map((goal) => {
    asked += goal.target;
    const money = points.find((p) => p.date === goal.by)!.money;
    return { goal, short: Math.max(0, toCents(asked - money)) };
  });
}
