import assert from "node:assert/strict";
import { test } from "node:test";
import { accountBalance, debtOwed, emptyData, goalSaved, type Data, type Goal } from "./finance.ts";
import type { Spend } from "./month.ts";
import { apply, isDate, organise, readAnswer, readIdeas, atOnce, type Change } from "./organise.ts";

const today = "2026-12-23";
const data: Data = {
  ...emptyData,
  accounts: [{ id: "bank", name: "Everyday", type: "bank", opening: 1000 }, { id: "cash", name: "Wallet", type: "cash", opening: 50 }],
  income: [{ id: "pay", name: "Salary", amount: 3000, per: "month" }],
  expenses: [{ id: "out", name: "Eating out", amount: 200, per: "month", bill: false }],
  goals: [{ id: "trip", name: "Trip", target: 500, saved: 100, by: "2027-06-30" }],
  debts: [{ id: "loan", name: "Loan", balance: 900, rate: 0, payment: 100 }],
  spending: [
    { id: "a", date: "2026-12-01", kind: "spent", name: "Pizza", amount: 20, part: "out", account: "cash" },
    { id: "b", date: "2026-12-02", kind: "spent", name: "Shoes", amount: 60, part: null, account: "bank" },
  ],
};
const run = (...lines: unknown[]) => organise(lines, data, data, today);
const added = (...lines: unknown[]) => { const r = run(...lines); assert.deepEqual(r.problems, []); return r.changes.map((c) => c.after as Spend); };

test("splits the answer from its changes, even when the block is cut off", () => {
  assert.deepEqual(readAnswer('Noted.\n\n```changes\n{"do":"log"}\n\n{"do":"x"}\n```\n'), { text: "Noted.", lines: [{ do: "log" }, { do: "x" }] });
  assert.deepEqual(readAnswer('Noted.\n```changes\n{"do":"log"}\n{"do":"lo'), { text: "Noted.", lines: [{ do: "log" }, '{"do":"lo'] });
  assert.deepEqual(readAnswer("Just advice."), { text: "Just advice.", lines: [] });
});

test("files spending under the plan, today, on the account usually used for it", () => {
  const [lunch] = added({ do: "log", kind: "spent", name: "Lunch", amount: 12.345, part: "eating OUT" });
  assert.deepEqual({ ...lunch, id: "" }, { id: "", date: today, kind: "spent", name: "Lunch", amount: 12.35, part: "out", account: "cash" });
  assert.equal(added({ do: "log", kind: "spent", name: "shoes", amount: 5 })[0].account, "bank");
  assert.equal(added({ do: "log", kind: "moved", name: "Top up", amount: 5, part: "Wallet" })[0].account, "bank");
  assert.equal(added({ do: "log", kind: "spent", name: "Pen", amount: 5, part: "Stationery" })[0].part, null);
});

test("an account added in the same message can be used straight away", () => {
  const { changes, problems } = run({ do: "account", name: "Card", type: "credit", balance: 300 }, { do: "log", kind: "moved", name: "Pay card", amount: 100, part: "card", account: "Everyday" });
  assert.deepEqual(problems, []);
  const next = apply(data, changes);
  assert.deepEqual(next.accounts.map((a) => accountBalance(a, next.spending)), [840, 30, -300]);
});

test("saying what is there now is not counted on top of the log", () => {
  const same = apply(data, run({ do: "account", name: "Everyday", newName: "Main", balance: 500 }, { do: "debt", name: "Loan", owed: 700 }, { do: "goal", name: "Trip", saved: 300 },
    { do: "log", kind: "moved", name: "Top up", amount: 45, part: "Wallet", account: "Main" }, { do: "log", kind: "spent", name: "Loan", amount: 100, part: "Loan", account: "Main" },
    { do: "log", kind: "saved", name: "Trip", amount: 50, part: "Trip" }).changes);
  assert.deepEqual([same.accounts.map((a) => [a.name, accountBalance(a, same.spending)]), debtOwed(same.debts[0], same.spending, today), goalSaved(same.goals[0], same.spending)],
    [[["Main", 500], ["Wallet", 75]], 700, 300]);
  const next = apply(data, run({ do: "account", name: "Wallet", balance: 75 }, { do: "goal", name: "Trip", saved: 250 }, { do: "debt", name: "Loan", owed: 640 }).changes);
  assert.equal(accountBalance(next.accounts[1], next.spending), 75);
  assert.equal(goalSaved(next.goals[0] as Goal, next.spending), 250);
  assert.equal(debtOwed(next.debts[0], next.spending, today), 640);
  assert.equal(next.debts[0].payment, 100);
});

test("corrects and removes only what the AI saw, whatever has moved since", () => {
  const since = { ...data, spending: [{ ...data.spending[0], id: "new" }, ...data.spending] };
  const { changes } = organise([{ do: "log", ref: 1, amount: 66 }, { do: "delete", ref: 0 }], since, data, today);
  assert.deepEqual(changes.map((c: Change) => [c.id, (c.after as Spend | undefined)?.amount, (c.after as Spend | undefined)?.name]), [["b", 66, "Shoes"], ["a", undefined, undefined]]);
  assert.deepEqual(apply(apply(since, changes), changes, true).spending.map((s) => s.id).sort(), ["a", "b", "new"]);
});

test("adds to a journal day and keeps its words and photos", () => {
  const day = { ...data, journal: [{ date: today, mood: 2, text: "Tired.", photos: ["1.jpg"] }] };
  const { changes } = organise([{ do: "journal", mood: 4, text: "Better by evening." }], day, day, today);
  assert.deepEqual(changes[0].after, { date: today, mood: 4, text: "Tired.\n\nBetter by evening.", photos: ["1.jpg"] });
});

test("anything unsound is left out and said, and the rest still counts", () => {
  const { changes, problems } = run(
    "{broken", { do: "log", kind: "spent", name: "Lunch" }, { do: "log", kind: "spent", name: "Bus", amount: -4 }, { do: "log", kind: "spent", name: "Tea", amount: "12" },
    { do: "log", kind: "spent", name: "Taxi", amount: 9, date: "2027-01-01" }, { do: "log", kind: "spent", name: "Cab", amount: 9, date: "2026-02-31" },
    { do: "log", kind: "spent", name: "Milk", amount: 2, account: "Nowhere bank" }, { do: "log", kind: "moved", name: "Move", amount: 5, part: "Everyday", account: "Everyday" },
    { do: "goal", name: "House", target: 9000 }, { do: "hack", name: "x" }, { do: "delete", what: "bill", name: "Gym" }, { do: "delete", ref: 99 }, null,
    { do: "log", kind: "spent", name: "Bread", amount: 3 },
  );
  assert.equal(problems.length, 13);
  assert.deepEqual(changes.map((c) => (c.after as Spend).name), ["Bread"]);
  assert.ok(isDate("2028-02-29") && !isDate("2027-02-29") && !isDate(20261223));
});

test("money between people is kept as an account for each person", () => {
  const data: Data = { ...emptyData, accounts: [{ id: "b", name: "Bank", type: "bank", opening: 1_000 }] };
  const lines = [
    { do: "account", name: "Ram", type: "person" },
    { do: "log", kind: "moved", name: "Lent to Ram", amount: 500, part: "Ram" },
    { do: "account", name: "Sita", type: "person" },
    { do: "log", kind: "spent", name: "Dinner", amount: 300, account: "Sita" },
    { do: "log", kind: "spent", name: "Tea", amount: 20 },
    { do: "account", name: "Hari", type: "person", balance: -1_200 },
  ];
  const { changes, problems } = organise(lines, data, data, "2026-12-23");
  assert.deepEqual(problems, []);
  const after = apply(data, changes);
  assert.deepEqual(after.accounts.map((a) => [a.name, accountBalance(a, after.spending)]), [["Bank", 480], ["Ram", 500], ["Sita", -300], ["Hari", -1_200]]);
});

test("dates in the calendar of Nepal are converted", () => {
  const { changes } = organise([{ do: "log", kind: "spent", name: "Tea", amount: 20, date: "2083-09-05" }], emptyData, emptyData, "2026-12-23");
  assert.equal((changes[0].after as Spend).date, "2026-12-20");
});

test("ideas are kept apart from records, and unusable ones are dropped", () => {
  const { ideas, rest } = readIdeas([
    { do: "whatif", name: "Bike", way: "out", amount: 300_000, every: "once", date: "2027-03-01" },
    { do: "whatif", name: "Raise", way: "in", amount: 5_000, every: "month", date: "soon", until: "2027-12-31" },
    { do: "whatif", name: "Nothing", amount: 0 }, { do: "log" }, "x",
  ], "2026-12-23");
  assert.deepEqual(ideas.map(({ id: _, ...i }) => i), [
    { name: "Bike", way: "out", amount: 300_000, every: "once", date: "2027-03-01", on: true },
    { name: "Raise", way: "in", amount: 5_000, every: "month", date: "2026-12-23", until: "2027-12-31", on: true },
  ]);
  assert.deepEqual(rest, [{ do: "log" }, "x"]);
});

test("something logged before is filed at once, and anything else is left to the AI", () => {
  const data: Data = {
    ...emptyData, currency: "NPR",
    accounts: [{ id: "b", name: "Bank", type: "bank", opening: 0 }, { id: "c", name: "Cash", type: "cash", opening: 0 }],
    expenses: [{ id: "e", name: "Eating out", amount: 1, per: "month", bill: false }],
    spending: [{ id: "1", date: "2026-12-01", kind: "spent", name: "Milk tea", amount: 25, part: "e", account: "c" }],
  };
  const quick = (text: string) => { const now = atOnce(text, data, "2026-12-23"); assert.ok(!now || now.sure); const s = now?.change.after as Spend | undefined; return s && [s.name, s.amount, s.part, s.account, s.date]; };
  const tea = (amount: number, account = "c") => ["Milk tea", amount, "e", account, "2026-12-23"];
  assert.deepEqual(quick("milk tea 20"), tea(20));
  assert.deepEqual(quick("20 for milk tea"), tea(20));
  assert.deepEqual(quick("spent rs 1,020.5 on Milk Tea from my bank"), tea(1_020.5, "b"));
  assert.deepEqual(quick("Rs.30 milk tea"), tea(30));
  assert.deepEqual(quick("milk tea 2k"), tea(2_000));
  for (const other of ["milk tea", "20", "milk tea 20 yesterday", "20 for milk tea and 30 for bread", "milk tea 20 from Visa", "what if milk tea 20", "milk tea 0"]) {
    assert.equal(quick(other), undefined, other);
  }
});

test("files a new purchase at once as a guess, and leaves everything less plain to the AI", () => {
  const nepal: Data = {
    ...data, currency: "NPR", expenses: [...data.expenses, { id: "rent", name: "Rent", amount: 900, per: "month", bill: true }],
    accounts: [...data.accounts, { id: "w", name: "Phone wallet", type: "bank", opening: 5 }, { id: "ram", name: "Ram", type: "person", opening: 0 }],
  };
  const guess = (text: string, on = nepal) => { const g = atOnce(text, on, today); assert.ok(!g?.sure); const s = g?.change.after as Spend | undefined; return s && [s.name, s.amount, s.part, s.kind, s.date]; };
  const spent = (name: string, amount: number, part: string | null = null) => [name, amount, part, "spent", today];
  assert.deepEqual(guess("160 for momo"), spent("Momo", 160));
  assert.deepEqual(guess("milk and bread 300"), spent("Milk and bread", 300));
  assert.deepEqual(guess("Rs 1,200 phone case"), spent("Phone case", 1200));
  assert.deepEqual(guess("bought birthday cake 1.5k"), spent("Birthday cake", 1500));
  assert.deepEqual(guess("rent 900"), spent("Rent", 900, "rent"));
  assert.deepEqual(guess("eating out 40 from wallet"), spent("Eating out", 40, "out"));
  assert.equal((atOnce("taxi 40 from wallet", nepal, today)!.change.after as Spend).account, "cash");
  for (const other of [
    "Ram 500", "lent sita 500", "500 from mum", "got 500", "salary 3000", "trip 200", "phone wallet 500", "bank 52000", "groceries budget 16000", "lunch with sita 500", "momo 160 yesterday",
    "2 coffees 300", "20 usd for tea", "$20 for tea", "€20 for tea", "can i afford shoes 3000", "momo 160?", "netflix 500 a month", "moved 500", "mood 4", "gym every month 900", "momo 0", "split dinner 900",
  ]) assert.equal(guess(other), undefined, other);
  assert.deepEqual(guess("$20 for juice", { ...data, currency: "USD" }), spent("Juice", 20));
  assert.equal(guess("coffee 20", { ...emptyData }), undefined, "while setting up");
});
