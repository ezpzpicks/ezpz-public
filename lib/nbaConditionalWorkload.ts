import type { NbaGameLineup } from "./nbaLineupsCore";

// The NBA builder reserves this native version for unconfirmed returning-starter workloads.
export const NBA_CONDITIONAL_RETURN_VERSION = "nba-v0.5-market-grades-2026-10-22+nba-conditional-return-v1-early";

type Forecast = { modelVersion?:string; tipoff?:string; market_tracking?:{ baseline_model_version?:string } };

export function workloadExpiry(f:Forecast) {
  if ((f.market_tracking?.baseline_model_version ?? f.modelVersion) !== NBA_CONDITIONAL_RETURN_VERSION) return undefined;
  return Date.parse(f.tipoff || "") - 45 * 60_000;
}

export function workloadStillCurrent(f:Forecast, now:number) {
  const expires = workloadExpiry(f);
  return expires === undefined || now < expires;
}

// A later saved lineup can withdraw an early rotation before its time limit.
export function workloadLineupValid(f:Forecast & {lineup?:NbaGameLineup}, updates:NbaGameLineup[]) {
  if (workloadExpiry(f) === undefined) return true;
  const original = f.lineup;
  if (!original) return false;
  const newer = updates.filter(l => l.gameId === original.gameId && Date.parse(l.observedAt)>Date.parse(original.observedAt));
  return newer.every(l => l.source === original.source && l.date === original.date && Date.parse(l.tipoff) === Date.parse(original.tipoff)
    && (["away","home"] as const).every(side => {
      const old = original[side], next = l[side];
      const unavailable = (s:string) => s === "OUT" || s === "DOUBTFUL";
      const oldOut = new Set(old.injuries.filter(p => unavailable(p.status)).map(p => p.id));
      const newOut = new Set(next.injuries.filter(p => unavailable(p.status)).map(p => p.id));
      return next.team === old.team && next.starters.length === 5 && old.starters.length === 5
        && old.starters.every(p => next.starters.some(q => q.id === p.id && q.name === p.name && !unavailable(q.status)))
        && oldOut.size === newOut.size && [...oldOut].every(id => newOut.has(id));
    }));
}
