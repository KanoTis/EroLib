import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { nextBonusAt } from "../src/jobs/daily-bonus.js";

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

describe("daily bonus next reset", () => {
  it("returns the next 00:00 JST", () => {
    assert.equal(
      nextBonusAt("2026-12-12"),
      Date.UTC(2026, 11, 13) - JST_OFFSET_MS,
    );
  });

  it("rolls over month and year boundaries", () => {
    assert.equal(
      nextBonusAt("2026-12-31"),
      Date.UTC(2027, 0, 1) - JST_OFFSET_MS,
    );
  });

  it("falls back to the current JST day for an invalid date", () => {
    const now = Date.UTC(2026, 11, 12, 5, 0, 0); // 14:00 JST
    assert.equal(
      nextBonusAt("", now),
      Date.UTC(2026, 11, 13) - JST_OFFSET_MS,
    );
  });
});
