import { finalCaptureInWindow } from "./pregameFinalWindow";
import { evaluateFootballCatalogGroup } from "./footballTrendCatalog";
import { classifySelectedSideMovement, selectedSideLineMove } from "./footballWeeklyMarket";
import { buildFootballSignalsState, signalNumber, signalRecord, type FootballSignalSide, type FootballSignalsBoard } from "./footballSignals";
import { buildTeamTrendHistory, footballTeamGameKey, type TeamTrendHistory } from "./footballTeamTrends";
import { NCAAM_SIGNALS_POLICY, NCAAM_TREND_RECORD_POLICY } from "./ncaamTrendLeaderboard";
import type { NcaafEzpzSubtype } from "./ncaafEzpzWilson";
import { NCAAM_ASSUMED_ODDS, NCAAM_MARKET_POLICY, ncaamDate, ncaamRowKey, ncaamTeamKey } from "./ncaamMarketCore";
import type { FootballSosSnapshot } from "./footballSos";
import type { TursoRow } from "./tursoStore";
import { buildSignalResearchDays, buildSignalResearchReport, mergeSignalResearchDays, SIGNAL_RESEARCH_VERSION, type SignalResearchDay } from "./signalCombinationResearch";
import type { NcaamModelRecordState } from "./ncaamRecords";
import { selectSignalEzpzPicks, signalPickThreshold, signalSelectorVersion, comboPickPolicy } from "./signalPicks";

import type { BasketballConsolidationState } from "./basketballConsolidation";
type Row = Record<string, any>;
export type NcaamSignalTest = Pick<FootballSignalSide, "id" | "date" | "game" | "gameTime" | "selection" | "market" | "odds" | "signalCount" | "combination" | "result">
  & { score?: number; selectorVersion?: string };
export type NcaamAnalysisState = BasketballConsolidationState & {
  version: string; season: string; archiveDates: string[]; pendingDates: string[];
  leaderboard: NcaafEzpzSubtype[]; leaderboardAsOf: string;
  teamHistory: Array<[string, TeamTrendHistory extends Map<string, infer G> ? G : never]>;
  tests: Record<string, NcaamSignalTest>;
  selectionThreshold?: number;
  modelRecords?: NcaamModelRecordState;
  signalResearch?: { version: string; days: Record<string, SignalResearchDay> };
};
export const NCAAM_ANALYSIS_VERSION = "ncaam-analysis-2026-11-01-v1";
export function ncaamSeason(date: string) { return String(Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 7 ? 1 : 0)); }
export function emptyNcaamAnalysis(date: string): NcaamAnalysisState {
  return { version: NCAAM_ANALYSIS_VERSION, season: ncaamSeason(date), archiveDates: [], pendingDates: [], leaderboard: [], leaderboardAsOf: "",
    teamHistory: [], tests: {}, selectionThreshold: signalPickThreshold("NCAAM") };
}

/** Reclassify frozen evidence without changing its captured signals, lines or grades. */
export function buildNcaamSignalTests(sides: FootballSignalSide[], now = Date.now()): Record<string, NcaamSignalTest> {
  return Object.fromEntries(selectSignalEzpzPicks(sides.filter(side => side.recorded), "NCAAM", now).map(side => {
    const { id, date, game, gameTime, selection, market, odds, signalCount, combination, result } = side;
    return [id, { id, date, game, gameTime, selection, market, odds, signalCount, combination, result,
      ...(comboPickPolicy("NCAAM", date) ? { score: side.comboScore?.score, selectorVersion: signalSelectorVersion("NCAAM", date) } : {}) }];
  }));
}
export function ncaamRowsToPlays(rows: TursoRow[], now = Date.now()): Row[] {
  const plays = rows.filter(row => ["Spread", "Total"].includes(row.Market)).map(row => {
    const parse = (value: string) => { try { return JSON.parse(value || "{}"); } catch { return {}; } };
    const details = parse(row["Details JSON"]), line = signalNumber(row.Line), openingLine = signalNumber(row["Opening Line"]);
    const bets = signalNumber(row["Current Bets %"]), money = signalNumber(row["Current Handle %"]);
    const openingBets = signalNumber(row["Opening Bets %"]), openingMoney = signalNumber(row["Opening Handle %"]);
    const delta = bets != null && openingBets != null && openingBets > 0 && openingBets < 100 ? bets - openingBets : null;
    const move = line != null && openingLine != null && Math.abs(line - openingLine) >= .5
      ? selectedSideLineMove(row.Market as "Spread" | "Total", row.Selection, openingLine, line) : null;
    const basis = move == null ? "" : row.Market === "Spread" ? "Spread Line" : "Total Line";
    const classification = delta == null ? { lineMovementSignal: "", lineMovementTone: "" } : classifySelectedSideMovement(delta, move, basis);
    return { date: row.Date, gameId: row["Game ID"], game: row.Game, gameKey: row["Game Key"], gameTime: row["Game Time"],
      awayTeam: row["Away Team"], homeTeam: row["Home Team"], market: row.Market,
      selection: row.Selection, selectionTeam: row.Market === "Spread" ? row.Selection : "", side: row.Market === "Total" ? row.Selection : "",
      sideGroup: row.Market === "Spread" && line != null ? line < 0 ? "Favorite" : line > 0 ? "Underdog" : "Pick'em" : row.Selection,
      line, odds: row.Odds || "-110", observedPriceMissing: true, oddsSource: "DEFAULT_110",
      betsPct: bets, moneyPct: money, openingLine, openingOdds: row["Opening Odds"] || "-110", openingBetsPct: openingBets,
      openingMoneyPct: openingMoney, publicMovementPct: delta, sharpMovementPct: money != null && openingMoney != null ? money - openingMoney : null,
      firstTrackedAt: row["First Tracked At"], openingSnapshotTime: row["First Tracked At"], updatedAt: row["Updated At"],
      frozenAt: row["Frozen At"], snapshotStatus: row["Snapshot Status"] === "FINAL_PREGAME" ? "FINAL_PREGAME"
        : Date.parse(row["Game Time"]) <= now ? "MISSED_LOCK" : "LIVE",
      source: row.Source, lineMovementValue: move, lineMovementBasis: basis, ...classification,
      movementHistory: Array.isArray(details.movementHistory) ? details.movementHistory : [] };
  });
  const groups = new Map<string, Row[]>();
  for (const play of plays) groups.set(play.gameKey, [...(groups.get(play.gameKey) || []), play]);
  for (const group of groups.values()) {
    const evaluated = evaluateFootballCatalogGroup(group, "NCAAM");
    group.forEach((play, i) => { play.catalogEvaluation = evaluated[i]; });
  }
  return plays;
}

/** Only observed 10–20 minute pregame quartets can enter trend/team records. */
export function settleNcaamTrendRows(snapshots: TursoRow[], schedules: TursoRow[], now = Date.now()): TursoRow[] {
  const output: TursoRow[] = [], groups = new Map<string, TursoRow[]>();
  for (const row of snapshots) groups.set(row["Game Key"], [...(groups.get(row["Game Key"]) || []), row]);
  for (const rows of groups.values()) {
    if (rows.length !== 4 || new Set(rows.map(ncaamRowKey)).size !== 4) continue;
    const first = rows[0], tipoff = Date.parse(first["Game Time"]);
    if (rows.some(row => ["Date", "Game ID", "Game Key", "Game Time", "Away Team", "Home Team", "Away Team ID", "Home Team ID"]
      .some(key => !row[key] || row[key] !== first[key]))) continue;
    const spread = rows.filter(row => row.Market === "Spread"), total = rows.filter(row => row.Market === "Total");
    if (spread.length !== 2 || total.length !== 2 || !spread.some(row => row.Selection === first["Away Team"])
      || !spread.some(row => row.Selection === first["Home Team"]) || !total.some(row => row.Selection === "Over") || !total.some(row => row.Selection === "Under")) continue;
    if (rows.some(row => signalNumber(row.Line) == null || row.Odds !== NCAAM_ASSUMED_ODDS || row["Market Policy"] !== NCAAM_MARKET_POLICY)
      || Math.abs(Number(spread[0].Line) + Number(spread[1].Line)) > .001
      || Number(total[0].Line) <= 0 || Math.abs(Number(total[0].Line) - Number(total[1].Line)) > .001
      || [spread, total].some(pair => ["Current Bets %", "Current Handle %"].some(field => {
        const values = pair.map(row => signalNumber(row[field]));
        return values.some(value => value == null || value < 0 || value > 100) || Math.abs(Number(values[0]) + Number(values[1]) - 100) > 2;
      }))) continue;
    const game = schedules.find(game => game["Game ID"] === first["Game ID"] && game.Date === first.Date
      && game["Game Time"] === first["Game Time"] && game["Away Team ID"] === first["Away Team ID"] && game["Home Team ID"] === first["Home Team ID"]
      && ncaamTeamKey(game["Away Team"]) === ncaamTeamKey(first["Away Team"]) && ncaamTeamKey(game["Home Team"]) === ncaamTeamKey(first["Home Team"]));
    const a = signalNumber(game?.["Away Score"]), h = signalNumber(game?.["Home Score"]), observed = Date.parse(game?.["Result Updated"] || "");
    if (!game || game.Source !== "ESPN NCAAM schedule; ScoresAndOdds market lines" || game.Status !== "STATUS_FINAL" || game.Completed !== "TRUE" || a == null || h == null || a <= 0 || h <= 0 || a === h
      || !Number.isFinite(tipoff) || !Number.isFinite(observed) || observed <= tipoff || observed > now || ncaamDate(tipoff) !== first.Date) continue;
    const plays = ncaamRowsToPlays(rows, now);
    if (plays.some(play => play.catalogEvaluation.invalid || !["Spread", "Total"].includes(play.market))) continue;
    const locks = rows.map(row => Date.parse(row["Frozen At"]));
    if (Math.max(...locks) - Math.min(...locks) > 60_000 || rows.some((row, i) => row.Source !== "ScoresAndOdds"
      || row["Snapshot Status"] !== "FINAL_PREGAME" || !Number.isFinite(locks[i]) || locks[i] > now || !finalCaptureInWindow(tipoff,locks[i]))) continue;
    rows.forEach((row, i) => {
      const play = plays[i], margin = row.Market === "Total" ? (row.Selection === "Under" ? Number(row.Line) - a - h : a + h - Number(row.Line))
        : (row.Selection === row["Away Team"] ? a - h : h - a) + Number(row.Line);
      output.push({ ...row, Sport: "NCAAM", "NCAAM Record Policy": NCAAM_TREND_RECORD_POLICY,
        Result: Math.abs(margin) < 1e-8 ? "P" : margin > 0 ? "W" : "L", "Result Updated": game["Result Updated"],
        "Actual Away Runs": String(a), "Actual Home Runs": String(h),
        "Record Snapshot Policy": "verified-final-snapshot-v1", "Public Split Snapshot Time": row["Frozen At"],
        "Public Split Source": "ScoresAndOdds", "Public Split Selection": row.Selection, "Public Split Line": row.Line,
        "Public Split Odds": row.Odds || "-110", "Public Bets %": row["Current Bets %"], "Public Money %": row["Current Handle %"],
        "Opening Public %": row["Opening Bets %"], "Opening Sharp %": row["Opening Handle %"], "Opening Public Split Line": row["Opening Line"],
        "Opening Public Split Snapshot Time": row["First Tracked At"], "Observed Price Missing": "TRUE",
        "Catalog Membership JSON": JSON.stringify(play.catalogEvaluation), "Catalog Evidence JSON": JSON.stringify({ movementHistory: play.movementHistory }) });
    });
  }
  return output;
}

/** Display already-saved builder quotes without creating public split evidence. */
function savedNcaamQuotePlays(date: string, games: TursoRow[], forecasts: Row[], now: number): Row[] {
  return games.filter(game => game.Date === date).flatMap(game => {
    const tipoff = Date.parse(game["Game Time"]);
    if (!Number.isFinite(tipoff) || ncaamDate(tipoff) !== date) return [];
    const eligible = forecasts.filter(forecast => {
      const lockedAt = Date.parse(forecast.lockedAt), capturedAt = Date.parse(forecast.market?.as_of);
      return forecast.modelVersion && forecast.gameId === game["Game ID"] && Date.parse(forecast.tipoff) === tipoff
        && ncaamTeamKey(String(forecast.away_team || "")) === ncaamTeamKey(game["Away Team"])
        && ncaamTeamKey(String(forecast.home_team || "")) === ncaamTeamKey(game["Home Team"])
        && ["ScoresAndOdds", "ESPN", "Covers"].includes(forecast.market?.source)
        && Number.isFinite(lockedAt) && Number.isFinite(capturedAt)
        && capturedAt <= lockedAt && lockedAt <= now && lockedAt < tipoff;
    }).sort((a, b) => Date.parse(b.lockedAt) - Date.parse(a.lockedAt)
      || Date.parse(b.market.as_of) - Date.parse(a.market.as_of));
    return (["Spread", "Total"] as const).flatMap(market => {
      const field = market === "Spread" ? "home_spread" : "total";
      const forecast = eligible.find(forecast => {
        const line = signalNumber(forecast.market[field]);
        return line != null && (market === "Spread" ? Math.abs(line) <= 100 : line > 0 && line < 400);
      });
      if (!forecast) return [];
      const line = signalNumber(forecast.market[field])!, capturedAt = new Date(forecast.market.as_of).toISOString();
      return (market === "Spread" ? [game["Away Team"], game["Home Team"]] : ["Over", "Under"]).map((selection, index) => ({
        date, gameId: game["Game ID"], game: game.Game || `${game["Away Team"]} @ ${game["Home Team"]}`, gameTime: game["Game Time"],
        awayTeam: game["Away Team"], homeTeam: game["Home Team"], market, selection,
        selectionTeam: market === "Spread" ? selection : "", side: market === "Total" ? selection : "",
        line: market === "Spread" && index === 0 ? -line : line,
        odds: NCAAM_ASSUMED_ODDS, oddsSource: "DEFAULT_110", observedPriceMissing: true,
        snapshotStatus: "UNAVAILABLE", updatedAt: capturedAt,
        lineSource: { name: forecast.market.source, capturedAt, url: String(forecast.market.source_url || "") },
      }));
    });
  });
}

export function buildNcaamSignals({ date, games, splits, forecasts, storedRows, state, now = Date.now(), capture = false, sos }: {
  date: string; games: TursoRow[]; splits: TursoRow[]; forecasts: Row[]; storedRows: TursoRow[] | null;
  state: NcaamAnalysisState; now?: number; capture?: boolean; sos?: FootballSosSnapshot | null;
}) {
  // Saved market/signal rows cannot reintroduce a matchup excluded by the schedule.
  const gameKeys = new Set(games.map(game => footballTeamGameKey(game, "NCAAM")));
  splits = splits.filter(row => gameKeys.has(footballTeamGameKey(row, "NCAAM")));
  storedRows = storedRows?.filter(row => {
    try { return gameKeys.has(footballTeamGameKey(JSON.parse(row["Details JSON"]), "NCAAM")); }
    catch { return false; }
  }) ?? null;
  const plays = ncaamRowsToPlays(splits, now);
  const coveredMarkets = new Set(plays.map(play => `${footballTeamGameKey(play, "NCAAM")}|${play.market}`));
  const savedQuotes = savedNcaamQuotePlays(date, games, forecasts, now)
    .filter(play => !coveredMarkets.has(`${footballTeamGameKey(play, "NCAAM")}|${play.market}`));
  // College slates include games with no split coverage. Only an incomplete
  // or stale matchup is withheld; it cannot prevent another game from locking.
  const unavailable = new Set(games.filter(game => game.Date === date && game.Status === "STATUS_SCHEDULED"
    && Date.parse(game["Game Time"]) > now && new Set(splits.filter(row => row["Game Key"] === game["Game Key"]).map(ncaamRowKey)).size !== 4)
    .map(game => footballTeamGameKey(game, "NCAAM")));
  for (const play of plays) if (play.snapshotStatus === "LIVE" && Date.parse(play.gameTime) > now
    && (!Number.isFinite(Date.parse(play.updatedAt))
      || now - Date.parse(play.updatedAt) > (Date.parse(play.gameTime) - now <= 90 * 60_000 ? 10 : 35) * 60_000)) {
    unavailable.add(footballTeamGameKey(play, "NCAAM"));
  }
  const stale = unavailable.size > 0;
  const result = buildFootballSignalsState({ sport: "NCAAM", now, capture, storedRows, sos, policy: NCAAM_SIGNALS_POLICY,
    researchDays: state.signalResearch?.days, replayResearchDays: state.consolidationReplay?.days,
    legacyResearchDays: state.legacySignalResearch?.days, reclassification: state.consolidationReplay?.status,
    leaderboard: state.leaderboard, leaderboardAsOf: Date.parse(state.leaderboardAsOf), history: new Map(state.teamHistory),
    core: { today: date, slateToday: games, teamTrendScheduleRows: games, trendPlays: [...plays, ...savedQuotes], ncaamForecasts: forecasts, stale: false, staleGameKeys: [...unavailable] } });
  result.board.archiveDates = [...new Set([...state.archiveDates, ...result.board.archiveDates])].sort();
  const tests = { ...Object.fromEntries(Object.entries(state.tests).filter(([, test]) => test.date !== date)),
    ...buildNcaamSignalTests(result.board.sides, now) };
  const scorePolicy = comboPickPolicy("NCAAM", date);
  const selected = Object.values(tests).filter(test => !scorePolicy || test.selectorVersion === scorePolicy.version);
  result.board.summary = signalRecord(selected);
  result.board.history = selected.sort((a, b) => b.gameTime.localeCompare(a.gameTime)).slice(0, 200);
  result.board.breakdowns = [];
  for (const [dimension, field] of [["Market", "market"], ["Signal count", "signalCount"], ["Combination", "combination"]] as const) {
    for (const label of [...new Set(selected.map(row => String(row[field])))]) result.board.breakdowns.push({ dimension, label,
      record: signalRecord(selected.filter(row => String(row[field]) === label)) });
  }
  const researchDays = state.signalResearch?.version === SIGNAL_RESEARCH_VERSION ? { ...state.signalResearch.days } : {};
  const policyVersion = result.board.version;
  const capturedDays = buildSignalResearchDays(result.board.sides, policyVersion, now);
  Object.assign(researchDays, capturedDays);
  result.board.research = { ...buildSignalResearchReport("NCAAM", policyVersion,
    mergeSignalResearchDays(policyVersion, researchDays, state.consolidationReplay?.days)),
    ...(state.consolidationReplay ? { reclassification: state.consolidationReplay.status } : {}) };
  const legacyDays = { ...state.legacySignalResearch?.days, ...buildSignalResearchDays(result.board.sides, NCAAM_SIGNALS_POLICY.version, now) };
  return { ...result, plays, stale, tests, signalResearch: { version: SIGNAL_RESEARCH_VERSION, days: researchDays },
    legacySignalResearch: { version: SIGNAL_RESEARCH_VERSION, days: legacyDays } };
}

export function mergeNcaamTeamHistory(previous: NcaamAnalysisState["teamHistory"], records: TursoRow[], schedule: TursoRow[]) {
  const history = new Map(previous);
  for (const [key, game] of buildTeamTrendHistory("NCAAM", records, [], schedule)) history.set(key, { ...history.get(key), ...game });
  return [...history].filter(([, game]) => game.completed);
}
