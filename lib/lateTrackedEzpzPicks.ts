import { manualTeamKey, type ManualFinal } from "./manualEzpzSettlement";
import type { McpSport } from "./ezpzMcpPicks";

type TrackedSport = "NFL" | "NCAAM";
type Candidate = {
  gameId: string; sport: TrackedSport; away: string; home: string; side: "away" | "home";
  team: string; line: number;
};

const date = "2026-12-13";
const gameTime = "2026-12-13T18:00:00.000Z";
const recommendedAt = "2026-12-13T17:48:06.864Z";
// The user authorized web tracking at this instant, after play started.
// The recommendation and authorization clocks are distinct from public deploy time.
const authorizedAt = "2026-12-13T18:39:09.194Z";
const batch = [
  { gameId: "401873111", sport: "NFL", away: "Chicago Bears", home: "Miami Dolphins", side: "home", team: "Miami", line: 16.5 },
  { gameId: "401873113", sport: "NFL", away: "Houston Texans", home: "Washington Commanders", side: "home", team: "Washington", line: 3 },
  { gameId: "401873110", sport: "NFL", away: "Atlanta Falcons", home: "Cleveland Browns", side: "away", team: "Atlanta", line: 3.5 },
  { gameId: "401873114", sport: "NFL", away: "Indianapolis Colts", home: "Philadelphia Eagles", side: "away", team: "Indianapolis", line: 3 },
  { gameId: "401920386", sport: "NCAAM", away: "Radford Highlanders", home: "Virginia Tech Hokies", side: "away", team: "Radford", line: 19.5 },
] as const satisfies readonly Candidate[];

export type LateTrackedEzpzPick = Candidate & {
  id: string; date: string; game: string; gameTime: string;
  market: "Spread"; selection: string; recommendedAt: string; authorizedAt: string;
  recordGroup: "late-tracked"; eligibleForPosting: false;
  result: "PENDING" | "W" | "L" | "P";
  finalScore?: { away: number; home: number };
  resultObservedAt?: string;
};

/** These are website-only tracking additions, never official pregame records. */
export function buildLateTrackedEzpzPicks(sport: McpSport, requestedDate: string | undefined, now: number): LateTrackedEzpzPick[] {
  if (!Number.isFinite(now) || now < Date.parse(authorizedAt) || requestedDate && requestedDate !== date) return [];
  return batch.filter(c => c.sport === sport).map(c => ({
    ...c, id: "late_work_20261213_" + c.gameId, date, game: c.away + " @ " + c.home, gameTime,
    market: "Spread", selection: c.team + " +" + c.line, recommendedAt, authorizedAt,
    recordGroup: "late-tracked", eligibleForPosting: false, result: "PENDING",
  }));
}

export function settleLateTrackedEzpzPick(pick: LateTrackedEzpzPick, finals: ManualFinal[], now: number): LateTrackedEzpzPick {
  const start = Date.parse(pick.gameTime);
  if (!Number.isFinite(now) || !(Date.parse(pick.recommendedAt) < start
      && start < Date.parse(pick.authorizedAt) && Date.parse(pick.authorizedAt) <= now)) return pick;
  const candidates = finals.filter(game =>
    game.sport === pick.sport && game.date === pick.date && game.gameId === pick.gameId
    && Date.parse(game.gameTime) === start
    && game.completed === true && /^(?:STATUS_)?FINAL$/i.test(game.status) && /ESPN/i.test(game.source)
    && Date.parse(game.observedAt) >= start && Date.parse(game.observedAt) <= now
    && [game.away.score, game.home.score].every(score => Number.isSafeInteger(score) && score >= 0)
    && (pick.sport === "NFL" || game.away.score !== game.home.score)
    && manualTeamKey(game.away.name, pick.sport) === manualTeamKey(pick.away, pick.sport)
    && manualTeamKey(game.home.name, pick.sport) === manualTeamKey(pick.home, pick.sport));
  candidates.sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
  const game = candidates[0];
  if (!game || candidates.some(f => f.away.score !== game.away.score || f.home.score !== game.home.score)) return pick;
  const margin = (pick.side === "away" ? game.away.score - game.home.score : game.home.score - game.away.score) + pick.line;
  return { ...pick, result: margin > 0 ? "W" : margin < 0 ? "L" : "P",
    finalScore: { away: game.away.score, home: game.home.score }, resultObservedAt: game.observedAt };
}
