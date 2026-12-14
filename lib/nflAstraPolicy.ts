export const NFL_ASTRA = "nfl-astra-line-v1-2026-12-13";
export const NFL_ASTRA_HASH = "e1c1e3342ad4015f3a4af50a3e9ae7d04b20a301ce3f17be755ebfa9ab6555b6";
export const WEEK_HASH = "3acfb7a0273c13d68d229086b104f7db7a53517df289a5c3ac4dbbd6c1a8465e";
export const TOTAL_MIN = 11/21;
export const NFL_ASTRA_DAY = "2026-12-13";
export const qualifies = (market:"Spread"|"Total",edge:number,probability:number) =>
  market==="Spread" ? Math.abs(edge)>=1.5 : probability>=TOTAL_MIN;

// Approved contexts are immutable. Unknown dates cannot authenticate a projection.
export function nflAstraContextHash(date?: string) {
  if (date === NFL_ASTRA_DAY) return WEEK_HASH;
  if (date === "2026-12-14") return "36f5d27958d9681c9da5e2fc3f6900969b8aec86497ffe8dd280ccaea906054e";
}
