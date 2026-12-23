import assert from "node:assert/strict";
import { test } from "node:test";
import { advisorContext, emptyData, monthly, summarize, type Data } from "./finance.ts";

const today = new Date(2026, 11, 23); // 23 Dec 2026, local time

const data: Data = {
  ...emptyData,
  endpointUrl: "https://ai.example/v1",
  income: [{ id: "1", name: "Salary", amount: 60000, per: "year" }],
  expenses: [
    { id: "2", name: "Rent", amount: 1200, per: "month" },
    { id: "3", name: "Food", amount: 120, per: "week" },
  ],
  assets: [{ id: "4", name: "Savings", amount: 10000 }],
  debts: [{ id: "5", name: "Card", balance: 3000, rate: 22, payment: 150 }],
  goals: [{ id: "6", name: "Holiday", target: 3000, saved: 600, by: "2027-06-30" }],
};

test("converts every period to a monthly amount", () => {
  assert.equal(monthly(1200, "month"), 1200);
  assert.equal(monthly(1200, "year"), 100);
  assert.equal(monthly(120, "week"), 520);
  assert.equal(monthly(600, "fortnight"), 1300);
});

test("totals the month and net worth, counting debt payments as money out", () => {
  const s = summarize(data, today);
  assert.equal(s.income, 5000);
  assert.equal(s.expenses, 1720);
  assert.equal(s.debtPayments, 150);
  assert.equal(s.left, 3130);
  assert.equal(s.netWorth, 7000);
  assert.equal(s.goalsPerMonth, 400); // 2,400 over six months
});

test("nothing entered gives zeros, not NaN", () => {
  const s = summarize(emptyData, today);
  assert.equal(s.left, 0);
  assert.equal(s.netWorth, 0);
  assert.deepEqual(s.goals, []);
});

test("spending more than comes in gives a negative amount left", () => {
  assert.equal(summarize({ ...data, income: [] }, today).left, -1870);
});

test("cents do not drift", () => {
  const cents = [0.1, 0.2].map((amount, i) => ({ id: `${i}`, name: "x", amount, per: "month" as const }));
  assert.equal(summarize({ ...emptyData, income: cents }, today).income, 0.3);
});

test("goals: due this month, date passed, and already reached", () => {
  const goal = (by: string, saved = 0) =>
    summarize({ ...emptyData, goals: [{ id: "g", name: "g", target: 1200, saved, by }] }, today).goals[0].perMonth;
  assert.equal(goal("2026-12-31"), 1200);
  assert.equal(goal("2026-12-23"), 1200);
  assert.equal(goal("2027-01-01"), 1200);
  assert.equal(goal("2026-12-22"), null);
  assert.equal(goal("2026-12-22", 1200), 0);
  assert.equal(goal("2027-12-31", 5000), 0);
});

test("the advisor gets entries and totals, but not settings or ids", () => {
  const context = advisorContext(data, today);
  assert.match(context, /"Rent"/);
  assert.match(context, /"left":3130/);
  assert.match(context, /2026-12-23/);
  assert.doesNotMatch(context, /ai\.example|"id"/);
});
