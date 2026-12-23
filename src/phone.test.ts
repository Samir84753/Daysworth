import assert from "node:assert/strict";
import { test } from "node:test";
import { sentOn } from "./phone.ts";

test("what the phone sends is dated the day it was written", () => {
  const now = new Date(2026, 11, 23, 9), saved = new Date(2026, 11, 22, 23, 50).getTime();
  assert.equal(sentOn("2026-12-20 14.05.31.txt", saved, now), "2026-12-20");
  assert.equal(sentOn("IMG_0012.HEIC", saved, now), "2026-12-22");
  // Another calendar, a day that does not exist, a clock that runs ahead, and a file without a date.
  assert.equal(sentOn("2569-12-20 14.05.31.txt", saved, now), "2026-12-22");
  assert.equal(sentOn("2026-02-31.txt", saved, now), "2026-12-22");
  assert.equal(sentOn("2026-12-24 00.10.00.txt", new Date(2026, 11, 24).getTime(), now), "2026-12-23");
  assert.equal(sentOn("note.txt", 0, now), "2026-12-23");
});
