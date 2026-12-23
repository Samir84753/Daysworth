import assert from "node:assert/strict";
import test from "node:test";
import { ahead, goalsAhead, lowest, runsOut, type WhatIf } from "./ahead.ts";
import { emptyData, type Data } from "./finance.ts";
import { reach, workTime } from "./worth.ts";

const now = new Date(2026, 11, 23);
const base: Data = {
  ...emptyData,
  accounts: [{ id: "b", name: "Bank", type: "bank", opening: 100_000 }, { id: "p", name: "Ram", type: "person", opening: 5_000 }],
  income: [{ id: "i", name: "Salary", amount: 80_000, per: "month", next: "2027-01-01" }],
  expenses: [
    { id: "r", name: "Rent", amount: 20_000, per: "month", bill: true, next: "2027-01-03" },
    { id: "g", name: "Food", amount: 36_500, per: "year", bill: false },
  ],
};
const at = (points: { date: string; money: number }[], date: string) => points.find((p) => p.date === date)!.money;
const idea = (more: Partial<WhatIf>): WhatIf => ({ id: "w", name: "Bike", way: "out", amount: 90_000, every: "once", date: "2027-01-02", on: true, ...more });

test("follows due dates and spreads the rest, leaving out what people owe", () => {
  const { points } = ahead(base, now, 60);
  assert.equal(points[0].money, 100_000);
  assert.equal(at(points, "2026-12-24"), 99_900);
  assert.equal(at(points, "2027-01-01"), 100_000 - 900 + 80_000);
  assert.equal(at(points, "2027-01-03"), 100_000 - 1_100 + 60_000);
  assert.equal(at(points, "2027-02-01"), 100_000 - 4_000 + 140_000);
});

test("an idea changes the line only from its date, once or regularly, until it ends", () => {
  const plain = ahead(base, now, 100).points;
  const bike = ahead(base, now, 100, [idea({})]).points;
  assert.equal(at(bike, "2027-01-01"), at(plain, "2027-01-01"));
  assert.equal(at(bike, "2027-01-02"), at(plain, "2027-01-02") - 90_000);
  const loan = ahead(base, now, 100, [idea({ every: "month", amount: 1_000, date: "2027-01-15", until: "2027-02-28" })]).points;
  assert.equal(at(loan, "2027-04-01"), at(plain, "2027-04-01") - 2_000);
  assert.equal(at(ahead(base, now, 100, [idea({ way: "in", date: "2026-01-01" })]).points, "2026-12-24"), 99_900 + 90_000);
  const broke = ahead(base, now, 100, [idea({ amount: 180_000 })]).points;
  assert.equal(runsOut(broke), "2027-01-02");
  assert.equal(runsOut(plain), undefined);
  assert.equal(lowest(broke).date, "2027-01-31");
});

test("a debt stops when it is paid off, even after the end of the line", () => {
  const data: Data = { ...base, debts: [{ id: "d", name: "Loan", balance: 2_500, asOf: "2026-12-23", rate: 0, payment: 1_000, next: "2027-01-05" }] };
  const { points, debtsEnd } = ahead(data, now, 20);
  assert.deepEqual(debtsEnd, [{ name: "Loan", date: "2027-03-05" }]);
  assert.equal(at(points, "2027-01-05"), at(ahead(base, now, 20).points, "2027-01-05") - 1_000);
  const never = { ...data, debts: [{ ...data.debts[0], rate: 1200, payment: 10 }] };
  assert.deepEqual(ahead(never, now, 20).debtsEnd, []);
});

test("goals count one after another against the money there is", () => {
  const goal = (name: string, target: number, by: string) => ({ id: name, name, target, saved: 0, by });
  const data: Data = { ...base, goals: [goal("Trek", 100_000, "2027-01-02"), goal("Laptop", 100_000, "2027-01-03"), goal("Later", 1, "2030-01-01")] };
  assert.deepEqual(goalsAhead(data, ahead(data, now, 60).points, (g) => g.target).map((g) => [g.goal.name, g.short]), [["Trek", 0], ["Laptop", 41_100]]);
});

test("says how long money lasts, using the plan first and the real log once there is enough of it", () => {
  // 20,000 a month is 657.53 a day, and food is 100.
  const plan = reach(base, now)!;
  assert.equal(plan.days, Math.floor(100_000 / (240_000 / 365 + 100)));
  assert.equal(plan.change, null);
  const spending = [40, 20, 0].map((ago, i) => ({ id: `s${i}`, date: new Date(Date.UTC(2026, 11, 23 - ago)).toISOString().slice(0, 10), kind: "spent" as const, name: "x", amount: 4_100, part: "g", account: "b" }));
  const real = reach({ ...base, spending }, now)!;
  assert.ok(Math.abs(real.cost - (240_000 / 365 + (3 * 4_100) / 41)) < 0.01);
  assert.equal(real.change, Math.round(-8_200 / real.cost));
  assert.equal(reach({ ...base, accounts: [] }, now), null);
  assert.equal(reach({ ...base, accounts: [{ id: "c", name: "Card", type: "credit", opening: -10 }] }, now)!.days, 0);
});

test("says what a price takes to earn", () => {
  // 80,000 a month at 40 hours a week is 461.54 an hour.
  const said = [20, 230, 500, 2_000, 4_000, 90_000, 900_000].map((n) => workTime(base, n));
  assert.deepEqual(said, ["3 minutes", "30 minutes", "1 hour", "4 hours", "1 working day", "24 working days", "11 months"]);
  assert.equal(workTime({ ...base, income: [] }, 500), "");
});
