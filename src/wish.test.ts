import assert from "node:assert/strict";
import { test } from "node:test";
import { advisorContext, emptyData, type Data } from "./finance.ts";
import { apply, atOnce, organise } from "./organise.ts";
import { again, ready, settledWishes, sleepUntil, wanted, weigh, type Wish } from "./wish.ts";

const TODAY = "2026-12-23", now = new Date(2026, 11, 23, 12);
const wish: Wish = { id: "w1", name: "Headphones", amount: 12000, part: "fun", date: "2026-12-20", until: TODAY };
// Bills of 30,000 a month: a day costs about 986.
const data: Data = {
  ...emptyData, currency: "NPR",
  accounts: [{ id: "bank", name: "Bank", type: "bank", opening: 100000 }],
  income: [{ id: "pay", name: "Salary", amount: 60000, per: "month" }],
  expenses: [{ id: "rent", name: "Rent", amount: 30000, per: "month", bill: true }, { id: "fun", name: "Fun", amount: 5000, per: "month", bill: false }],
  spending: [["Game", "no"], ["Cinema", "yes"], ["Book", "yes"], ["Game", "no"]].map(([name, worth], i) => ({ id: `s${i}`, date: `2026-11-0${i + 1}`, kind: "spent" as const, name, amount: 500, part: "fun", worth: worth as "yes" | "no" })),
  journal: [{ date: "2026-12-20", mood: 1, text: "" }],
  wishes: [wish],
};
const log = (name: string, date = TODAY) => ({ id: name + date, date, kind: "spent" as const, name, amount: 11500, part: null });

test("a wish waits, comes back, and is settled by buying it or letting it go", () => {
  assert.equal(sleepUntil(data, 2000, TODAY), "2026-12-26");
  assert.equal(sleepUntil(data, 12000, TODAY), "2026-12-30");
  assert.equal(sleepUntil(emptyData, 12000, TODAY), "2026-12-26");
  assert.deepEqual(ready(data, TODAY), [wish]);
  assert.deepEqual(ready(data, "2026-12-22"), []);
  assert.deepEqual(ready({ ...data, wishes: [again(wish, TODAY)] }, TODAY), []);
  // Bought: the log says so, whatever was paid. Undoing the entry brings the wish back. An older one of the same name does not count.
  assert.deepEqual(wanted({ ...data, spending: [...data.spending, log("headphones ")] }), []);
  assert.equal(wanted({ ...data, spending: [...data.spending, log("Headphones", "2026-12-19")] }).length, 1);
  const gone = { ...data, wishes: [{ ...wish, dropped: TODAY }] };
  assert.deepEqual(wanted(gone), []);
  assert.deepEqual(settledWishes(gone, TODAY), { gone: 1, kept: 12000, days: 12, since: TODAY, bought: 0 });
});

test("what there is to weigh comes from the user's own records", () => {
  const w = weigh(data, wish, now);
  assert.deepEqual([w.slept, w.days, w.left, w.part, w.mood], [3, 12, 18000, "Fun", 1]);
  assert.deepEqual(w.marked, { count: 4, yes: 2, regrets: ["Game"] });
  assert.equal(w.lift, null);
  // A part that was removed, no income and no verdicts: nothing is made up.
  const bare = weigh({ ...data, income: [], expenses: [], spending: [], journal: [] }, wish, now);
  assert.deepEqual(bare, { slept: 3, days: 0, left: null, part: undefined, marked: null, lift: null, mood: 0 });
});

test("the chat can add a wish, change it and let it go", () => {
  const none = { ...data, wishes: [] };
  const say = (line: object, on: Data = none) => organise([line], on, on, TODAY);
  const { changes: [added] } = say({ do: "wish", name: "Headphones", amount: 12000, part: "fun" });
  assert.deepEqual({ ...added.after, id: "" }, { id: "", name: "Headphones", amount: 12000, part: "fun", date: TODAY, until: "2026-12-30" });
  const later = apply(none, [added]);
  const { changes: [moved] } = say({ do: "wish", name: "headphones", until: "2027-01-05" }, later);
  assert.equal(moved.id, added.id);
  assert.equal((moved.after as Wish).until, "2027-01-05");
  const { changes: [gone] } = say({ do: "wish", name: "Headphones", dropped: true }, later);
  assert.equal((gone.after as Wish).dropped, TODAY);
  // Wanting it again after letting it go is a new wish.
  const { changes: [fresh] } = say({ do: "wish", name: "Headphones", amount: 9000 }, apply(later, [gone]));
  assert.ok(!fresh.before && fresh.id !== added.id);
  assert.match(say({ do: "wish", name: "Headphones" }).problems[0], /price/);
  assert.match(say({ do: "wish", name: "Headphones", dropped: true }).problems[0], /not found/);
});

test("wanting something is not buying it", () => {
  for (const text of ["want headphones 12000", "I want headphones for 12,000", "thinking of new shoes 4000", "tempted by headphones 12000", "wish headphones 12000"]) assert.equal(atOnce(text, data, TODAY), null, text);
  const context = JSON.parse(advisorContext(data, now));
  assert.deepEqual(context.wishes, [{ name: "Headphones", amount: 12000, part: "Fun", wantedOn: "2026-12-20", comesBackOn: TODAY }]);
});
