import corrections from "../data/nba-scouting-caveat-corrections.json" with { type: "json" };
import type { Finding } from "./nbaPropEditorial";

export function displayCaveat(finding: Finding): string {
  const correction = corrections.find(row =>
    row.date === finding.date &&
    row.eventId === finding.eventId &&
    row.espnEventId === finding.espnEventId &&
    row.playerId === finding.playerId &&
    row.market === finding.market &&
    row.originalCaveat === finding.caveat
  );
  return correction?.correctedCaveat ?? finding.caveat;
}
