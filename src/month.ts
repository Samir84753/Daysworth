import { debtPayment, goalPerMonth, isoDate, monthly, toCents, total, type Data } from "./finance.ts";

/** One line in the money log. */
export interface Spend {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** "saved" is set aside for a goal and stays in its account; "moved" goes between two accounts. */
  kind: "spent" | "received" | "saved" | "moved";
  name: string;
  amount: number;
  /** The expense, debt, income, goal or receiving account. Null, or an id that was deleted, means "not in my plan". */
  part: string | null;
  /** The account it was paid from or into. For "moved", the account it left. */
  account?: string;
  worth?: "yes" | "no";
}

export interface JournalDay {
  /** YYYY-MM-DD */
  date: string;
  /** Index into MOODS; 0 is not noted. */
  mood: number;
  text: string;
  /** File names in the photos folder. */
  photos?: string[];
  /** The look back at a month, kept on its last day. */
  review?: string;
}

export const MOODS = ["", "Rough", "Low", "Okay", "Good", "Great"];

function median(numbers: number[]) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return toCents(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

export function partOf(data: Data, s: Spend): string {
  if (s.kind === "received") return data.income.find((e) => e.id === s.part)?.name ?? "Extra income";
  if (s.kind === "moved") return data.accounts.find((a) => a.id === s.part)?.name ?? "an account since removed";
  if (s.kind === "saved") return data.goals.find((g) => g.id === s.part)?.name ?? "A goal since removed";
  return [...data.expenses, ...data.debts].find((e) => e.id === s.part)?.name ?? "Not in my plan";
}

export const accountOf = (data: Data, s: Spend) => data.accounts.find((a) => a.id === s.account)?.name;

/**
 * Everything the app says about one month (YYYY-MM).
 * shortcut: past months are compared with today's plan, keep plan versions if people need the old one.
 */
export function monthView(data: Data, month: string, today: Date) {
  const [year, m] = month.split("-").map(Number);
  const length = new Date(year, m, 0).getDate();
  const isCurrent = isoDate(today).startsWith(month);
  const log = data.spending.filter((s) => s.date.startsWith(month));
  const sum = (test: (s: Spend) => boolean) => total(log.filter(test).map((s) => s.amount));

  const dayBefore = isoDate(new Date(year, m - 1, 0));
  // No type means the entry predates the money log: count it, rather than overstate what is left.
  const lines = [
    ...data.expenses.map((e) => ({ id: e.id, name: e.name, planned: toCents(monthly(e.amount, e.per)), fixed: e.bill !== false, debt: false })),
    ...data.debts.map((d) => ({ id: d.id, name: d.name, planned: debtPayment(d, data.spending, dayBefore), fixed: true, debt: true })),
  ].map((line) => ({ ...line, spent: sum((s) => s.kind === "spent" && s.part === line.id) }));
  const known = new Set(lines.map((l) => l.id));
  const fixedIds = new Set(lines.filter((l) => l.fixed).map((l) => l.id));

  const income = total(data.income.map((e) => monthly(e.amount, e.per)));
  const bills = total(data.expenses.filter((e) => e.bill !== false).map((e) => monthly(e.amount, e.per)));
  const debtPayments = total(lines.filter((l) => l.debt).map((l) => l.planned));
  const end = isCurrent ? today : new Date(year, m - 1, length);
  const goals = data.goals.map((g) => ({
    need: goalPerMonth(g, end, data.spending) ?? 0,
    moved: sum((s) => s.kind === "saved" && s.part === g.id),
  }));
  const goalNeed = total(goals.map((g) => g.need));
  const moved = sum((s) => s.kind === "saved");
  const movedElsewhere = moved - total(goals.map((g) => g.moved));

  const unplanned = sum((s) => s.kind === "spent" && !known.has(s.part ?? ""));
  // Planned income counts from day one, so logging its arrival adds only what came on top.
  const plannedIncome = data.income.map((e) => ({
    planned: monthly(e.amount, e.per),
    logged: sum((s) => s.kind === "received" && s.part === e.id),
  }));
  const received = total([
    sum((s) => s.kind === "received"),
    ...plannedIncome.map((e) => -Math.min(e.planned, e.logged)),
  ]);
  // Planned amounts are spoken for from day one; logging more than planned takes the difference.
  const setAside = total([
    ...lines.filter((l) => l.fixed).map((l) => Math.max(l.planned, l.spent)),
    ...goals.map((g) => Math.max(g.need, g.moved)),
    movedElsewhere,
  ]);
  const dayToDay = total([...lines.filter((l) => !l.fixed).map((l) => l.spent), unplanned]);

  const days = Array.from({ length }, (_, i) => {
    const date = `${month}-${String(i + 1).padStart(2, "0")}`;
    const entry = data.journal.find((j) => j.date === date);
    return {
      date,
      spent: sum((s) => s.kind === "spent" && s.date === date && !fixedIds.has(s.part ?? "")),
      mood: entry?.mood ?? 0,
      text: entry?.text ?? "",
      photo: entry?.photos?.[0],
    };
  });
  const hard = days.filter((d) => d.mood === 1 || d.mood === 2).map((d) => d.spent);
  const good = days.filter((d) => d.mood >= 4).map((d) => d.spent);

  return {
    income, bills, debtPayments, goalNeed, received, unplanned, dayToDay, lines, days,
    liveOn: toCents(income - bills - debtPayments - goalNeed),
    left: toCents(income + received - setAside - dayToDay),
    daysLeft: isCurrent ? length - today.getDate() + 1 : 0,
    notWorth: sum((s) => s.worth === "no"),
    /** Usual (median) spending on hard and good days, once there are three of each. */
    moodSpend: hard.length >= 3 && good.length >= 3 ? { hard: median(hard), good: median(good) } : null,
  };
}

const QUESTIONS = [
  "What did you spend money on lately that you were glad about?",
  "Which money decision are you putting off, and why?",
  "What are you saving for, and what would having it change?",
  "What did you nearly buy, and what stopped you?",
  "What would make next month feel easier?",
  "When did money last cause you stress? What happened?",
  "What did today cost you that was not money?",
];

/** Asks about what today's money log shows, or falls back to a question that changes daily. */
export function journalQuestion(data: Data, today: Date, money: (n: number) => string): string {
  const date = isoDate(today);
  const log = data.spending.filter((s) => s.date === date && s.kind === "spent");
  const over = monthView(data, date.slice(0, 7), today).lines.find(
    (l) => !l.fixed && l.spent > l.planned && log.some((s) => s.part === l.id),
  );
  if (over) return `${over.name} is ${money(toCents(over.spent - over.planned))} over plan this month. What was going on?`;
  const regret = log.find((s) => s.worth === "no");
  if (regret) return `You marked ${regret.name} not worth it. What would you do next time?`;
  const dayNumber = Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86_400_000);
  return QUESTIONS[dayNumber % QUESTIONS.length];
}
