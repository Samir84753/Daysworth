import assert from "node:assert/strict";
import { test } from "node:test";
import { addPeriods, dueUntil, nextDue } from "./due.ts";
import { debtOwed, emptyData, paymentsLeft, summarize, type Data, type Debt } from "./finance.ts";
import { monthView, type Spend } from "./month.ts";

let id = 0;
const paid = (date: string, part: string, amount = 100, more: Partial<Spend> = {}): Spend => ({ id: `s${++id}`, date, kind: "spent", name: part, amount, part, ...more });

test("periods keep the day of the month, or the last day of a shorter one", () => {
  assert.equal(addPeriods("2027-01-31", "month", 1), "2027-02-28");
  assert.equal(addPeriods("2027-01-31", "month", 2), "2027-03-31");
  assert.equal(addPeriods("2026-12-23", "month", 1), "2027-01-23");
  assert.equal(addPeriods("2028-02-29", "year", 1), "2029-02-28");
  assert.equal(addPeriods("2026-12-28", "week", 1), "2027-01-04");
});

test("due one period after it was last logged, and never before it was logged once", () => {
  const rent = { id: "rent" };
  assert.equal(nextDue(rent, "month", []), null);
  assert.equal(nextDue(rent, "month", [paid("2026-12-01", "rent"), paid("2026-11-01", "rent"), paid("2026-12-20", "food")]), "2027-01-01");
});

test("with a date set, an early or late payment settles its own period, and a gap is found", () => {
  const rent = { id: "rent", next: "2026-10-01" };
  assert.equal(nextDue(rent, "month", []), "2026-10-01");
  assert.equal(nextDue(rent, "month", [paid("2026-09-28", "rent")]), "2026-11-01");
  assert.equal(nextDue(rent, "month", [paid("2026-10-09", "rent"), paid("2026-12-01", "rent")]), "2026-11-01");
});

const loan: Debt = { id: "loan", name: "Loan", balance: 1200, rate: 0, payment: 500 };
const data: Data = {
  ...emptyData,
  accounts: [{ id: "bank", name: "Bank", type: "bank", opening: 0 }, { id: "cash", name: "Cash", type: "cash", opening: 0 }],
  income: [{ id: "pay", name: "Salary", amount: 3000, per: "month" }],
  expenses: [{ id: "rent", name: "Rent", amount: 900, per: "month", bill: true }, { id: "food", name: "Food", amount: 300, per: "month", bill: false }],
  debts: [loan],
  spending: [
    paid("2026-11-01", "pay", 3000, { kind: "received", account: "bank" }), paid("2026-11-03", "rent", 900, { account: "bank" }),
    paid("2026-11-05", "loan", 500, { account: "bank" }), paid("2026-11-20", "food", 20, { account: "cash" }),
  ],
};

test("lists what is due with its usual account, but not day-to-day spending", () => {
  const due = dueUntil(data, "2026-12-04", "2026-12-04");
  assert.deepEqual(due.map((d) => [d.name, d.date, d.kind, d.account]), [["Salary", "2026-12-01", "received", "bank"], ["Rent", "2026-12-03", "spent", "bank"]]);
});

test("a debt goes down with each payment, ends with a smaller one, then asks for nothing", () => {
  const after = (n: number) => ({ ...data, spending: [...data.spending, ...["2026-12-05", "2027-01-05"].slice(0, n).map((d, i) => paid(d, "loan", [500, 200][i]))] });
  assert.equal(debtOwed(loan, data.spending, "2026-12-04"), 700);
  assert.equal(dueUntil(after(1), "2027-01-05", "2027-01-05").find((d) => d.id === "loan")?.amount, 200);
  assert.equal(debtOwed(loan, after(2).spending, "2027-01-05"), 0);
  assert.ok(!dueUntil(after(2), "2027-06-01", "2027-06-01").some((d) => d.id === "loan"));
  assert.equal(monthView(after(2), "2027-01", new Date(2027, 0, 10)).debtPayments, 200);
  assert.equal(monthView(after(2), "2027-02", new Date(2027, 1, 10)).debtPayments, 0);
  assert.equal(summarize(after(1), new Date(2026, 11, 10)).debts, 220); // and 20 the cash is short
});

test("interest is added by the day, and payments from before the amount was entered are left out", () => {
  const card: Debt = { id: "c", name: "Card", balance: 10000, rate: 36.5, payment: 1000, asOf: "2026-12-01" };
  assert.equal(debtOwed(card, [], "2026-12-11"), 10100);
  assert.equal(debtOwed(card, [paid("2026-11-30", "c", 999), paid("2026-12-11", "c", 1100)], "2026-12-11"), 9000);
  assert.equal(debtOwed(card, [], "2026-11-01"), 10000);
});

test("payments left: exact, with interest, and never", () => {
  assert.equal(paymentsLeft(36000, 0, 6000), 6);
  assert.equal(paymentsLeft(0, 12, 100), 0);
  assert.equal(paymentsLeft(1000, 12, 100), 11); // 10 payments would clear it only without interest
  assert.equal(paymentsLeft(1000, 24, 20), null);
});
