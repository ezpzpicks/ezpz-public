import { recoverNbaFixtures, readNbaRevisionMarketSeeds } from "./nbaFixtureRecovery";
import { basketballRecoveryCandidates } from "./gameRecoveryDiagnostics";
import { workloadLineupValid } from "./nbaConditionalWorkload";
import { readPublicNbaGrades, readNbaPublicGradeActivation } from "./nbaPublicGradeStore";
import { advanceNbaPaperGrades, readNbaPaperSlate, readyEarlyNbaReceipts } from "./nbaPaperGradeStore";
import { NBA_ROLLING_VERSION } from "./nbaPaperGrades";
import { loadScoresAndOddsConsensus } from "./scoresAndOddsBettingSplits";
import { readTursoDatasetByDateKeys } from "./tursoStore";
import { advanceNbaMarkets, bindNbaSplits, NBA_MARKET_POLICY, nbaDate, normalizeNbaSlateIsolated, nbaEarlyWindow } from "./nbaMarketCore";
import { saveNbaMarketRows } from "./nbaMarketStore";
import { readNbaForecastBundle, readNativeNbaForecasts } from "./nbaForecasts";
import { refreshMarketProjections } from "./marketProjectionStore";
import { normalizeProjectionBaseline, publicTrackedProjection } from "./marketProjectionTracking";
import { reversedMarketForCapture, REVERSED_MARKET_FROM, trackingModelVersion } from "./marketProjectionPolicy";
import { nbaScheduleRows, readNbaAnalysis, refreshNbaAnalysis } from "./nbaAnalysis";
import { buildNbaSignals } from "./nbaAnalysisCore";
import { NBA_SIGNALS_TAB } from "./nbaTrendLeaderboard";
import { NBA_MODEL_RECORD_POLICY, nbaEzpzSelections, currentNbaModelPlays, nbaRecordTotals, summarizeNbaModelRecords, updateNbaModelRecords } from "./nbaRecords";
import { readNbaModelRecordSeed } from "./nbaModelRecordStore";
import { readNbaSavedLineups, refreshNbaLineups } from "./nbaLineups";
import { mergeNbaLineups, type NbaGameLineup } from "./nbaLineupsCore";
import { signalEzpzPayload } from "./signalPicks";
import { usesSituationRules } from "./situationRules";
import { attachSituationBoard } from "./situationStore";

export async function collectNbaMarket({ persist = true, now = Date.now(), refresh }: {
  persist?: boolean; now?: number; refresh?: { policy: string; intervalMinutes: number };
} = {}) {
  const date = nbaDate(now);
  const response = await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${date.replaceAll("-", "")}&limit=1000`, {
    cache: "no-store", signal: AbortSignal.timeout(12_000), headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`ESPN NBA schedule request failed: ${response.status}`);
  const payload = await response.json();
  let {games,rejected:scheduleIssues} = normalizeNbaSlateIsolated(payload, date, Date.now());
  if(!games.length&&scheduleIssues.length) throw Object.assign(new Error(`NBA schedule has no verified events: ${JSON.stringify(scheduleIssues)}`),
    {recoveryCandidates:basketballRecoveryCandidates([],[],[],[],scheduleIssues.map(e=>e.gameId),date,Date.now())});
  if(scheduleIssues.length) console.warn("NBA isolated malformed schedule events",scheduleIssues);
  let schedule = nbaScheduleRows(games, now);
  if (persist) {
    const recovered=await recoverNbaFixtures(schedule,Date.now());
    schedule=recovered.schedule;
    games=games.filter(g=>!recovered.rejected.has(g.gameId));
    scheduleIssues=[...scheduleIssues,...[...recovered.rejected].map(gameId=>({gameId,reason:"Unverified revised fixture"}))];
  }
  // Persist the verified schedule even while lines are unpublished. Otherwise
  // a cold/new-date collector cannot know when to enter the final countdown.
  if (persist) {
    await saveNbaMarketRows("schedule", schedule);
    await saveNbaMarketRows("posted_games", schedule);
  }
  const loaded = await loadScoresAndOddsConsensus("NBA", { date });
  const capturedAt = Date.now();
  const bound = bindNbaSplits(loaded.splits, games, capturedAt);
  for(const row of bound.rows){
    const game=schedule.find(g=>g["Game Key"]===row["Game Key"]);
    if(game?.["Fixture Revision"]){row["Fixture Revision"]=game["Fixture Revision"];row["Fixture Revision At"]=game["Fixture Revision At"];}
  }
  const upcoming = games.filter(g => g.status === "STATUS_SCHEDULED" && Date.parse(g.tipoff) > capturedAt);
  if (upcoming.length && !bound.rows.length) throw Object.assign(new Error(`NBA ScoresAndOdds returned no complete matching spread/total pairs: ${bound.missing.join(", ")}`),
    {recoveryCandidates:basketballRecoveryCandidates(games,bound.missing,bound.errors,[],[],date,capturedAt)});
  const previous = await readTursoDatasetByDateKeys("NBA", "weekly_market_trends", [date]);
  const seedNeeded=schedule.filter(g=>g["Fixture Revision"]&&!previous.some(r=>r["Game Key"]===g["Game Key"]));
  let seeds:typeof previous=[];
  if(seedNeeded.length)try{seeds=await readNbaRevisionMarketSeeds(seedNeeded);}
  catch(error){
    const blocked=new Set(seedNeeded.map(g=>g["Game Key"]));
    bound.rows=bound.rows.filter(r=>!blocked.has(r["Game Key"]));
    bound.errors.push(...seedNeeded.map(g=>`Fixture ${g["Game ID"]}: revised market tape unavailable`));
  }
  const seedKeys=new Set(seeds.map(r=>r["Game Key"])),prior=[...previous,...seeds];
  let earlyEligible = new Set<string>();
  const earlyCandidates = new Set(games.filter(g=>nbaEarlyWindow(Date.parse(g.tipoff),capturedAt)).map(g=>g.gameId));
  if (persist && earlyCandidates.size) {
    try {
      const tentative = advanceNbaMarkets(bound.rows,prior,capturedAt,earlyCandidates,seedKeys);
      earlyEligible = await readyEarlyNbaReceipts(date,schedule,tentative.finals,capturedAt);
    } catch (error) { console.warn("[NBA] Early receipt preflight deferred; normal lock window retained",error); }
  }
  const advanced = advanceNbaMarkets(bound.rows, prior, capturedAt, earlyEligible,seedKeys);
  if(advanced.errors.length) console.warn("NBA isolated malformed market histories",advanced.errors);
  let analysis, marketTracking, publicGrades;
  if (persist) {
    await saveNbaMarketRows("weekly_market_trends", advanced.latest);
    await saveNbaMarketRows("odds_snapshot", advanced.history, true);
    await saveNbaMarketRows("public_split_snapshots", advanced.finals);
    try { const grades=await advanceNbaPaperGrades(date, schedule); publicGrades = { evaluated:true,...grades,deferred:Boolean(grades?.deferredGameIds.length) }; }
    catch (error) { publicGrades = { deferred:true }; console.error("[nba-paper-grades] Publication deferred", error); }
    const native = await readNativeNbaForecasts(date);
    const baselines = native.flatMap(f => { const b = normalizeProjectionBaseline("NBA", f, date, f.tipoff); return b ? [b] : []; });
    marketTracking = await refreshMarketProjections("NBA", baselines, advanced.latest, [date], capturedAt);
    analysis = await refreshNbaAnalysis(date, schedule, capturedAt, refresh);
  }
  // A lineup-provider outage must never prevent a real market observation or
  // its final pregame lock from being saved.
  let lineups;
  try { lineups = await refreshNbaLineups(date, games, persist, capturedAt); }
  catch (error) {
    console.warn("NBA lineup refresh unavailable; market snapshots saved independently", error);
    lineups = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  return { ok: true, sport: "NBA", date, source: "ScoresAndOdds", sourceUrl: loaded.url,
    policy: NBA_MARKET_POLICY, capturedAt: new Date(capturedAt).toISOString(), dryRun: !persist,
    games: games.length, matchedGames: bound.rows.length / 4, updatedSides: advanced.latest.length,
    finalSides: advanced.finals.length, historySides: advanced.history.length,
    missingMarkets: bound.missing, errors: [...bound.errors,...advanced.errors], scheduleIssues,
    recoveryCandidates: basketballRecoveryCandidates(games,bound.missing,[...bound.errors,...advanced.errors],publicGrades && "deferredGameIds" in publicGrades ? (publicGrades.deferredGameIds||[]) : [],scheduleIssues.map(e=>e.gameId),date,capturedAt),
    partial: bound.missing.length > 0 || advanced.errors.length > 0 || scheduleIssues.length > 0,
    refreshCompleted: bound.missing.length === 0 && advanced.errors.length === 0 && scheduleIssues.length === 0 && !publicGrades?.deferred, lineups, analysis, marketTracking, publicGrades };
}

export async function readNbaPublicData(date = nbaDate()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T12:00:00Z`))
    || new Date(`${date}T12:00:00Z`).toISOString().slice(0,10) !== date) throw new Error("Choose a valid NBA slate date.");
  const [games, splits, bundle, state, storedRows, savedLineups] = await Promise.all([
    readTursoDatasetByDateKeys("NBA", "schedule", [date]),
    readTursoDatasetByDateKeys("NBA", "weekly_market_trends", [date]),
    readNbaForecastBundle(date), readNbaAnalysis(date), readTursoDatasetByDateKeys("NBA", NBA_SIGNALS_TAB, [date]),
    readNbaSavedLineups(date),
  ]);
  const now = Date.now();
  const [oldTrialGrades, publicTrialActivatedAt, paper] = await Promise.all([
    readPublicNbaGrades(date, games), readNbaPublicGradeActivation(), readNbaPaperSlate(date,games,splits,now),
  ]);
  const rollingGames = new Set(paper.forecasts.map(f=>f.gameId));
  const publicTrialGrades = [...oldTrialGrades.filter(c=>!rollingGames.has(c.gameId)),...paper.finals];
  const forecasts = bundle.forecasts.filter(f => workloadLineupValid(f,savedLineups));
  const lineups = mergeNbaLineups(forecasts.flatMap(forecast => forecast.lineup ? [forecast.lineup as NbaGameLineup] : []), savedLineups);
  const analysis = buildNbaSignals({ date, games, splits, forecasts, storedRows, state });
  const lastObservation = splits.map(r => r["Updated At"]).filter(Boolean).sort().at(-1) || "";
  const lastUpdated = Number.isFinite(Date.parse(lastObservation)) ? new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  }).format(new Date(lastObservation)) : "";
  const savedModels = state.modelRecords?.version === NBA_MODEL_RECORD_POLICY ? state.modelRecords : await readNbaModelRecordSeed(date);
  const modelRecords = summarizeNbaModelRecords(updateNbaModelRecords(savedModels, forecasts, games, Date.now(), [date]), date);
  const modelPlays = currentNbaModelPlays(forecasts, games);
  analysis.board = await attachSituationBoard(analysis.board, "NBA");
  const official = signalEzpzPayload(analysis.board, "NBA", date);
  const situation = usesSituationRules("NBA", date);
  const ezpzHistory = situation ? official.aiPickRecordRows.map(row => ({ ...row, id: row.id || `${row.date}|${row.game}|${row.selection}`, gameTime: row.gameTime || row.date }))
    : nbaEzpzSelections(Object.values(analysis.tests));
  const ezpzSelections = nbaEzpzSelections(analysis.board.sides.filter(side => side.selected));
  const last7Start = new Date(Date.parse(`${date}T12:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
  const ezpzRecords = { overall: situation ? official.ezpzRecords.overall : nbaRecordTotals(ezpzHistory.filter(row => row.date <= date)),
    last7Days: situation ? official.ezpzRecords.last7Days : nbaRecordTotals(ezpzHistory.filter(row => row.date >= last7Start && row.date <= date)),
    history: ezpzHistory.filter(row => row.date <= date).sort((a, b) => b.gameTime.localeCompare(a.gameTime)) };
  return { ok: true, sport: "NBA", today: date, lastUpdated,
    consolidation: state.consolidation, ...official,
    tiles: { last7Days: { ...modelRecords.last7Days, label: "NBA model" }, overallGreen: { ...modelRecords.overall, label: "NBA model" },
      pendingGreen: modelPlays.filter(row => !row.result).length, bestPlaysToday: modelPlays.length },
    bestPlays: modelPlays, slateToday: games, betTrackerRows: [], trendPlays: analysis.plays, recordSummary: [], last7RecordSummary: [],
    nbaMarket: { progressiveActive:paper.progressiveActive, pendingAdjustedGrades:paper.pending, publicTrialGrades, publicTrialActivatedAt, consolidation: state.consolidation, source: "ScoresAndOdds", date, availableDates: [...new Set([date, ...state.archiveDates])].sort(), games, splits,
      forecasts: [...forecasts.filter(f=>!rollingGames.has(f.gameId)).map(({ lineup, ...forecast }) => forecast.market_tracking ? publicTrackedProjection(forecast) : forecast),...paper.forecasts],
      marketTracking: { modelVersion: paper.forecasts.length ? NBA_ROLLING_VERSION : trackingModelVersion("NBA",reversedMarketForCapture(Date.now())), adjustmentPolicyEffectiveAt: REVERSED_MARKET_FROM, profile: "balanced", activatedAt: bundle.activation?.activatedAt || null,
        gradingStatus: "ungraded", historicalRecordsRegraded: false },
      modelRecords, modelPlays, ezpzSelections, ezpzRecords, lineups,
      trendPlays: analysis.plays, leaderboard: state.leaderboard, signals: analysis.board, stale: analysis.stale,
      refreshPolicy: "30 minutes until 90 minutes before tipoff, then 5 minutes", finalWindow: "10–30 minutes before tipoff (early locks require verified ready inputs)" } };
}
