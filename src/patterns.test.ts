import assert from "node:assert/strict";
import test from "node:test";
import { emptyData, type Data } from "./finance.ts";
import type { Spend } from "./month.ts";
import { byPart, findEntries, lifts, monthsSoFar, reviewContext, trends, verdicts, yearDays } from "./patterns.ts";

const now = new Date(2026, 11, 23);
const spend = (id: string, date: string, more: Partial<Spend> = {}): Spend => ({ id, date, kind: "spent", name: "Tea", amount: 100, part: "e", account: "b", ...more });
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;
const data: Data = {
  ...emptyData,
  accounts: [{ id: "b", name: "Bank", type: "bank", opening: 1_000 }],
  income: [{ id: "i", name: "Salary", amount: 500, per: "month" }],
  expenses: [{ id: "e", name: "Eating out", amount: 900, per: "month", bill: false }, { id: "r", name: "Rent", amount: 900, per: "month", bill: true }],
  // Ten days with a mood: good with eating out, low without. Rent is a bill, so it says nothing about a day.
  journal: Array.from({ length: 10 }, (_, i) => ({ date: day(i + 1), mood: i < 5 ? 4 : 2, text: "" })),
  spending: [
    ...Array.from({ length: 5 }, (_, i) => spend(`e${i}`, day(i + 1), { worth: i ? "yes" : "no" })),
    ...Array.from({ length: 5 }, (_, i) => spend(`r${i}`, day(i + 1), { part: "r", name: "Rent" })),
    spend("i", day(1), { kind: "received", part: "i", name: "Salary", amount: 2_000 }),
    spend("d", "2026-12-01", { amount: 1_250, name: "Dinner" }),
  ],
};

test("compares days with and without a kind of spending, and stays quiet when there are few", () => {
  assert.deepEqual(lifts(data, "2026-01-01", "2026-12-31"), [{ name: "Eating out", days: 5, mood: 4, others: 2, difference: 2 }]);
  assert.deepEqual(lifts(data, day(2), "2026-12-31"), []);
});

test("adds up months, parts and verdicts", () => {
  const months = monthsSoFar(data, now);
  assert.deepEqual(months, ["2026-11", "2026-12"]);
  assert.deepEqual(trends(data, months, now), [
    { month: "2026-11", came: 2_000, spent: 1_000, kept: 1_000, atHand: 2_000, mood: 3 },
    { month: "2026-12", came: 0, spent: 1_250, kept: -1_250, atHand: 750, mood: null },
  ]);
  assert.deepEqual(byPart(data, months)[0], { name: "Eating out", amounts: [500, 1_250], total: 1_750 });
  const v = verdicts(data, "2026-01-01", "2026-12-31");
  assert.deepEqual([v.yes.count, v.yes.amount, v.no.amount, v.yes.names], [4, 400, 100, ["Tea"]]);
});

test("lays out a year up to today", () => {
  const year = yearDays(data, "2026", now);
  // From the first entry on, so nobody is told about days before they began.
  assert.deepEqual(year.map((m) => [m.month, m.days.length]), [["2026-11", 30], ["2026-12", 23]]);
  assert.deepEqual([year[0].days[0].spent, year[0].days[0].mood], [100, 4]);
  assert.deepEqual(yearDays(data, "2027", now), []);
});

test("finds entries by any mix of name, plan, account and amount", () => {
  assert.equal(findEntries(data, "tea bank").length, 5);
  assert.deepEqual(findEntries(data, "1,250").map((s) => s.name), ["Dinner"]);
  assert.equal(findEntries(data, "eating dinner").length, 1);
  assert.equal(findEntries(data, "  ").length, 0);
});

test("gives the month's figures, and the journal only when it is shared", () => {
  const secret: Data = { ...data, journal: [...data.journal, { date: day(20), mood: 1, text: "Only for me" }] };
  const closed = JSON.parse(reviewContext(secret, "2026-11", now));
  assert.deepEqual([closed.monthIsOver, closed.thisMonth.receivedInAll, closed.thisMonth.spentInAll, closed.monthBefore], [true, 2_000, 1_000, undefined]);
  assert.ok(!JSON.stringify(closed).includes("Only for me") && !("journal" in closed) && !("moodsWithEachPart" in closed));
  assert.equal(JSON.parse(reviewContext({ ...secret, shareJournal: true }, "2026-11", now)).journal.at(-1).text, "Only for me");
});
