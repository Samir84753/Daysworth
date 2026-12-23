// Bills, income and debt payments that come round again. Nothing is stored about them: the log says what was paid.
import { debtOwed, isoDate, type Data, type Per } from "./finance.ts";
import type { Spend } from "./month.ts";

export interface Due {
  id: string;
  list: "income" | "expenses" | "debts";
  kind: "spent" | "received";
  name: string;
  amount: number;
  per: Per;
  date: string;
  account?: string;
}

const local = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8)));
const addDays = (iso: string, days: number) => {
  const d = local(iso);
  d.setDate(d.getDate() + days);
  return isoDate(d);
};

/** Keeps the day of the month, or the last day of a shorter one: 31 January, 28 February, 31 March. */
export function addPeriods(iso: string, per: Per, times: number): string {
  if (per === "week" || per === "fortnight") return addDays(iso, times * (per === "week" ? 7 : 14));
  const d = local(iso);
  const month = new Date(d.getFullYear(), d.getMonth() + times * (per === "year" ? 12 : 1), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  return isoDate(new Date(month.getFullYear(), month.getMonth(), Math.min(d.getDate(), last)));
}

/** How many days early an entry may be and still count for the date it was due. */
const EARLY: Record<Per, number> = { week: 2, fortnight: 4, month: 10, year: 60 };

/**
 * When it is due next: one period after it was last logged, or the first date from "next" on with nothing logged for it.
 * Null when it was never logged and has no date.
 */
export function nextDue(entry: { id: string; next?: string }, per: Per, spending: Spend[]): string | null {
  const logged = spending.filter((s) => s.part === entry.id && (s.kind === "spent" || s.kind === "received")).map((s) => s.date).sort();
  if (!entry.next) return logged.length ? addPeriods(logged.at(-1)!, per, 1) : null;
  for (let n = 0; ; n++) {
    const from = addDays(addPeriods(entry.next, per, n), -EARLY[per]);
    const to = addDays(addPeriods(entry.next, per, n + 1), -EARLY[per]);
    if (!logged.some((date) => date >= from && date < to)) return addPeriods(entry.next, per, n);
  }
}

/** Everything due up to a date, oldest first. An entry that is several periods behind shows its oldest one. */
export function dueUntil(data: Data, until: string, today: string): Due[] {
  const own = data.accounts.filter((a) => a.type !== "person");
  const usual = (id: string) => data.spending.findLast((s) => s.part === id && own.some((a) => a.id === s.account))?.account;
  const bank = own.find((a) => a.type === "bank") ?? own[0];
  const items = [
    ...data.income.map((e) => ({ entry: e, list: "income" as const, kind: "received" as const, per: e.per, amount: e.amount })),
    ...data.expenses.filter((e) => e.bill !== false).map((e) => ({ entry: e, list: "expenses" as const, kind: "spent" as const, per: e.per, amount: e.amount })),
    ...data.debts.map((e) => ({ entry: e, list: "debts" as const, kind: "spent" as const, per: "month" as const, amount: Math.min(e.payment, debtOwed(e, data.spending, today)) })),
  ];
  return items.flatMap(({ entry, ...rest }) => {
    const date = rest.amount > 0 ? nextDue(entry, rest.per, data.spending) : null;
    if (!date || date > until) return [];
    const account = usual(entry.id) ?? bank?.id;
    return [{ ...rest, id: entry.id, name: entry.name, date, ...(account && { account }) }];
  }).sort((a, b) => a.date.localeCompare(b.date));
}
