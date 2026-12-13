import { manualTeamKey, type ManualFinal } from "./manualEzpzSettlement";
import type { McpSport } from "./ezpzMcpPicks";

type TrackedSport = "NFL" | "NCAAM";
type Candidate = {
  gameId: string; sport: TrackedSport; away: string; home: string; side: "away" | "home";
  team: string; line: number;
  clocks?: { gameTime: string; recommendedAt: string; authorizedAt: string };
};

const date = "2026-12-13";
const gameTime = "2026-12-13T18:00:00.000Z";
const recommendedAt = "2026-12-13T17:48:06.864Z";
// The user authorized web tracking at this instant, after play started.
// The recommendation and authorization clocks are distinct from public deploy time.
const authorizedAt = "2026-12-13T18:39:09.194Z";
const batch: readonly Candidate[] = [
  { gameId: "401873111", sport: "NFL", away: "Chicago Bears", home: "Miami Dolphins", side: "home", team: "Miami", line: 16.5 },
  { gameId: "401873113", sport: "NFL", away: "Houston Texans", home: "Washington Commanders", side: "home", team: "Washington", line: 3 },
  { gameId: "401873110", sport: "NFL", away: "Atlanta Falcons", home: "Cleveland Browns", side: "away", team: "Atlanta", line: 3.5 },
  { gameId: "401873114", sport: "NFL", away: "Indianapolis Colts", home: "Philadelphia Eagles", side: "away", team: "Indianapolis", line: 3 },
  { gameId: "401920386", sport: "NCAAM", away: "Radford Highlanders", home: "Virginia Tech Hokies", side: "away", team: "Radford", line: 19.5 },
  { gameId: "401873121", sport: "NFL", away: "New York Giants", home: "Seattle Seahawks", side: "home", team: "Seattle", line: -9.5,
    clocks: { gameTime: "2026-12-13T21:25:00.000Z", recommendedAt: "2026-12-13T21:12:35.000Z", authorizedAt: "2026-12-13T21:42:51.496Z" } },
];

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
  return batch.filter(c => c.sport === sport && now >= Date.parse(c.clocks?.authorizedAt ?? authorizedAt)).map(({clocks, ...c}) => ({
    ...c, id: "late_work_20261213_" + c.gameId, date, game: c.away + " @ " + c.home,
    gameTime: clocks?.gameTime ?? gameTime,
    market: "Spread", selection: c.team + (c.line >= 0 ? " +" : " −") + Math.abs(c.line),
    recommendedAt: clocks?.recommendedAt ?? recommendedAt, authorizedAt: clocks?.authorizedAt ?? authorizedAt,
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

export const LATE_WORK_NFL_SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=20261213&limit=100" as const;
const nflTeamsByEvent: Record<string, readonly [string, string]> = {
  "401873111": ["3", "15"], "401873113": ["34", "28"],
  "401873110": ["1", "5"], "401873114": ["11", "21"], "401873121": ["19", "26"],
};

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => value && typeof value === "object" && !Array.isArray(value) ? value as Obj : {};
const arr = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const exactId = (value: unknown, expected: string) => String(value ?? "") === expected;
const exactTime = (value: unknown, expected: string) => typeof value === "string"
  && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Date.parse(value) === Date.parse(expected);
const confirmedFinal = (value: unknown) => {
  const status = obj(obj(value).type);
  return status.completed === true && status.state === "post" && status.name === "STATUS_FINAL";
};
const checkedScore = (value: unknown) => {
  if ((typeof value !== "number" && typeof value !== "string") || !/^\d{1,3}$/.test(String(value))) return null;
  const score = Number(value);
  return Number.isSafeInteger(score) && score >= 0 ? score : null;
};

/** This one dated ESPN feed is a read-only fallback for the explicitly listed numeric Work event IDs only. */
export function readLateWorkNflScoreboard(payload: unknown, now: number): ManualFinal[] {
  if (!Number.isFinite(now)) return [];
  const board = obj(payload);
  const leagues = arr(board.leagues);
  if (leagues.length !== 1 || obj(leagues[0]).slug !== "nfl" || !exactId(obj(leagues[0]).id, "28")) return [];
  const events = arr(board.events).map(obj);
  const result: ManualFinal[] = [];
  for (const pick of buildLateTrackedEzpzPicks("NFL", date, now)) {
    const ids = nflTeamsByEvent[pick.gameId];
    const found = events.filter(e => exactId(e.id, pick.gameId));
    const event = found[0];
    if (found.length !== 1 || !ids || !event || !exactTime(event.date, pick.gameTime) || !confirmedFinal(event.status)) continue;
    const comps = arr(event.competitions);
    const game = obj(comps[0]);
    if (comps.length !== 1 || !exactId(game.id, pick.gameId)
        || !exactTime(game.date, pick.gameTime) || !confirmedFinal(game.status)) continue;
    const teams = arr(game.competitors).map(obj);
    const awayRows = teams.filter(t => t.homeAway === "away"), homeRows = teams.filter(t => t.homeAway === "home");
    if (teams.length !== 2 || awayRows.length !== 1 || homeRows.length !== 1) continue;
    const away = awayRows[0], home = homeRows[0], awayTeam = obj(away.team), homeTeam = obj(home.team);
    if (!exactId(awayTeam.id, ids[0]) || !exactId(homeTeam.id, ids[1])
        || awayTeam.displayName !== pick.away || homeTeam.displayName !== pick.home) continue;
    const a = checkedScore(away.score), h = checkedScore(home.score);
    if (a === null || h === null) continue;
    result.push({sport:"NFL",date:pick.date,gameId:pick.gameId,gameTime:pick.gameTime,
      completed:true,status:"STATUS_FINAL",source:LATE_WORK_NFL_SCOREBOARD,observedAt:new Date(now).toISOString(),
      away:{name:pick.away,score:a},home:{name:pick.home,score:h}});
  }
  return result;
}
