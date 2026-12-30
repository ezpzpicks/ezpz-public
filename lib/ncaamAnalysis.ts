import { loadNcaamSos } from "./ncaamSos";
import { readTursoDatasetByDateKeys, runTursoSql, type TursoRow } from "./tursoStore";
import { saveNcaamMarketRows } from "./ncaamMarketStore";
import { readNcaamForecasts, readNcaamForecastHistory } from "./ncaamForecasts";
import { NCAAM_POINT_MODEL_RECORD_POLICY as NCAAM_MODEL_RECORD_POLICY, updateNcaamModelRecords } from "./ncaamRecords";
import { ncaamDate, ncaamRowKey, type NcaamGame } from "./ncaamMarketCore";
import { buildNcaamSignals, buildNcaamSignalTests, emptyNcaamAnalysis, mergeNcaamTeamHistory, ncaamSeason, settleNcaamTrendRows, ncaamRowsToPlays, NCAAM_ANALYSIS_VERSION, type NcaamAnalysisState } from "./ncaamAnalysisCore";
import { buildNcaamTrendLeaderboard, NCAAM_ANALYSIS_TAB, NCAAM_SIGNALS_TAB, NCAAM_TREND_RECORDS_TAB, NCAAM_SIGNALS_POLICY } from "./ncaamTrendLeaderboard";
import { readSavedFootballSignalsForDate } from "./footballSignals";
import { buildSignalResearchDays, SIGNAL_RESEARCH_VERSION } from "./signalCombinationResearch";
import { signalEzpzPayload, signalPickThreshold, selectSignalEzpzPicks } from "./signalPicks";
import { attachSituationBoard } from "./situationStore";
import { persistEzpzCurrentPicks } from "./ezpzCurrentPicks";
import { captureSelectionTrial } from "./selectionTrialStore";
import { captureMatchupContext } from "./matchupContextStore";
import type { TrialSide } from "./selectionTrial";

import { updateBasketballConsolidation } from "./basketballConsolidation";
import { consolidatedVersion, CONSOLIDATED_SPORT_EFFECTIVE_AT } from "./catalog/consolidatedSportCatalog";
import { ncaamDivisionOneSchedule } from "./ncaamDivisionOne";
import { createNcaamEspnScheduleReader, type NcaamEspnScheduleReader } from "./ncaamEspnSchedule";

const q = (value: string) => `'${value.replaceAll("'", "''")}'`;
export function ncaamScheduleRows(games: NcaamGame[], observedAt: number): TursoRow[] {
  return games.map(game => ({ Date: game.date, "Game ID": game.gameId, "Game Key": `${game.date}|ncaam|${game.gameId}`,
    "Game Time": game.tipoff, Game: `${game.away} @ ${game.home}`, "Away Team": game.away, "Home Team": game.home,
    "Away Team ID": game.awayId, "Home Team ID": game.homeId, Status: game.status, Completed: game.completed ? "TRUE" : "FALSE",
    "Away Score": game.awayScore == null ? "" : String(game.awayScore), "Home Score": game.homeScore == null ? "" : String(game.homeScore),
    "Neutral Site": game.neutralSite == null ? "" : String(game.neutralSite), "Venue ID":game.venueId||"", "Venue Name":game.venueName||"", "Schedule Observed At":new Date(observedAt).toISOString(), Season: String(game.season),
    "Result Updated": game.completed ? new Date(observedAt).toISOString() : "", Source: "ESPN NCAAM schedule; ScoresAndOdds market lines" }));
}
export async function readNcaamAnalysis(date: string): Promise<NcaamAnalysisState> {
  const rows = await readTursoDatasetByDateKeys("NCAAM", NCAAM_ANALYSIS_TAB, [`season-${ncaamSeason(date)}`]);
  if (!rows.length) return emptyNcaamAnalysis(date);
  const state = JSON.parse(rows[0]["Details JSON"]);
  if (state.version !== NCAAM_ANALYSIS_VERSION || state.season !== ncaamSeason(date) || !Array.isArray(state.teamHistory)
    || !Array.isArray(state.leaderboard) || !Array.isArray(state.pendingDates) || !Array.isArray(state.archiveDates) || !state.tests) {
    throw new Error("Saved NCAAM analysis state is invalid; refusing to replace its history.");
  }
  return state;
}
async function readSeasonRecords(season: string) {
  const result = await runTursoSql([`SELECT payload_json FROM dataset_rows WHERE sport='NCAAM' AND dataset=${q(NCAAM_TREND_RECORDS_TAB)} AND date_key>=${q(`${season}-07-01`)} AND date_key<${q(`${Number(season) + 1}-07-01`)}`]);
  return result[0].map(row => JSON.parse(row.payload_json) as TursoRow);
}

/** Save authoritative pending-game scores even if discovery for today fails. */
export async function refreshNcaamPendingSchedules(date: string, now: number,
  readSchedule: NcaamEspnScheduleReader, pending?: string[]) {
  const previous = [...new Set(pending ?? (await readNcaamAnalysis(date)).pendingDates)].filter(day => day < date);
  const results = await Promise.all(previous.map(async day => {
    try {
      const [{ games, warning }, saved] = await Promise.all([
        readSchedule(day), readTursoDatasetByDateKeys("NCAAM", "schedule", [day]),
      ]);
      const savedById = new Map(saved.map(row => [row["Game ID"], row]));
      const rows = ncaamScheduleRows(games, now).map(row => {
        const old = savedById.get(row["Game ID"]);
        return old?.Status === "STATUS_FINAL" && old.Completed === "TRUE"
          && (row.Status !== "STATUS_FINAL" || row.Completed !== "TRUE") ? old : old?.["Fixture Revision"] ? {...row,"Fixture Revision":old["Fixture Revision"],"Fixture Revision At":old["Fixture Revision At"],"Venue ID":row["Venue ID"]||old["Venue ID"],"Venue Name":row["Venue Name"]||old["Venue Name"],"Neutral Site":row["Neutral Site"]||old["Neutral Site"]}:row;
      });
      const refreshed = new Set(rows.map(row => row["Game ID"]));
      const missingPending = saved.some(row => !/FINAL|CANCEL|POSTPON/i.test(row.Status) && !refreshed.has(row["Game ID"]));
      await saveNcaamMarketRows("schedule", rows);
      if (warning) console.warn("NCAAM pending result adjacent schedule unavailable", warning);
      return { day, rows, deferred: Boolean(warning) || missingPending };
    } catch (error) {
      console.warn("NCAAM pending result schedule deferred", { day, error });
      return { day, rows: [] as TursoRow[], deferred: true };
    }
  }));
  return { rows: results.flatMap(result => result.rows), deferred: results.filter(result => result.deferred).map(result => result.day) };
}

/** Called only by the existing paced collector. Public page reads never write. */
export async function refreshNcaamAnalysis(date: string, currentSchedule: TursoRow[], now = Date.now(),
  refresh: { policy?: string; intervalMinutes?: number } = {}, readSchedule = createNcaamEspnScheduleReader()) {
  const state = await readNcaamAnalysis(date);
  const previous = await refreshNcaamPendingSchedules(date, now, readSchedule, state.pendingDates);
  const sos = await loadNcaamSos(Number(state.season) + 1, true, now);
  const dates = [...new Set([...state.pendingDates, date])].sort();
  // Seed existing frozen observations once. Ordinary ticks keep the same bounded
  // day reads and update compact daily totals in the existing analysis row.
  const seedConsolidation = now >= Date.parse(CONSOLIDATED_SPORT_EFFECTIVE_AT) && state.consolidation?.version !== consolidatedVersion("NCAAM");
  const seedResearch = state.signalResearch?.version !== SIGNAL_RESEARCH_VERSION;
  const seedSelections = state.selectionThreshold !== signalPickThreshold("NCAAM");
  const signalDates = seedConsolidation || seedResearch || seedSelections ? [...new Set([...state.archiveDates, ...dates])].sort() : dates;
  const schedule = ncaamDivisionOneSchedule(currentSchedule);
  schedule.push(...previous.rows);
  const [snapshots, existingRecords, storedSignals, splits, forecastReads] = await Promise.all([
    readTursoDatasetByDateKeys("NCAAM", "public_split_snapshots", dates),
    readTursoDatasetByDateKeys("NCAAM", NCAAM_TREND_RECORDS_TAB, dates),
    readTursoDatasetByDateKeys("NCAAM", NCAAM_SIGNALS_TAB, signalDates),
    readTursoDatasetByDateKeys("NCAAM", "weekly_market_trends", dates),
    Promise.allSettled(dates.map(day => readNcaamForecasts(day))),
  ]);
  // Old settlement data is not a prerequisite for processing today's board.
  // A failed day is not an empty slate: preserve its rollups and retry it.
  const forecastDates = new Map<string, Awaited<ReturnType<typeof readNcaamForecasts>>>();
  const deferredForecastDays: string[] = [];
  for (const [index, read] of forecastReads.entries()) {
    const day = dates[index];
    if (read.status === "fulfilled") forecastDates.set(day, read.value);
    else if (day === date) throw read.reason;
    else {
      deferredForecastDays.push(day);
      console.warn("[ncaam-analysis-forecast-deferred]", JSON.stringify({ date: day,
        reason: read.reason instanceof Error ? read.reason.message : String(read.reason) }));
    }
  }
  const analyzedDates = [...forecastDates.keys()];
  const prior = new Map(existingRecords.map(row => [ncaamRowKey(row), row]));
  const changedRecords = settleNcaamTrendRows(snapshots, schedule, now).filter(row => {
    const old = prior.get(ncaamRowKey(row));
    return !old || old.Result !== row.Result || old["Actual Away Runs"] !== row["Actual Away Runs"] || old["Actual Home Runs"] !== row["Actual Home Runs"];
  });
  // Full-season catalog work happens only when a result changes, never on each
  // page load or ordinary market tick. Day reads and saved rollups cover those.
  let consolidationRecords: TursoRow[] | null = null;
  if (changedRecords.length) await saveNcaamMarketRows(NCAAM_TREND_RECORDS_TAB, changedRecords);
  if (changedRecords.length || seedConsolidation) {
    const records = await readSeasonRecords(state.season);
    consolidationRecords = records;
    state.leaderboard = buildNcaamTrendLeaderboard(records, now);
    state.leaderboardAsOf = new Date(now).toISOString();
    state.teamHistory = mergeNcaamTeamHistory(state.teamHistory, records, schedule);
  } else state.teamHistory = mergeNcaamTeamHistory(state.teamHistory, existingRecords, schedule);
  // Once per threshold change, rebuild only the compact test rollup from saved
  // observations. Do not rerank trends, run models or rewrite captured evidence.
  if (seedSelections) {
    state.tests = buildNcaamSignalTests(signalDates.flatMap(day => readSavedFootballSignalsForDate(storedSignals, day, now, NCAAM_SIGNALS_POLICY)), now);
    state.selectionThreshold = signalPickThreshold("NCAAM");
  }
  if (state.modelRecords?.version !== NCAAM_MODEL_RECORD_POLICY) {
    const history = await readNcaamForecastHistory(date);
    const historyDates = [...new Set(history.filter(f => Number.isFinite(Date.parse(f.tipoff))).map(f => ncaamDate(Date.parse(f.tipoff))))];
    // Settled archive days may have left pendingDates before this policy was
    // installed. Include their saved final scores in the one-time rollup seed.
    const savedSchedule = await readTursoDatasetByDateKeys("NCAAM", "schedule", historyDates);
    const seedSchedule = [...new Map([...savedSchedule, ...schedule].map(row => [row["Game Key"], row])).values()];
    state.modelRecords = updateNcaamModelRecords(undefined, history, seedSchedule, now, undefined, true);
  }
  state.modelRecords = updateNcaamModelRecords(state.modelRecords, [...forecastDates.values()].flat(), schedule, now, analyzedDates, true);
  if (seedResearch) state.signalResearch = { version: SIGNAL_RESEARCH_VERSION, days: buildSignalResearchDays(
    signalDates.flatMap(day => readSavedFootballSignalsForDate(storedSignals, day, now, NCAAM_SIGNALS_POLICY)), NCAAM_SIGNALS_POLICY.version, now) };
  if (consolidationRecords && now >= Date.parse(CONSOLIDATED_SPORT_EFFECTIVE_AT)) {
    const sides = signalDates.flatMap(day => readSavedFootballSignalsForDate(storedSignals, day, now, NCAAM_SIGNALS_POLICY));
    Object.assign(state, updateBasketballConsolidation("NCAAM", state, consolidationRecords, sides,
      ncaamRowsToPlays(snapshots, now), now, NCAAM_SIGNALS_POLICY.version));
  }
  let captured = 0, settled = 0;
  const trialSides: TrialSide[] = [];
  let currentSignals: ReturnType<typeof buildNcaamSignals> | undefined;
  for (const day of analyzedDates) {
    const result = buildNcaamSignals({ date: day, games: schedule.filter(row => row.Date === day), splits: splits.filter(row => row.Date === day),
      forecasts: forecastDates.get(day) || [], storedRows: storedSignals.filter(row => row.Date === day), state, now, capture: true, sos });
    const changed: TursoRow[] = result.changedRows.map(row => ({ ...row, "Game Key": JSON.parse(row["Details JSON"]).gameKey }));
    await saveNcaamMarketRows(NCAAM_SIGNALS_TAB, changed);
    if (day === date) currentSignals = result;
    trialSides.push(...result.board.sides);
    captured += changed.filter(row => !row.Result).length; settled += changed.filter(row => Boolean(row.Result)).length;
    state.tests = result.tests;
    state.signalResearch = result.signalResearch;
    state.legacySignalResearch = result.legacySignalResearch;
  }
  state.archiveDates = [...new Set([...state.archiveDates, ...schedule.map(row => row.Date)])].sort();
  state.pendingDates = dates.filter(day => deferredForecastDays.includes(day) || previous.deferred.includes(day) || schedule.some(row => row.Date === day && !/FINAL|CANCEL|POSTPON/i.test(row.Status)));
  await saveNcaamMarketRows(NCAAM_ANALYSIS_TAB, [{ Date: `season-${state.season}`, "Game Key": `ncaam-analysis|${state.season}`,
    Market: "State", Selection: "NCAAM", "Details JSON": JSON.stringify(state) }]);
  // Reuse the just-saved signal board; no extra collection, model run, history
  // scan or page read. A durable pick snapshot owns the existing final event.
  if (!currentSignals) throw new Error("NCAAM current signal board was not prepared.");
  currentSignals.board = await attachSituationBoard(currentSignals.board, "NCAAM", true);
  await persistEzpzCurrentPicks("NCAAM", { today: date, lastUpdated: new Date(now).toISOString(),
    stale: currentSignals.stale, refreshPolicy: refresh.policy || "", refreshIntervalMinutes: refresh.intervalMinutes || 5,
    ...signalEzpzPayload(currentSignals.board, "NCAAM", date) }, now);
  try {
    await captureSelectionTrial("NCAAM", trialSides, currentSignals.board.sides.filter(s => s.recorded && s.selected).map(s => s.id),
      Date.now(), !currentSignals.board.captureAvailable);
  } catch (error) { console.error("NCAAM selection trial deferred; official picks preserved", error); }
  try {
    await captureMatchupContext("NCAAM", trialSides, selectSignalEzpzPicks(currentSignals.board.sides, "NCAAM", Date.now()).map(side => side.id),
      Date.now(), !currentSignals.board.captureAvailable);
  } catch (error) { console.error("NCAAM matchup context capture deferred", error); }
  console.info("[ncaam-analysis]", JSON.stringify({ date, gradedSides: changedRecords.length, capturedSides: captured, settledSides: settled,
    rankedTrends: state.leaderboard.length, pendingDates: state.pendingDates.length, deferredForecastDays }));
  return { gradedSides: changedRecords.length, capturedSides: captured, settledSides: settled, rankedTrends: state.leaderboard.length, deferredForecastDays };
}

export async function migrateNcaamConsolidation(date: string, now = Date.now()) {
  const state = await readNcaamAnalysis(date);
  const dates = [...new Set([...state.archiveDates, ...state.pendingDates, date])].sort();
  const [records, signals, snapshots] = await Promise.all([readSeasonRecords(state.season),
    readTursoDatasetByDateKeys("NCAAM", NCAAM_SIGNALS_TAB, dates),
    readTursoDatasetByDateKeys("NCAAM", "public_split_snapshots", dates)]);
  const sides = dates.flatMap(day => readSavedFootballSignalsForDate(signals, day, now, NCAAM_SIGNALS_POLICY));
  const next = updateBasketballConsolidation("NCAAM", state, records, sides, ncaamRowsToPlays(snapshots, now), now, NCAAM_SIGNALS_POLICY.version);
  await saveNcaamMarketRows(NCAAM_ANALYSIS_TAB, [{ Date: `season-${state.season}`, "Game Key": `ncaam-analysis|${state.season}`,
    Market: "State", Selection: "NCAAM", "Details JSON": JSON.stringify(next) }]);
  return { ok: true, sport: "NCAAM", consolidation: next.consolidation, qualifiedTypes: next.leaderboard.length, replay: next.consolidationReplay.status };
}
