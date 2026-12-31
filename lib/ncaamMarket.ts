import { withNcaamConfidenceRank, withNcaamProjectionRanks } from "./ncaamConfidenceTiers";
import { earlyFinalEnabled, finalCaptureInWindow } from "./pregameFinalWindow";
import { scoreSpread } from "./ncaamPrimarySpread";
import { primaryInputs } from "./ncaamPrimaryEvidence";
import { REVISED_NCAAM_BASE } from "./ncaamBaseRevision";
import { ncaamPointProjection } from "./ncaamPointEdges";
import { ncaamTeamKey } from "./ncaamMarketCore";
import { basketballRecoveryCandidates } from "./gameRecoveryDiagnostics";
import { ncaamTotalsPublicActive, readPublicNcaamTotals } from "./ncaamTotalsResearchStore";
import { fetchNcaamScoreboardLines } from "./ncaamScoreboardLines";
import { NCAAM_SCOREBOARD_LINES } from "./ncaamLineFallbackView";
import { primaryBoard, primaryRecords, primaryDataset } from "./ncaamPrimaryStore";
import { pendingBasketballGrades } from "./pendingBasketballGrades";
import { flipActivation, readFlipRecords, readPublicHybridGrades } from "./ncaamPublicGradeStore";
import { loadScoresAndOddsConsensus } from "./scoresAndOddsBettingSplits";
import { readTursoDatasetByDateKeys, runTursoSql } from "./tursoStore";
import { advanceNcaamMarkets, ncaamMarketReferenceReady, bindNcaamSplits, NCAAM_MARKET_POLICY, ncaamDate, ncaamRowKey, settleNcaamForecast } from "./ncaamMarketCore";
import { archiveNcaamFinalMarkets, saveNcaamMarketRows } from "./ncaamMarketStore";
import { ncaamRestoredHybridGrades } from "./ncaamRestoredHybridGrades";
import { readNcaamForecastBundle } from "./ncaamForecasts";
import { refreshNcaamMarketTracking } from "./ncaamMarketTrackingStore";
import { NCAAM_MARKET_TRACKING } from "./ncaamMarketTrackingPolicy";
import { ncaamScheduleRows, readNcaamAnalysis, refreshNcaamAnalysis, refreshNcaamPendingSchedules } from "./ncaamAnalysis";
import { buildNcaamSignals } from "./ncaamAnalysisCore";
import { NCAAM_SIGNALS_TAB } from "./ncaamTrendLeaderboard";
import { NCAAM_POINT_MODEL_RECORD_POLICY as NCAAM_MODEL_RECORD_POLICY, ncaamEzpzSelections, ncaamModelPlays, ncaamRecordTotals, summarizeNcaamModelRecords, updateNcaamModelRecords } from "./ncaamRecords";

import { loadNcaamSos } from "./ncaamSos";

import { signalEzpzPayload } from "./signalPicks";
import { usesSituationRules } from "./situationRules";
import { attachSituationBoard } from "./situationStore";
import { readNcaamSavedLineups, refreshNcaamLineups } from "./ncaamLineups";
import { mergeNbaLineups } from "./nbaLineupsCore";
import { ncaamDivisionOneSchedule } from "./ncaamDivisionOne";
import { createNcaamEspnScheduleReader } from "./ncaamEspnSchedule";
import { recoverNcaamFixtures, readRevisionMarketSeed } from "./ncaamFixtureRecovery";
import { FIXTURE_REVISION, REVISION_AT, fixtureForecastMatches } from "./ncaamFixtureIdentity";

export async function collectNcaamMarket({ persist = true, now = Date.now(), refresh }: {
  persist?: boolean; now?: number; refresh?: { policy: string; intervalMinutes: number };
} = {}) {
  const date = ncaamDate(now);
  const readSchedule = createNcaamEspnScheduleReader();
  // Start the odds request immediately alongside the schedule fetch. Its
  // receipt clock is when the actual response is read, not when unrelated
  // schedule writes finish. The freeze still requires matching ESPN identity.
  const scheduleRead = readSchedule(date);
  const marketRead = loadScoresAndOddsConsensus("NCAAB", { date }).then(
    loaded => ({ loaded, capturedAt: Date.now(), sourceError: "" }),
    (error: unknown) => ({
      loaded: { splits: [], url: "https://www.scoresandodds.com/ncaab/consensus-picks" },
      capturedAt: Date.now(), sourceError: error instanceof Error ? error.message : String(error),
    }),
  );
  const slate = await scheduleRead.catch(async error => {
    if (persist) {
      try { await refreshNcaamPendingSchedules(date, Date.now(), readSchedule); }
      catch (recoveryError) { console.error("NCAAM pending result recovery deferred", recoveryError); }
    }
    throw error;
  });
  let { games, following } = slate;
  const {warning}=slate;
  // Recover only authoritative same-date pregame revisions. Each rejected
  // fixture is isolated before any market is bound or written.
  const scheduleObservedAt=Date.now();
  const proposed=ncaamScheduleRows(games,scheduleObservedAt);
  const recovery=persist ? await recoverNcaamFixtures(proposed,scheduleObservedAt) : {schedule:proposed,rejected:new Set<string>(),errors:[] as string[]};
  const schedule=recovery.schedule;
  games=games.filter(g=>!recovery.rejected.has(g.gameId));
  const records=[...schedule,...ncaamScheduleRows(following,now)];
  // The canonical schedule is required by the atomic grade identity guard.
  // The posted-games mirror is not and waits until after the grade attempt.
  if (persist) await saveNcaamMarketRows("schedule", records);
  const { loaded, capturedAt, sourceError } = await marketRead;
  const bound=bindNcaamSplits(loaded.splits,games,capturedAt);
  for (const row of bound.rows) {
    const g=schedule.find(g=>g["Game Key"]===row["Game Key"]);
    if (g?.[FIXTURE_REVISION]) {row[FIXTURE_REVISION]=g[FIXTURE_REVISION];row[REVISION_AT]=g[REVISION_AT];}
  }
  const upcoming = games.filter(g => g.status === "STATUS_SCHEDULED" && Date.parse(g.tipoff) > capturedAt);

  const previous=await readTursoDatasetByDateKeys("NCAAM","weekly_market_trends",[date]);
  const previousKeys=new Set(previous.map(r=>r["Game Key"]));
  let seeds: typeof previous=[];
  const seedNeeded=schedule.filter(g=>g[FIXTURE_REVISION]&&!previousKeys.has(g["Game Key"]));
  let seedBlocked=new Set<string>();
  const seedErrors:string[]=[];
  if (seedNeeded.length) {
    try {seeds=await readRevisionMarketSeed(seedNeeded);}
    catch(e) {
      seedBlocked=new Set(seedNeeded.map(g=>g["Game Key"]));
      for (const key of seedBlocked) seedErrors.push(`NCAAM market ${key}: revised market tape unavailable`);
    }
  }
  const revisionSeeds=new Set(seeds.map(r=>r["Game Key"]));
  const prior=[...previous,...seeds];
  const marketDiagnostics={gameKeys:new Set<string>(seedBlocked),errors:[...recovery.errors,...seedErrors]};
  bound.rows=bound.rows.filter(r=>!seedBlocked.has(r["Game Key"]));
  // A premature immutable quartet would prevent a later valid decision. Open
  // the optional T−30 slot only when the actual paired histories and existing
  // calibrated, identity-matched team baseline are already present.
  const earlyReady = new Set<string>();
  const possibleEarly = schedule.filter(g => earlyFinalEnabled(capturedAt) &&
    (g[FIXTURE_REVISION] || Date.parse(g["Game Time"])-capturedAt>20*60_000) &&
    finalCaptureInWindow(Date.parse(g["Game Time"]),capturedAt));
  if (possibleEarly.length) {
    try {
      const [baseRows,[enrolled]] = await Promise.all([
        readTursoDatasetByDateKeys("NCAAM","ncaam_model_forecasts",[date]),
        runTursoSql([`SELECT game_key,payload_json,imported_at FROM dataset_rows WHERE sport='NCAAM' AND dataset='${primaryDataset}' AND date_key='${date}' AND market='Enrolled'`],AbortSignal.timeout(5000))
      ]);
      const baseline = baseRows
        .flatMap(r=>{try{return [JSON.parse(r["Details JSON"])];}catch{return [];}});
      const proposed = advanceNcaamMarkets(bound.rows,prior,capturedAt,{gameKeys:new Set(),errors:[]},
        new Set(possibleEarly.map(g=>g["Game Key"])),revisionSeeds);
      for (const g of possibleEarly) {
        try {
          const binding = enrolled.filter(r=>r.game_key===g["Game Key"]);
          if (binding.length!==1 || !(Date.parse(binding[0].imported_at)<capturedAt)) continue;
          const entry=JSON.parse(binding[0].payload_json);
          if (entry.fixtureRevision!==g[FIXTURE_REVISION] && (entry.fixtureRevision || g[FIXTURE_REVISION])) continue;
          if (entry.gameId!==g["Game ID"] || entry.date!==g.Date ||
              Date.parse(entry.tipoff)!==Date.parse(g["Game Time"]) ||
              entry.awayId!==g["Away Team ID"] || entry.homeId!==g["Home Team ID"] ||
              entry.away!==g["Away Team"] || entry.home!==g["Home Team"]) continue;
          const quote = proposed.finals.filter(r=>r["Game Key"]===g["Game Key"]);
          const evidence = games.find(x=>x.gameId===g["Game ID"])?.conferenceEvidence;
          const {x,input}=primaryInputs(g,quote,evidence,capturedAt,true,false);
          scoreSpread(x); // dry-validate the unchanged market scorer before freezing
          if (!ncaamMarketReferenceReady(g,capturedAt,input.histories.Total.some(x=>Date.parse(x.snapshotTime)<=capturedAt-3600_000))) continue;
          const base = baseline.filter(f=>String(f.gameId)===g["Game ID"] &&
            (f.modelVersion===NCAAM_MARKET_TRACKING.baseline_model || (f.modelVersion===REVISED_NCAAM_BASE &&
              f.away_id===g["Away Team ID"] && f.home_id===g["Home Team ID"])) &&
            Date.parse(f.tipoff)===Date.parse(g["Game Time"]) &&
            ncaamTeamKey(f.away_team)===ncaamTeamKey(g["Away Team"]) &&
            ncaamTeamKey(f.home_team)===ncaamTeamKey(g["Home Team"]) &&
            Date.parse(f.lockedAt)<=capturedAt && fixtureForecastMatches(g,f) && ncaamPointProjection(f))
            .sort((a,b)=>Number(b.modelVersion===REVISED_NCAAM_BASE)-Number(a.modelVersion===REVISED_NCAAM_BASE) ||
              Date.parse(b.lockedAt)-Date.parse(a.lockedAt)||String(b.recordId).localeCompare(String(a.recordId)))[0];
          if (base && base.away_id===g["Away Team ID"] && base.home_id===g["Home Team ID"] &&
              base.neutral_site===(g["Neutral Site"].toLowerCase()==="true") &&
              Date.parse(base.ratings_observed_at)<=Date.parse(base.lockedAt)) earlyReady.add(g["Game Key"]);
        } catch { /* An incomplete game remains live for the established retry. */ }
      }
    } catch (error) {
      console.warn("NCAAM optional early final readiness deferred",error);
    }
  }
  const advanced = advanceNcaamMarkets(bound.rows,prior,capturedAt,marketDiagnostics,earlyReady,revisionSeeds);
  const safeSchedule = schedule.filter(row=>!marketDiagnostics.gameKeys.has(row["Game Key"]));
  const updatedKeys = new Set(advanced.latest.map(ncaamRowKey));
  const fallbackRead = bound.missing.length
    ? fetchNcaamScoreboardLines(date, upcoming, [...previous.filter(r=>!updatedKeys.has(ncaamRowKey(r))), ...advanced.latest]).catch(error => {
      console.warn("NCAAM scoreboard line fallback unavailable", error instanceof Error ? error.message : String(error));
      return [];
    }) : Promise.resolve([]);
  let analysis, lineups, marketTracking;
  let analysisError = "";
  if (persist) {
    await saveNcaamMarketRows("weekly_market_trends", advanced.latest);
    await archiveNcaamFinalMarkets(date, safeSchedule);
    marketTracking = await refreshNcaamMarketTracking(date, safeSchedule, capturedAt, new Map(games.map(g => [g.gameId, g.conferenceEvidence])));
    await saveNcaamMarketRows("posted_games", records);
    await saveNcaamMarketRows("odds_snapshot", advanced.history, true);
    try {
      analysis = await refreshNcaamAnalysis(date, schedule, capturedAt, refresh, readSchedule);
    } catch (error) {
      analysisError = error instanceof Error ? error.message : String(error);
      console.warn("[ncaam-analysis-deferred]", JSON.stringify({ date, reason: analysisError }));
    }
    lineups = await refreshNcaamLineups(date, games, persist, capturedAt);
  }
  const fallbackLines = await fallbackRead;
  if (persist && fallbackLines.length) {
    for (const row of fallbackLines) {
      const g=schedule.find(g=>g["Game Key"]===row["Game Key"]);
      if (g?.[FIXTURE_REVISION] && Date.parse(row["Updated At"])>=Date.parse(g[REVISION_AT])) {row[FIXTURE_REVISION]=g[FIXTURE_REVISION];row[REVISION_AT]=g[REVISION_AT];}
    }
    try { await saveNcaamMarketRows(NCAAM_SCOREBOARD_LINES, fallbackLines); }
    catch (error) { console.warn("NCAAM scoreboard line fallback save deferred", error); }
  }
  return { ok: true, sport: "NCAAM", date, fallbackQuoteCount:fallbackLines.length, source: "ScoresAndOdds", sourceUrl: loaded.url,
    policy: NCAAM_MARKET_POLICY, capturedAt: new Date(capturedAt).toISOString(), dryRun: !persist,
    games: games.length, matchedGames: bound.rows.length / 4, updatedSides: advanced.latest.length,
    finalSides: advanced.finals.length, historySides: advanced.history.length,
    recoveryCandidates:basketballRecoveryCandidates(games,bound.missing,[...(bound.errors||[]),...marketDiagnostics.errors],marketTracking?.errors.map(e=>e.gameId)||[],[...(slate.rejectedGameIds||[]),...recovery.rejected],date,capturedAt),
    missingMarkets: bound.missing, errors: [...(bound.errors || []), ...marketDiagnostics.errors, ...(warning ? [warning] : []), ...(sourceError ? [sourceError] : []), ...(analysisError ? [`Analysis deferred: ${analysisError}`] : []), ...(marketTracking?.errors.map(e=>`Projection ${e.gameId}: ${e.reason}`) || [])], partial: Boolean(sourceError || warning || marketDiagnostics.errors.length) || bound.missing.length > 0 || Boolean(marketTracking?.errors.length || analysisError || analysis?.deferredForecastDays.length),
    // Source freshness records the committed live phase, not later settlement.
    refreshCompleted: !sourceError && !warning && marketDiagnostics.errors.length === 0 && bound.missing.length === 0 && !marketTracking?.errors.length, analysis, analysisStatus: !persist ? "not-run" : analysisError ? "deferred"
      : analysis?.deferredForecastDays.length ? "partial" : "saved", lineups, marketTracking };
}

export async function readNcaamPublicData(date = ncaamDate()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T12:00:00Z`))
    || new Date(`${date}T12:00:00Z`).toISOString().slice(0,10) !== date) throw new Error("Choose a valid NCAAM slate date.");
  const [savedGames, savedSplits, forecastBundle, state, storedRows, sos, savedLineups, scoreboardLines] = await Promise.all([
    readTursoDatasetByDateKeys("NCAAM", "schedule", [date]),
    readTursoDatasetByDateKeys("NCAAM", "weekly_market_trends", [date]),
    readNcaamForecastBundle(date), readNcaamAnalysis(date), readTursoDatasetByDateKeys("NCAAM", NCAAM_SIGNALS_TAB, [date]),
    loadNcaamSos(Number(date.slice(0,4)) + (Number(date.slice(5,7)) >= 7 ? 1 : 0)),
    readNcaamSavedLineups(date),
    readTursoDatasetByDateKeys("NCAAM", NCAAM_SCOREBOARD_LINES, [date]).catch(() => []),
  ]);
  const games = ncaamDivisionOneSchedule(savedGames);
  const now = Date.now();
  const publications = readPublicHybridGrades(date,games);
  const [publicHybridGrades, primarySpreads, primarySpreadRecords, totalGrades] = await Promise.all([
    publications,
    primaryBoard(date,games,savedSplits,forecastBundle.forecasts,forecastBundle.baseline,forecastBundle.activation,now,publications),
    primaryRecords(date),
    readPublicNcaamTotals(date,true,now),
  ]);
  const owned = new Set(primarySpreads.map(r=>r.gameId));
  const gameKeys = new Set(games.map(game => game["Game Key"]));
  const gameIds = new Set(games.map(game => game["Game ID"]));
  const splits = savedSplits.filter(row => gameKeys.has(row["Game Key"]));
  const restoredHybridGrades = ncaamRestoredHybridGrades(date, games, savedSplits, forecastBundle.forecasts, publicHybridGrades, now);
  const forecasts = forecastBundle.forecasts.filter(forecast => gameIds.has(forecast.gameId)).map(forecast => {
    const game = games.find(game => game["Game ID"] === forecast.gameId && Date.parse(game["Game Time"]) === Date.parse(forecast.tipoff)
      && game["Away Team"] === forecast.away_team && game["Home Team"] === forecast.home_team);
    const observed = Date.parse(game?.["Result Updated"] || "");
    if (!game || game.Source !== "ESPN NCAAM schedule; ScoresAndOdds market lines" || game.Completed !== "TRUE" || game.Status !== "STATUS_FINAL" || !Number.isFinite(observed) || observed > now) return forecast;
    const result = settleNcaamForecast(forecast, { game_id: forecast.gameId, completed: true, status: "STATUS_FINAL", tipoff: forecast.tipoff,
      away: { name: forecast.away_team, score: Number(game["Away Score"]) }, home: { name: forecast.home_team, score: Number(game["Home Score"]) },
      source: { observed_at: game["Result Updated"] } }, forecast.gameId, forecast.lockedAt);
    return { ...forecast, ...result };
  });
  const analysis = buildNcaamSignals({ date, games, splits, forecasts, storedRows, state, sos });
  const lineups = mergeNbaLineups(forecasts.flatMap(f => f.lineup?.sport === "NCAAM" ? [f.lineup] : []), savedLineups)
    .filter(lineup => gameIds.has(lineup.gameId));
  const lastObservation = splits.map(r => r["Updated At"]).filter(Boolean).sort().at(-1) || "";
  const lastUpdated = Number.isFinite(Date.parse(lastObservation)) ? new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  }).format(new Date(lastObservation)) : "";
  const savedModels = state.modelRecords?.version === NCAAM_MODEL_RECORD_POLICY ? state.modelRecords : undefined;
  const modelRecords = summarizeNcaamModelRecords(updateNcaamModelRecords(savedModels, forecasts, games, Date.now(), [date], true), date);
  const modelPlays = ncaamModelPlays(forecasts, games);
  // Audit histories stay in storage; the board needs just the latest scores
  // and visible adjustment summary, not a growing copy of every market tick.
  const checkedGrades = pendingBasketballGrades("NCAAM",date,games,splits,forecastBundle.forecasts,forecastBundle.baseline,publicHybridGrades,now,await flipActivation())
    .map(card=>owned.has(card.gameId) ? {...card,markets:card.markets.filter(m=>m.market==="Total")} : card)
    .filter(card=>card.markets.length);
  const publicForecasts = forecasts.map(f=>!f.market_tracking ? f : { ...f, market_tracking:Object.fromEntries(
    Object.entries(f.market_tracking).filter(([key])=>!["histories","parameters"].includes(key))) });
  analysis.board = await attachSituationBoard(analysis.board, "NCAAM");
  const official = signalEzpzPayload(analysis.board, "NCAAM", date);
  const situation = usesSituationRules("NCAAM", date);
  const ezpzHistory = situation ? official.aiPickRecordRows.map(row => ({ ...row, id: row.id || `${row.date}|${row.game}|${row.selection}`, gameTime: row.gameTime || row.date }))
    : ncaamEzpzSelections(Object.values(analysis.tests));
  const ezpzSelections = ncaamEzpzSelections(analysis.board.sides.filter(side => side.selected));
  const last7Start = new Date(Date.parse(`${date}T12:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
  const ezpzRecords = { overall: situation ? official.ezpzRecords.overall : ncaamRecordTotals(ezpzHistory.filter(row => row.date <= date)),
    last7Days: situation ? official.ezpzRecords.last7Days : ncaamRecordTotals(ezpzHistory.filter(row => row.date >= last7Start && row.date <= date)),
    history: ezpzHistory.filter(row => row.date <= date).sort((a, b) => b.gameTime.localeCompare(a.gameTime)) };
  return { ok: true, sport: "NCAAM", today: date, lastUpdated,
    consolidation: state.consolidation, ...official,
    tiles: { last7Days: { ...modelRecords.last7Days, label: "NCAAM model" }, overallGreen: { ...modelRecords.overall, label: "NCAAM model" },
      pendingGreen: modelPlays.filter(row => !row.result).length, bestPlaysToday: modelPlays.length },
    bestPlays: modelPlays, slateToday: games, betTrackerRows: [], trendPlays: analysis.plays, recordSummary: [], last7RecordSummary: [],
    ncaamMarket: { consolidation: state.consolidation, sport: "NCAAM" as const, source: "ScoresAndOdds", date, availableDates: [...new Set([date, ...state.archiveDates])].sort(), games, splits,
      scoreboardLines: scoreboardLines.filter(row => gameKeys.has(row["Game Key"])),
      forecasts: publicForecasts, primarySpreads:primarySpreads.map(card=>withNcaamProjectionRanks(card,games,Date.now())), primarySpreadRecords, totalGrades:totalGrades.map(card=>withNcaamConfidenceRank(card,games)), totalsProgressiveActive:ncaamTotalsPublicActive(date), publicHybridGrades, restoredHybridGrades, flipRecords:await readFlipRecords(date),
      pendingAdjustedGrades:checkedGrades.filter(card => now < card.expiresAt),
      lastCheckedPendingGrades:checkedGrades.filter(card => now >= card.expiresAt),
      modelRecords, modelPlays, ezpzSelections, ezpzRecords, lineups, warrenNolan: sos,
      marketTracking: { modelVersion:NCAAM_MARKET_TRACKING.model_version, profile:NCAAM_MARKET_TRACKING.profile,
        activatedAt:forecastBundle.activation?.activatedAt || null, gradingStatus:"ungraded", historicalRecordsRegraded:false },
      modelStatus: ncaamTotalsPublicActive(date)
        ? "Totals v1 publishes locked B-or-higher plays with market confirmation. Spread grades retain their existing policy."
        : primarySpreads.length
        ? "Primary spread grades use paired pregame cover probabilities. Totals are ungraded."
        : date >= "2026-12-01" && forecastBundle.activation
        ? "Published conference hybrid grades are available in Graded Plays. Projections show the saved model."
        : forecastBundle.activation ? "Market-tracked projections active. New grades pending; earlier recorded plays retain their original grades." : "Market tracking will activate on the next scheduled collection. New grades pending.",
      trendPlays: analysis.plays, leaderboard: state.leaderboard, signals: analysis.board, stale: analysis.stale,
      refreshPolicy: "30 minutes until 90 minutes before tipoff, then 5 minutes", finalWindow: earlyFinalEnabled(now) && date>="2026-12-29" ? "10–30 minutes before tipoff" : "10–20 minutes before tipoff" } };
}
