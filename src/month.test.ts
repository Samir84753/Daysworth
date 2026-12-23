import assert from "node:assert/strict";
import { test } from "node:test";
import { accountBalance, advisorContext, emptyData, summarize, type Account, type Data } from "./finance.ts";
import { journalQuestion, monthView, partOf, type Spend } from "./month.ts";

const today = new Date(2026, 11, 23);
let id = 0;
const spent = (date: string, name: string, amount: number, part: string | null, more: Partial<Spend> = {}): Spend =>
  ({ id: `s${++id}`, date, kind: "spent", name, amount, part, ...more });

const data: Data = {
  ...emptyData,
  income: [{ id: "pay", name: "Salary", amount: 3100, per: "month" }],
  expenses: [
    { id: "rent", name: "Rent", amount: 1520, per: "month", bill: true },
    { id: "food", name: "Groceries", amount: 480, per: "month", bill: false },
    { id: "out", name: "Eating out", amount: 160, per: "month", bill: false },
  ],
  debts: [{ id: "card", name: "Card", balance: 2450, rate: 21, payment: 150 }],
  goals: [
    { id: "fund", name: "Fund", target: 6000, saved: 2400, by: "2027-12-31" },
    { id: "trip", name: "Trip", target: 1800, saved: 1200, by: "2027-06-30" },
  ],
  spending: [
    spent("2026-12-05", "Shop", 356, "food"),
    spent("2026-12-20", "Delivery", 182, "out", { worth: "no" }),
    spent("2026-12-23", "Gift", 62, null),
    spent("2026-11-30", "Last month", 999, "food"),
  ],
};

test("left to spend: income minus bills, debts, goals and what was logged", () => {
  const v = monthView(data, "2026-12", today);
  assert.equal(v.liveOn, 1030); // 3,100 - 1,520 - 150 - 400
  assert.equal(v.left, 430); // minus 356 + 182 + 62
  assert.equal(v.daysLeft, 9); // today counts
  assert.equal(v.unplanned, 62);
  assert.equal(v.notWorth, 182);
  assert.deepEqual(v.lines.filter((l) => !l.fixed).map((l) => [l.name, l.planned, l.spent]), [["Groceries", 480, 356], ["Eating out", 160, 182]]);
});

test("logging a bill does not count it twice, and a dearer bill counts in full", () => {
  const log = (amount: number) => monthView({ ...data, spending: [spent("2026-12-01", "Rent", amount, "rent")] }, "2026-12", today).left;
  assert.equal(log(1520), 1030);
  assert.equal(log(1400), 1030);
  assert.equal(log(1600), 950);
});

test("expenses from the earlier version, with no type, count as fixed bills", () => {
  const old = { ...data, spending: [], expenses: [{ id: "x", name: "Rent", amount: 1000, per: "month" as const }] };
  assert.equal(monthView(old, "2026-12", today).left, 1550);
});

test("extra income adds, and moving planned money to a goal changes nothing", () => {
  const extra: Spend = { id: "e", date: "2026-12-02", kind: "received", name: "Bonus", amount: 200, part: null };
  const move = (amount: number): Spend => ({ id: "m", date: "2026-12-02", kind: "saved", name: "To fund", amount, part: "fund" });
  const left = (...spending: Spend[]) => monthView({ ...data, spending }, "2026-12", today).left;
  assert.equal(left(extra), 1230);
  assert.equal(left(move(300)), 1030);
  assert.equal(left(move(500)), 830); // 200 more than the fund needed
  assert.equal(left({ ...move(50), part: "deleted-goal" }), 980);
});

test("spending on a deleted plan line still counts, as not in the plan", () => {
  const v = monthView({ ...data, spending: [spent("2026-12-02", "Old", 40, "gone")] }, "2026-12", today);
  assert.equal(v.unplanned, 40);
  assert.equal(v.left, 990);
  assert.equal(partOf(data, spent("2026-12-02", "Old", 40, "gone")), "Not in my plan");
});

test("a past month has no days left, and February has the right length", () => {
  assert.equal(monthView(data, "2026-11", today).daysLeft, 0);
  assert.equal(monthView(data, "2028-02", today).days.length, 29);
});

test("mood pattern needs three days of each, and uses the usual day, not the average", () => {
  const moods = [1, 2, 1, 4, 5, 4];
  const journal = moods.map((mood, i) => ({ date: `2026-12-0${i + 1}`, mood, text: "" }));
  const amounts = [50, 80, 900, 10, 0, 20];
  const spending = amounts.map((a, i) => spent(`2026-12-0${i + 1}`, "x", a, "food"));
  assert.deepEqual(monthView({ ...data, journal, spending }, "2026-12", today).moodSpend, { hard: 80, good: 10 });
  assert.equal(monthView({ ...data, journal: journal.slice(1), spending }, "2026-12", today).moodSpend, null);
});

test("a day's bars leave out fixed bills", () => {
  const v = monthView({ ...data, spending: [spent("2026-12-01", "Rent", 1520, "rent"), spent("2026-12-01", "Milk", 4, "food")] }, "2026-12", today);
  assert.equal(v.days[0].spent, 4);
});

test("the journal question follows what happened today", () => {
  const money = (n: number) => `$${n}`;
  const ask = (...spending: Spend[]) => journalQuestion({ ...data, spending }, today, money);
  assert.equal(ask(spent("2026-12-23", "Dinner", 180, "out")), "Eating out is $20 over plan this month. What was going on?");
  assert.equal(ask(spent("2026-12-23", "Taxi", 20, null, { worth: "no" })), "You marked Taxi not worth it. What would you do next time?");
  assert.ok(ask().endsWith("?"));
});

test("the journal reaches the advisor only when it is shared, and only the last 30 days", () => {
  const journal = [
    { date: "2026-12-20", mood: 1, text: "private words", photos: ["1766.jpg"] },
    { date: "2026-10-01", mood: 1, text: "ancient words" },
  ];
  const closed = advisorContext({ ...data, journal, shareJournal: false }, today);
  assert.doesNotMatch(closed, /private words|mood|journal/i);
  const open = advisorContext({ ...data, journal, shareJournal: true }, today);
  assert.match(open, /private words/);
  assert.doesNotMatch(open, /photo|1766/);
  assert.match(open, /"Rough"/);
  assert.doesNotMatch(open, /ancient words/);
});

const bank: Account = { id: "bank", name: "Checking", type: "bank", opening: 1000 };
const visa: Account = { id: "visa", name: "Visa", type: "credit", opening: -200 };
const entry = (kind: Spend["kind"], amount: number, part: string | null, account?: string): Spend =>
  ({ id: `a${++id}`, date: "2026-12-10", kind, name: "x", amount, part, account });

test("an account starts at its opening balance and follows what is logged against it", () => {
  const spending = [
    entry("spent", 50.1, "food", "bank"),
    entry("received", 300.2, "pay", "bank"),
    entry("spent", 80, "out", "visa"),
    entry("moved", 120, "visa", "bank"),
    entry("spent", 999, "food"), // no account chosen
  ];
  assert.equal(accountBalance(bank, spending), 1130.1);
  assert.equal(accountBalance(visa, spending), -160);
  assert.equal(accountBalance(bank, []), 1000);
});

test("money in accounts counts as owned, and a card balance as owed", () => {
  const s = summarize({ ...emptyData, accounts: [bank, visa] }, today);
  assert.deepEqual([s.assets, s.debts, s.netWorth], [1000, 200, 800]);
});

test("setting money aside for a goal, or paying off a card, keeps net worth and what is left the same", () => {
  const base = { ...data, accounts: [bank, visa], spending: [] };
  const after = { ...base, spending: [entry("moved", 200, "visa", "bank"), entry("saved", 300, "fund")] };
  assert.equal(summarize(after, today).netWorth, summarize(base, today).netWorth);
  assert.equal(monthView(after, "2026-12", today).left, monthView(base, "2026-12", today).left);
});

test("logging planned income does not count it twice", () => {
  const left = (...spending: Spend[]) => monthView({ ...data, spending }, "2026-12", today).left;
  assert.equal(left(entry("received", 3100, "pay", "bank")), 1030);
  assert.equal(left(entry("received", 1550, "pay", "bank")), 1030); // half of it so far
  assert.equal(left(entry("received", 3200, "pay", "bank")), 1130);
  assert.equal(left(entry("received", 200, "deleted", "bank")), 1230);
});

test("the advisor sees balances and which account was used", () => {
  const context = advisorContext({ ...data, accounts: [bank, visa], spending: [entry("spent", 80, "out", "visa")] }, today);
  assert.match(context, /"name":"Visa","type":"credit","balance":-280/);
  assert.match(context, /"account":"Visa"/);
});
