// What money comes to in days: how long it would last, and how long it takes to earn.
import { accountBalance, dayNumber, debtPayment, isoDate, monthly, total, type Data } from "./finance.ts";

const back = (iso: string, days: number) => new Date(Date.parse(iso) - days * 86_400_000).toISOString().slice(0, 10);

/** Money at hand on a date: accounts and cash less what is owed on cards. What people owe is not at hand. */
export function atHand(data: Data, on: string): number {
  const log = data.spending.filter((s) => s.date <= on);
  return total(data.accounts.filter((a) => a.type !== "person").map((a) => accountBalance(a, log)));
}

/** Day-to-day spending per day, as it really was over the last 90 days, or as planned until two weeks are logged. */
export function dayToDay(data: Data, today: string): number {
  const fixed = new Set([...data.expenses.filter((e) => e.bill !== false), ...data.debts].map((e) => e.id));
  const first = data.spending.reduce((min, s) => (s.date < min ? s.date : min), today);
  const days = Math.min(90, dayNumber(today) - dayNumber(first) + 1);
  if (days < 14) return (total(data.expenses.filter((e) => e.bill === false).map((e) => monthly(e.amount, e.per))) * 12) / 365;
  const from = back(today, days);
  return total(data.spending.filter((s) => s.kind === "spent" && !fixed.has(s.part ?? "") && s.date > from && s.date <= today).map((s) => s.amount)) / days;
}

/** What one day of this life costs: day-to-day spending, bills and debt payments. */
export function dayCost(data: Data, today: string): number {
  const bills = data.expenses.filter((e) => e.bill !== false).map((e) => monthly(e.amount, e.per));
  return dayToDay(data, today) + (total([...bills, ...data.debts.map((d) => debtPayment(d, data.spending, today))]) * 12) / 365;
}

/** How long the money at hand would last with nothing coming in, and how that moved in 30 days. Null until both sides are known. */
export function reach(data: Data, now: Date) {
  const today = isoDate(now);
  const cost = dayCost(data, today);
  if (!data.accounts.some((a) => a.type !== "person") || cost <= 0) return null;
  const have = atHand(data, today);
  const days = Math.max(0, Math.floor(have / cost));
  const since = back(today, 30);
  const known = data.spending.some((s) => s.date <= since);
  return { days, cost, have, until: back(today, -days), change: known ? Math.round((have - atHand(data, since)) / cost) : null };
}

/** The working time an amount takes to earn: "25 minutes", "3 hours", "4 working days". Empty without an income. */
export function workTime(data: Data, amount: number): string {
  const perHour = (total(data.income.map((e) => monthly(e.amount, e.per))) * 12) / (data.workHours * 52);
  if (!(perHour > 0) || !Number.isFinite(perHour)) return "";
  const hours = amount / perHour, day = data.workHours / 5;
  const say = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  if (hours * 60 < 1) return "";
  if (hours < 0.96) return say(hours * 60 < 10 ? Math.round(hours * 60) : Math.round(hours * 12) * 5, "minute");
  if (hours < day) return say(Math.round(hours), "hour");
  const days = hours / day;
  return days < 45 ? say(Math.round(days), "working day") : say(Math.round((days * 12) / 260), "month");
}
