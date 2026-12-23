import assert from "node:assert/strict";
import test from "node:test";
import { anyDate, bsDate, datesToCommon, fromBs, toBs } from "./bs.ts";

test("matches known new years and today, and goes both ways for every day", () => {
  for (const [year, iso] of [[2070, "2013-04-14"], [2080, "2023-04-14"], [2081, "2024-04-13"], [2082, "2025-04-14"], [2083, "2026-04-14"]] as const) {
    assert.equal(fromBs(year, 1, 1), iso);
  }
  assert.equal(bsDate("2026-12-23"), "8 Poush 2083");
  for (let t = Date.UTC(2003, 4, 1); t < Date.UTC(2034, 0, 1); t += 86_400_000) {
    const iso = new Date(t).toISOString().slice(0, 10), d = toBs(iso)!;
    assert.equal(fromBs(d.year, d.month, d.day), iso);
  }
  assert.equal(toBs("1999-01-01"), null);
  assert.equal(fromBs(2083, 13, 1), null);
  assert.equal(fromBs(2083, 9, 32), null);
});

test("reads Bikram Sambat dates in statements and leaves everything else alone", () => {
  assert.equal(datesToCommon("2083-09-08 ATM 2,000.00"), "2026-12-23 ATM 2,000.00");
  assert.equal(datesToCommon("08/09/2083\tPOS\t450"), "2026-12-23\tPOS\t450");
  assert.equal(datesToCommon("2083.9.8"), "2026-12-23");
  for (const same of ["2026-12-23 x", "ref 20830908", "2083-19-08", "120.75.2080", "12/23/2026"]) assert.equal(datesToCommon(same), same);
  assert.equal(anyDate("2083-09-08"), "2026-12-23");
  assert.equal(anyDate("2026-12-23"), "2026-12-23");
});
