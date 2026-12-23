import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutExamples } from "./examples.ts";
import { emptyData, type Data } from "./finance.ts";

const data: Data = {
  ...emptyData, currency: "NPR",
  accounts: [{ id: "mock-cash", name: "Cash", type: "cash", opening: 10 }, { id: "a1", name: "My bank", type: "bank", opening: 500 }],
  expenses: [{ id: "mock-food", name: "Eating out", amount: 100, per: "month" }],
  spending: [
    { id: "mock-1", date: "2026-07-02", kind: "spent", name: "Rent", amount: 9, part: null },
    { id: "s1", date: "2026-12-23", kind: "spent", name: "Tea", amount: 20, part: "mock-food", account: "mock-cash" },
    { id: "s2", date: "2026-12-24", kind: "spent", name: "Bus", amount: 30, part: null, account: "a1" },
  ],
  journal: [
    { date: "2026-12-22", mood: 4, text: "Made up", photos: ["1.jpg", "2.jpg"] },
    { date: "2026-12-23", mood: 3, text: "Mine", photos: ["2.jpg"] },
  ],
  chat: [{ role: "user", content: "Tea 20", date: "2026-12-23" }],
};

test("clearing the examples keeps what the user added as it is", () => {
  const { data: left, entries, days, photos } = withoutExamples(data, "2026-12-25");
  assert.equal(entries, 3);
  assert.equal(days, 1);
  assert.deepEqual(photos, ["1.jpg"]);
  assert.deepEqual(left.accounts.map((a) => a.id), ["a1"]);
  assert.deepEqual(left.expenses, []);
  assert.deepEqual(left.spending, data.spending.slice(1));
  assert.deepEqual(left.journal.map((j) => j.date), ["2026-12-23"]);
  assert.deepEqual([left.chat, left.currency], [data.chat, "NPR"]);
});

test("without examples nothing changes, however old the journal", () => {
  const own = withoutExamples(data, "2026-12-25").data;
  const older = { ...own, journal: [{ date: "2020-01-01", mood: 1, text: "Old" }, ...own.journal] };
  const again = withoutExamples(older, "2026-12-25");
  assert.equal(again.data, older);
  assert.equal(again.entries + again.days + again.photos.length, 0);
});
