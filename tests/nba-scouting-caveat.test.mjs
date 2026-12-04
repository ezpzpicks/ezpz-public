import test from "node:test";
import assert from "node:assert/strict";
import ledger from "../data/nba-prop-editorial.json" with { type: "json" };
import { displayCaveat } from "../lib/nbaScoutingCaveat.ts";

test("only the original December 4 Johnson Points caveat receives the rest correction", () => {
  const findings = ledger.filter(row => row.kind === "finding");
  const changed = findings.filter(row => displayCaveat(row) !== row.caveat);
  assert.equal(changed.length, 1);
  const [row] = changed;
  assert.deepEqual([row.date, row.eventId, row.playerId, row.market], ["2026-12-04", "0022601202", "1630552", "Points"]);
  assert.match(displayCaveat(row), /Both teams had Thursday off/);
  assert.match(row.caveat, /second night of a back-to-back/);
  for (const difference of [{ eventId: "0022601203" }, { playerId: "1629008" }, { market: "Rebounds" }, { caveat: "Updated evidence." }]) {
    const other = { ...row, ...difference };
    assert.equal(displayCaveat(other), other.caveat);
  }
});
