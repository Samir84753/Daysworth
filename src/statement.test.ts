import assert from "node:assert/strict";
import { test } from "node:test";
import { accountBalance, emptyData, type Data } from "./finance.ts";
import type { Spend } from "./month.ts";
import { apply } from "./organise.ts";
import { addsUp, balanceFix, compare, hideNumbers, pieces, readRows, splitColumns, statementContext, type Statement } from "./statement.ts";

const today = "2026-12-23";
const spend = (id: string, date: string, name: string, amount: number, more: Partial<Spend> = {}): Spend =>
  ({ id, date, kind: "spent", name, amount, part: null, account: "bank", ...more });
const data: Data = {
  ...emptyData,
  accounts: [{ id: "bank", name: "Everyday", type: "bank", opening: 1000 }, { id: "visa", name: "Visa", type: "credit", opening: 0 }],
  income: [{ id: "pay", name: "Salary", amount: 3000, per: "month" }],
  expenses: [{ id: "out", name: "Eating out", amount: 200, per: "month", bill: false }],
  spending: [
    spend("lunch", "2026-11-03", "Lunch at Noodle House", 12.5), spend("bus1", "2026-11-04", "Bus", 2), spend("bus2", "2026-11-05", "Bus", 2),
    spend("shoes", "2026-11-10", "Shoes", 60), spend("tea", "2026-11-12", "Tea shop", 4, { account: "visa" }), spend("gym", "2026-11-15", "Gym", 30),
    spend("late", "2026-11-29", "Pharmacy", 9),
  ],
};
const text = `Everyday account 001234567890
Opening balance 1,000.00
03/11 NOODLE HOUSE 12.50 987.50
05/11 BUS 2.00
06/11 BUS 2.00
11/11 SHOES LTD 66.00
12/11 TEA SHOP 4.00
20/11 SALARY 3,000.00
25/11 VISA PAYMENT 100.00
Closing balance 3,813.50`;
const answer = `{"opening":1000,"closing":3813.5,"from":"2026-11-01","to":"2026-11-30"}
{"date":"2026-11-03","out":12.5,"text":"NOODLE HOUSE","name":"Noodle House","part":"Eating out"}
{"date":"2026-11-05","out":2,"text":"BUS","name":"Bus"}
{"date":"2026-11-06","out":2,"text":"BUS","name":"Bus"}
{"date":"2026-11-11","out":66,"text":"SHOES LTD","name":"Shoes"}
{"date":"2026-11-12","out":4,"text":"TEA SHOP","name":"Tea shop","part":"Eating out"}
{"date":"2026-11-20","in":3000,"text":"SALARY","name":"Salary","part":"salary"}
{"date":"2026-11-25","out":100,"text":"VISA PAYMENT","name":"Card payment","part":"Visa"}`;
const bank = data.accounts[0];

test("finds what matches, what is missing, wrong, misplaced or not on the statement", () => {
  const read = readRows([answer], text, today);
  assert.equal(addsUp(read, bank), true);
  const check = compare(read, data, bank);
  assert.equal(check.matched, 3);
  assert.deepEqual(check.missing.map((c) => { const { id: _, ...s } = c.after as Spend; return s; }), [
    { date: "2026-11-20", name: "Salary", amount: 3000, kind: "received", part: "pay", account: "bank" },
    { date: "2026-11-25", name: "Card payment", amount: 100, kind: "moved", part: "visa", account: "bank" },
  ]);
  assert.deepEqual(check.different.map((c) => [c.id, (c.after as Spend).amount]), [["shoes", 66]]);
  assert.deepEqual(check.elsewhere.map((c) => [c.id, (c.after as Spend).account]), [["tea", "bank"]]);
  assert.deepEqual(check.extra.map((c) => c.id), ["gym", "late"]);

  // Saved, the account ends the month on the bank's figure once what the bank has not seen is set aside, and a second check finds nothing.
  const fixed = apply(data, [...check.missing, ...check.different, ...check.elsewhere]);
  assert.equal(balanceFix(fixed, "bank", read, check), null);
  assert.equal(accountBalance(bank, fixed.spending), 3813.5 - 30 - 9);
  const again = compare(read, fixed, bank);
  assert.deepEqual([again.matched, again.missing.length, again.different.length, again.elsewhere.length], [7, 0, 0, 0]);
});

test("a balance entered after the statement is set right when old payments are added", () => {
  const read = readRows([answer], text, today);
  const late = { ...data, spending: [], accounts: [{ ...bank, opening: 3813.5 }, data.accounts[1]] };
  const check = compare(read, late, bank);
  assert.equal(check.missing.length, 7);
  const added = apply(late, check.missing);
  const next = apply(added, [balanceFix(added, "bank", read, check)!]);
  assert.equal(accountBalance(next.accounts[0], next.spending), 3813.5);
});

test("a credit card counts the other way round", () => {
  const read = readRows([`{"opening":0,"closing":50,"to":"2026-11-30"}\n{"date":"2026-11-02","out":150,"text":"TV","name":"TV"}\n{"date":"2026-11-25","in":100,"text":"PAYMENT","name":"Payment","part":"Everyday"}`], "0 50 150 100", today);
  const visa = data.accounts[1];
  assert.equal(addsUp(read, visa), true);
  const check = compare(read, { ...data, spending: [spend("paid", "2026-11-24", "Pay card", 100, { kind: "moved", part: "visa" })] }, visa);
  assert.deepEqual([check.matched, check.missing.length, check.extra.length], [1, 1, 0]);
});

test("figures that are not printed in the statement are left out", () => {
  const read = readRows([answer + `\n{"date":"2026-11-26","out":77,"text":"MADE UP","name":"Made up"}\n{"date":"2027-01-01","out":4,"text":"FUTURE"}\n{"date":"2026-11-27","out":-4}\n{"date":`], text, today);
  assert.equal(read.rows.length, 7);
  assert.equal(read.left, 4);
  assert.equal(addsUp({ ...read, rows: read.rows.slice(1) }, bank), false);
  assert.equal(readRows([`{"date":"2026-11-03","out":123456.78,"text":"a"}\n{"date":"2026-11-03","out":1234,"text":"b"}`], "1,23,456.78 and 1 234,00", today).rows.length, 2);
  assert.throws(() => readRows([`{"problem":"calendar"}`], text, today), /another calendar/);
  assert.throws(() => readRows(["I cannot do that."], text, today), /No transactions/);
});

test("columns of a CSV file are kept apart from commas inside numbers", () => {
  assert.deepEqual(splitColumns(['06/11/2026,GROCER 0113,17.43,,"3,863.89"', 'a,"say ""hi"", ok",b']), ["06/11/2026 | GROCER 0113 | 17.43 |  | 3,863.89", 'a | say "hi", ok | b']);
  assert.deepEqual(splitColumns(["06.11.2026;GROCER 0113;17,43;1.200,00"]), ["06.11.2026 | GROCER 0113 | 17,43 | 1.200,00"]);
  assert.deepEqual(splitColumns(["a\tb, c\t1"]), ["a | b, c | 1"]);
  assert.deepEqual(splitColumns(["no columns"]), ["no columns"]);
  const lines = splitColumns(['06/11/2026,GROCER 0113,17.43,,"3,863.89"', "Account,001234567890"]).map(hideNumbers);
  assert.equal(readRows([`{"date":"2026-11-06","out":17.43,"text":"GROCER 0113"}`], lines.join("\n"), today).left, 0);
  assert.equal(lines[1], "Account | [number]");
});

test("long numbers stay here, amounts and dates do not get lost", () => {
  assert.equal(hideNumbers("A/C 001234567890 card 4111 1111 1111 1111 on 20261103120000 paid 1234567.89 ref 12345678"),
    "A/C [number] card [number] on 20261103120000 paid 1234567.89 ref 12345678");
});

test("a long statement is read in parts that each know the top", () => {
  const lines = Array.from({ length: 320 }, (_, i) => `line ${i}`);
  const parts = pieces(lines);
  assert.equal(parts.length, 3);
  assert.ok(!parts[0].includes("for reference") && parts[1].startsWith("The top of the statement"));
  assert.ok(parts[2].endsWith("line 319") && parts[1].split("The part to copy:\n")[1].startsWith("line 150\n"));
});

test("the AI gets names for the statement, never figures", () => {
  assert.doesNotMatch(statementContext(data, bank), /\d/);
});
