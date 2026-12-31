import { ncaamRecoveryDue, ncaamRecoveryStatus } from "./ncaamPregameRecovery";
import { advanceNcaamTotalsResearch } from "./ncaamTotalsResearchStore";
import { advancePublicGrades } from "./ncaamPublicGradeStore";
import { conferenceHybridActive, conferenceHybridDecision, NCAAM_CONFERENCE_HYBRID_MODEL, NCAAM_CONFERENCE_HYBRID_FROM, NCAAM_CONFERENCE_HYBRID_FROM_ET, type ConferenceEvidence } from "./ncaamConferenceHybrid";
import { readTursoDatasetByDateKeys, runTursoSql, runTursoAtomicSql, invalidateTursoDatasetReadCache, type TursoRow } from "./tursoStore";
import { ncaamDate, ncaamTeamKey } from "./ncaamMarketCore";
import { ncaamTrackingInputs, ncaamBaselineTrackingInputs, ncaamTrackingFingerprint, ncaamTrackingDigest, buildNcaamTrackedForecast, validNcaamTrackingForecast, NcaamTrackingDataPending } from "./ncaamMarketTracking";
import { NCAAM_MARKET_TRACKING as P, NCAAM_REVERSED_SPREAD_FROM, NCAAM_REVERSED_SPREAD_MODEL, NCAAM_REVERSED_TOTAL_MODEL, NCAAM_REVERSED_TOTAL_FROM, NCAAM_TRACKING_ACTIVATION_TAB, NCAAM_TRACKING_FORECAST_TAB,
  type NcaamTrackingActivation } from "./ncaamMarketTrackingPolicy";
import { marketCapPolicyForNewCapture, marketTime } from "./ncaamMarketFlow";
import { REVISED_NCAAM_BASE } from "./ncaamBaseRevision";
import { ncaamPointProjection } from "./ncaamPointEdges";
import { fixtureForecastMatches, FIXTURE_REVISION } from "./ncaamFixtureIdentity";
export { ncaamTrackingDigest } from "./ncaamMarketTracking";
type Row = Record<string, any>;
const q = (value: unknown) => `'${String(value ?? "").replaceAll("'", "''")}'`;
const parse = (rows: TursoRow[]) => rows.flatMap(row => { try { return [JSON.parse(row["Details JSON"])]; } catch { return []; } });
/** Read only the latest payload per game; all earlier audit snapshots stay saved.
 * A slow first connection cannot consume the database client's full 30s timeout.
 * This query is read-only, so a single timeout retry does not replay any writes. */
type TrackingReadScope = { all: string[]; urgent: string[] };
export async function readNcaamTrackingLatestRows(date: string): Promise<TursoRow[]> {
  // Public readers never need to rerun the entire large joined payload query
  // after a timeout. Freeze the exact row IDs first, then retrieve immutable
  // payloads in small batches. Do not return a partial slate on read failure.
  return (await readTrackingRows(date)).rows;
}

async function readTrackingRows(date: string, scope?: TrackingReadScope) {
  if (scope && !scope.all.length) return { rows: [] as TursoRow[], scope: scope.all };
  const selector = `sport='NCAAM' AND dataset=${q(NCAAM_TRACKING_FORECAST_TAB)} AND date_key=${q(date)}`;
  const sqlFor = (keys?: string[]) => `WITH ranked AS (SELECT row_index,ROW_NUMBER() OVER (PARTITION BY game_key ORDER BY snapshot_time DESC,row_index DESC) AS rank FROM dataset_rows WHERE ${selector}${keys ? ` AND game_key IN (${keys.map(q).join(",")})` : ""}) SELECT d.payload_json FROM ranked r JOIN dataset_rows d ON d.sport='NCAAM' AND d.dataset=${q(NCAAM_TRACKING_FORECAST_TAB)} AND d.row_index=r.row_index WHERE r.rank=1`;
  const started = Date.now();
  const budgets = [8_000, 12_000] as const;
  for (const [attempt, timeoutMs] of budgets.entries()) {
    const keys = attempt && scope?.urgent.length ? scope.urgent : scope?.all;
    try {
      const rows = attempt && !scope
        ? await readPublicTrackingRetry(date, selector)
        : (await runTursoSql([sqlFor(keys)], AbortSignal.timeout(timeoutMs)))[0];
      const result = rows.map(row => JSON.parse(row.payload_json));
      if (attempt) console.info("[ncaam-tracking-latest-read]", JSON.stringify({ date, status:"recovered", elapsedMs:Date.now()-started, rows:result.length, requestedGames:keys?.length }));
      return { rows: result as TursoRow[], scope: keys };
    } catch (error) {
      const timeout = error instanceof Error && error.name === "TimeoutError";
      const retry = timeout && attempt === 0;
      console.warn("[ncaam-tracking-latest-read]", JSON.stringify({ date, status:retry ? "retrying" : "failed", attempt:attempt+1, timeout, elapsedMs:Date.now()-started }));
      if (!retry) throw error;
    }
  }
  throw new Error("NCAAM tracking read exhausted its fixed retry budget.");
}
// Identical latest-row selection to the normal ranked query. The tracking
// archive is insert-only; a later capture cannot change these selected IDs.
// Force the existing date index and keep the ranking query metadata-only.
async function readPublicTrackingRetry(date: string, selector: string): Promise<TursoRow[]> {
  const [ids] = await runTursoSql([`WITH ranked AS (
    SELECT game_key, row_index, ROW_NUMBER() OVER (PARTITION BY game_key ORDER BY snapshot_time DESC,row_index DESC) AS rank
    FROM dataset_rows INDEXED BY idx_dataset_rows_date WHERE ${selector}
  ) SELECT row_index FROM ranked WHERE rank=1 ORDER BY game_key`], AbortSignal.timeout(12_000));
  const indices = ids.map(row => row.row_index);
  if (indices.some(index => !/^\d+$/.test(index)) || new Set(indices).size !== indices.length)
    throw Error("Invalid NCAAM tracking row identities");
  const batches: string[][] = [];
  for (let offset = 0; offset < indices.length; offset += 12) batches.push(indices.slice(offset, offset + 12));
  // Share an absolute read budget across payload batches. Do not overload the
  // database with unbounded concurrent connections on a large college slate.
  const signal = AbortSignal.timeout(15_000), results = new Map<string, TursoRow>();
  for (let offset = 0; offset < batches.length; offset += 3) {
    const group = await Promise.all(batches.slice(offset, offset + 3).map(async batch => {
      const [rows] = await runTursoSql([`SELECT row_index,payload_json FROM dataset_rows WHERE ${selector}
        AND row_index IN (${batch.join(",")}) ORDER BY row_index`], signal);
      const received = new Set(rows.map(row => row.row_index));
      if (rows.length !== batch.length || batch.some(index => !received.has(index)))
        throw Error(`Incomplete NCAAM tracking retry for ${date}`);
      return rows;
    }));
    for (const row of group.flat()) results.set(row.row_index, row);
  }
  // Maintain game-key order even when row IDs are out of order by game.
  return indices.map(index => results.get(index)!);
}
export async function readNcaamTrackingActivation(): Promise<NcaamTrackingActivation | null> {
  const rows = parse(await readTursoDatasetByDateKeys("NCAAM", NCAAM_TRACKING_ACTIVATION_TAB, ["policy"]));
  if (!rows.length) return null;
  if (rows.length!==1 || rows[0].policy!==P.flow_policy || rows[0].modelVersion!==P.model_version || !Number.isFinite(Date.parse(rows[0].activatedAt))) throw new Error("Market tracking activation is invalid.");
  return rows[0];
}
/** Insert-only snapshots: first successful publication owns an identity forever. */
export async function appendNcaamTrackingRows(dataset: string, rows: TursoRow[]) {
  for (let start=0; start<rows.length; start+=10) {
    const batch = rows.slice(start,start+10), statements: string[] = [];
    for (const row of batch) {
      const identity = `sport='NCAAM' AND dataset=${q(dataset)} AND date_key=${q(row.Date)} AND game_key=${q(row["Game Key"])} AND market=${q(row.Market)} AND selection=${q(row.Selection)}`;
      const values = ["'NCAAM'",q(dataset),`(SELECT MAX(COALESCE(MAX(row_index),0),COALESCE((SELECT row_count FROM dataset_manifest WHERE sport='NCAAM' AND dataset=${q(dataset)}),0))+1 FROM dataset_rows WHERE sport='NCAAM' AND dataset=${q(dataset)})`,q(JSON.stringify(row)),"''",q(row.Date),q(row["Game Key"]),q(row.Game),q(row.Market),q(row.Selection),"''",q(row["Snapshot Time ET"]||row["Updated At"]),q(row["Updated At"])];
      let f:Row|null=null;
      if(dataset===NCAAM_TRACKING_FORECAST_TAB){try{f=JSON.parse(row["Details JSON"]);}catch{continue;}}
      const revisionGuard=f ? ` AND NOT EXISTS(SELECT 1 FROM dataset_rows s WHERE s.sport='NCAAM' AND s.dataset='schedule'
        AND s.date_key=${q(row.Date)} AND s.game_key=${q(row["Game Key"])}
        AND COALESCE(json_extract(s.payload_json,'$."Fixture Revision"'),'')<>''
        AND (julianday(json_extract(s.payload_json,'$."Game Time"'))<>julianday(${q(f.tipoff)})
          OR ${q(f.fixture_revision)}<>COALESCE(json_extract(s.payload_json,'$."Fixture Revision"'),'')
          OR ${q(f.fixture_venue_id)}<>COALESCE(json_extract(s.payload_json,'$."Venue ID"'),'')
          OR ${typeof f.neutral_site==="boolean"?Number(f.neutral_site):-1}<>CASE json_extract(s.payload_json,'$."Neutral Site"') WHEN 'true' THEN 1 WHEN 'false' THEN 0 ELSE -2 END))`:"";
      statements.push(`INSERT INTO dataset_rows (sport,dataset,row_index,payload_json,source_hash,date_key,game_key,game,market,selection,result,snapshot_time,imported_at) SELECT ${values.join(",")} WHERE NOT EXISTS (SELECT 1 FROM dataset_rows WHERE ${identity})${revisionGuard}`);
    }
    statements.push(`INSERT INTO dataset_manifest (sport,dataset,source_workbook,source_worksheet,headers_json,row_count,imported_at,source_kind) VALUES ('NCAAM',${q(dataset)},'turso-native',${q(dataset)},${q(JSON.stringify([...new Set(batch.flatMap(Object.keys))]))},(SELECT COALESCE(MAX(row_index),0) FROM dataset_rows WHERE sport='NCAAM' AND dataset=${q(dataset)}),${q(batch[0]["Updated At"])},'turso') ON CONFLICT(sport,dataset) DO UPDATE SET row_count=MAX(dataset_manifest.row_count,excluded.row_count),headers_json=excluded.headers_json,imported_at=excluded.imported_at`);
    try { await runTursoAtomicSql(statements); }
    finally { invalidateTursoDatasetReadCache("NCAAM",dataset); }
  }
}
async function activate(now: number) {
  const old = await readNcaamTrackingActivation();
  if (old) return old;
  const value: NcaamTrackingActivation = { policy:P.flow_policy, modelVersion:P.model_version, activatedAt:new Date(now).toISOString(), gradingStatus:"ungraded" };
  await appendNcaamTrackingRows(NCAAM_TRACKING_ACTIVATION_TAB,[{ Date:"policy","Game Key":P.flow_policy, Market:"Activation",Selection:P.model_version,"Updated At":value.activatedAt,"Details JSON":JSON.stringify(value) }]);
  const saved = await readNcaamTrackingActivation();
  if (!saved) throw new Error("Market tracking activation was not saved.");
  return saved;
}
export function reversedTotalForNewCapture(observed: number) {
  return process.env.NCAAM_TOTAL_REVERSAL_DISABLED !== "1" && observed >= Date.parse(NCAAM_REVERSED_TOTAL_FROM);
}
export function reversedSpreadForNewCapture(observed: number) {
  return reversedTotalForNewCapture(observed) && process.env.NCAAM_SPREAD_REVERSAL_DISABLED !== "1" && observed >= Date.parse(NCAAM_REVERSED_SPREAD_FROM);
}
export async function refreshNcaamMarketTracking(date: string, schedule: TursoRow[], now: number, conferenceEvidence = new Map<string, ConferenceEvidence | undefined>()) {
  const capPolicy = marketCapPolicyForNewCapture();
  const activation = await activate(now);
  const scheduled = schedule.filter(g=>g.Date===date && g.Status==="STATUS_SCHEDULED" &&
    Date.parse(g["Game Time"])>now);
  const key = (game: TursoRow) => `${date}|ncaam|${game["Game ID"]}`;
  const all = [...new Set([...scheduled,...schedule.filter(g=>g.Date===date && ncaamRecoveryStatus(g) && ncaamRecoveryDue(date,g["Game Time"],now))].map(key))];
  const urgent = [...new Set(scheduled.filter(g=>Date.parse(g["Game Time"])-now<=30*60_000).map(key))];
  const [baseRows, splits, savedRows] = await Promise.all([
    readTursoDatasetByDateKeys("NCAAM","ncaam_model_forecasts",[date]),
    readTursoDatasetByDateKeys("NCAAM","weekly_market_trends",[date]),
    readTrackingRows(date,{all,urgent}),
  ]);
  // Keep the exact Python-written payload with the same parsed baseline used for scoring.
  const baselineDetails = new Map(baseRows.flatMap(row => {
    const details = row["Details JSON"];
    return typeof details === "string" ? parse([row]).map(f => [f, details] as const) : [];
  }));
  const baselines = [...baselineDetails.keys()], saved = parse(savedRows.rows),
    byId = new Map(baselines.map(f=>[f.recordId,f]));
  const valid = saved.filter(f=>schedule.some(g=>g["Game ID"]===f.gameId && fixtureForecastMatches(g,f)) && byId.has(f.market_tracking?.baseline_forecast_record_id)
    && validNcaamTrackingForecast(f,byId.get(f.market_tracking.baseline_forecast_record_id),activation,now));
  const identities = new Set(valid.map(f=>f.recordId)), newRows: TursoRow[] = [], errors: {gameId:string;reason:string}[] = [];
  let waitingForBaseline = 0, waitingForFreshMarket = 0;
  // Defer non-urgent games after a narrowed retry; their archived state is unknown, not empty.
  const covered = new Set(savedRows.scope);
  for (const game of scheduled.filter(g=>covered.has(key(g)))) {
    const gid = String(game["Game ID"]);
    if (valid.some(f=>f.gameId===gid && f.market_tracking.final_pregame)) continue;
    try {
      let inputs = ncaamTrackingInputs(game,splits,now);
      const cutoff = inputs?.finalPregame ? marketTime(inputs.observedAt) : now;
      const candidates = baselines.filter(f=>String(f.gameId)===gid && (f.modelVersion===P.baseline_model
        || (f.modelVersion===REVISED_NCAAM_BASE && f.away_id===game["Away Team ID"] && f.home_id===game["Home Team ID"]))
        && Date.parse(f.lockedAt)<=cutoff && Date.parse(f.tipoff)===Date.parse(game["Game Time"])
        && ncaamTeamKey(f.home_team)===ncaamTeamKey(game["Home Team"]) && ncaamTeamKey(f.away_team)===ncaamTeamKey(game["Away Team"])
        && fixtureForecastMatches(game,f) && ncaamPointProjection(f))
        .sort((a,b)=>Number(b.modelVersion===REVISED_NCAAM_BASE)-Number(a.modelVersion===REVISED_NCAAM_BASE)
          || Date.parse(b.lockedAt)-Date.parse(a.lockedAt)||String(b.recordId).localeCompare(String(a.recordId)));
      const base = candidates[0];
      if (!base) { waitingForBaseline++; if (game[FIXTURE_REVISION]) errors.push({gameId:gid,reason:"Awaiting newly verified fixture baseline"}); continue; }
      if (!inputs) {
        inputs = ncaamBaselineTrackingInputs(base,candidates,now);
      }
      if (now-marketTime(inputs.observedAt)>P.maximum_market_age_minutes*60_000) { waitingForFreshMarket++; continue; }
      // Leave the established final window intact if the collector missed it.
      if (marketTime(game["Game Time"])-now<10*60_000 && !inputs.finalPregame) continue;
      const policyEnabled = process.env.NCAAM_CONFERENCE_HYBRID_DISABLED !== "1";
      const evidence = conferenceEvidence.get(gid);
      const hybrid = policyEnabled && conferenceHybridActive(base.tipoff,now)
        ? conferenceHybridDecision({gameId:gid,tipoff:base.tipoff}, evidence?.awayTeamId === game["Away Team ID"]
          && evidence?.homeTeamId === game["Home Team ID"] ? evidence : undefined) : undefined;
      const digest = ncaamTrackingDigest(ncaamTrackingFingerprint(base,inputs,capPolicy,hybrid));
      const reversed = !hybrid && reversedTotalForNewCapture(marketTime(inputs.observedAt));
      const reversedSpread = !hybrid && reversedSpreadForNewCapture(marketTime(inputs.observedAt));
      const id = `${gid}|${hybrid ? NCAAM_CONFERENCE_HYBRID_MODEL : reversedSpread ? NCAAM_REVERSED_SPREAD_MODEL : reversed ? NCAAM_REVERSED_TOTAL_MODEL : P.model_version}|${digest}`;
      if (identities.has(id)) continue;
      const forecast = buildNcaamTrackedForecast(base,inputs,activation,now,digest,capPolicy,reversed,reversedSpread,hybrid);
      newRows.push({ Date:date,"Game Key":`${date}|ncaam|${gid}`,"Game ID":gid,Game:`${base.away_team} @ ${base.home_team}`,Market:"Forecast",Selection:forecast.recordId,"Snapshot Time ET":forecast.lockedAt,"Updated At":forecast.lockedAt,"Details JSON":JSON.stringify(forecast) });
    } catch (error) {
      if (error instanceof NcaamTrackingDataPending) waitingForFreshMarket++;
      else errors.push({gameId:gid,reason:error instanceof Error?error.message:String(error)});
    }
  }
  await appendNcaamTrackingRows(NCAAM_TRACKING_FORECAST_TAB,newRows);
  const spreadDiagnostics: {gameId:string;reason:string}[] = [];
  if (process.env.VERCEL_ENV === "production" && process.env.NCAAM_PUBLIC_HYBRID_GRADES_DISABLED !== "1") {
    try {
      await advancePublicGrades(date,schedule,[...valid,...parse(newRows)],byId,activation,conferenceEvidence,spreadDiagnostics);
    } catch (error) {
      console.error("[ncaam-public-hybrid-grades] Publication deferred", error);
    }
  }
  try {
    await advanceNcaamTotalsResearch(date,schedule,[...valid,...parse(newRows)],byId,activation,conferenceEvidence,Date.now(),baselineDetails);
  } catch {
    // Private research must never block public projections or spread grades.
    console.warn("[ncaam-totals-forward] Research capture deferred");
  }
  // A missing probability input is visible without changing refresh cadence.
  if (spreadDiagnostics.length) console.warn("[ncaam-primary-spread-v1]",JSON.stringify(spreadDiagnostics));
  const modelVersion = process.env.NCAAM_CONFERENCE_HYBRID_DISABLED !== "1" && date >= NCAAM_CONFERENCE_HYBRID_FROM_ET && now >= Date.parse(NCAAM_CONFERENCE_HYBRID_FROM) ? NCAAM_CONFERENCE_HYBRID_MODEL : reversedSpreadForNewCapture(now) ? NCAAM_REVERSED_SPREAD_MODEL : reversedTotalForNewCapture(now) ? NCAAM_REVERSED_TOTAL_MODEL : P.model_version;
  console.info("[ncaam-market-projection]",JSON.stringify({date,model:modelVersion,captured:newRows.length,waitingForBaseline,waitingForFreshMarket,errors}));
  return { modelVersion,activatedAt:activation.activatedAt,spreadPolicyEffectiveAt:modelVersion===NCAAM_CONFERENCE_HYBRID_MODEL ? NCAAM_CONFERENCE_HYBRID_FROM : NCAAM_REVERSED_SPREAD_FROM,totalPolicyEffectiveAt:modelVersion===NCAAM_CONFERENCE_HYBRID_MODEL ? NCAAM_CONFERENCE_HYBRID_FROM : NCAAM_REVERSED_TOTAL_FROM,gradingStatus:"ungraded",captured:newRows.length,waitingForBaseline,waitingForFreshMarket,errors,spreadDiagnostics };
}
