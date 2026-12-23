// Things the user wants and sleeps on for a few days, and what there is to know once they come back.
import { dayNumber, isoDate, toCents, total, type Data } from "./finance.ts";
import { monthView } from "./month.ts";
import { lifts, type Lift } from "./patterns.ts";
import { dayCost } from "./worth.ts";

/** Whether it was bought is not stored: the log says so. */
export interface Wish {
  id: string;
  name: string;
  amount: number;
  /** The day-to-day spending it would come under. */
  part: string | null;
  /** The day they first wanted it, and the day it comes back. YYYY-MM-DD */
  date: string;
  until: string;
  /** The day they let it go. */
  dropped?: string;
}

const later = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);

/** Three days, or a week for what costs more than a week of living. */
export const sleepUntil = (data: Data, amount: number, today: string) => later(today, amount > 7 * (dayCost(data, today) || Infinity) ? 7 : 3);
export const again = (wish: Wish, today: string): Wish => ({ ...wish, until: later(today, 7) });

const bought = (data: Data, wish: Wish) =>
  data.spending.find((s) => s.kind === "spent" && s.date >= wish.date && s.name.trim().toLowerCase() === wish.name.trim().toLowerCase());
/** Wanted still: neither bought nor let go. */
export const open = (data: Data, wish: Wish) => !wish.dropped && !bought(data, wish);
export const wanted = (data: Data) => data.wishes.filter((w) => open(data, w)).sort((a, b) => a.until.localeCompare(b.until));
export const ready = (data: Data, today: string) => wanted(data).filter((w) => w.until <= today);

/** What to weigh when it comes back. Whatever cannot be said with some certainty is left out. */
export function weigh(data: Data, wish: Wish, now: Date) {
  const today = isoDate(now), yearAgo = isoDate(new Date(now.getFullYear() - 1, now.getMonth(), now.getDate()));
  const cost = dayCost(data, today);
  const month = monthView(data, today.slice(0, 7), now);
  const part = data.expenses.find((e) => e.id === wish.part)?.name;
  const marked = data.spending.filter((s) => s.kind === "spent" && s.worth && part && s.part === wish.part && s.date >= yearAgo);
  const regrets = [...new Set(marked.filter((s) => s.worth === "no").map((s) => s.name))].slice(-2);
  const lift = part ? lifts(data, yearAgo, today).find((l) => l.name === part) : undefined;
  return {
    slept: Math.max(0, dayNumber(today) - dayNumber(wish.date)),
    days: cost > 0 ? Math.round(wish.amount / cost) : 0,
    left: month.income || month.received ? toCents(month.left - wish.amount) : null,
    part,
    marked: marked.length >= 3 ? { count: marked.length, yes: marked.filter((s) => s.worth === "yes").length, regrets } : null,
    lift: lift && Math.abs(lift.difference) >= 0.3 ? lift as Lift : null,
    /** How the day felt on which they first wanted it. 0 is not noted. */
    mood: data.journal.find((j) => j.date === wish.date)?.mood ?? 0,
  };
}

/** What became of the ones that are settled. */
export function settledWishes(data: Data, today: string) {
  const gone = data.wishes.filter((w) => w.dropped && !bought(data, w));
  const kept = total(gone.map((w) => w.amount)), cost = dayCost(data, today);
  return { gone: gone.length, kept, days: cost > 0 ? Math.round(kept / cost) : 0, since: gone.map((w) => w.dropped!).sort()[0], bought: data.wishes.filter((w) => bought(data, w)).length };
}
