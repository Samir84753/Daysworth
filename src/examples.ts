// The made-up records someone can look around in before adding their own. Their ids start with "mock-".
import type { Data } from "./finance.ts";

const LISTS = ["accounts", "income", "expenses", "assets", "debts", "goals", "spending"] as const;
const made = (item: { id: string }) => item.id.startsWith("mock-");

/** The records without the made-up ones, how many of those there are, and the photos that go with them. */
export function withoutExamples(data: Data, today: string): { data: Data; entries: number; days: number; photos: string[] } {
  const entries = LISTS.flatMap((list) => data[list] as { id: string }[]).filter(made).length;
  if (!entries) return { data, entries: 0, days: 0, photos: [] };
  // Journal days carry no id. Those from before the user's own first entry came with the examples.
  const first = data.spending.filter((s) => !made(s)).map((s) => s.date).sort()[0] ?? today;
  const journal = data.journal.filter((j) => j.date >= first);
  const own = Object.fromEntries(LISTS.map((list) => [list, (data[list] as { id: string }[]).filter((e) => !made(e))])) as Pick<Data, (typeof LISTS)[number]>;
  const kept = new Set(journal.flatMap((j) => j.photos ?? []));
  return {
    data: { ...data, ...own, journal }, entries, days: data.journal.length - journal.length,
    photos: data.journal.flatMap((j) => j.photos ?? []).filter((name) => !kept.has(name)),
  };
}
