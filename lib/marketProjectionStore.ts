import { NCAAF_RECOVERY_FROM, recoverNcaafInputs, selectNcaafRecoveryCandidate } from "./ncaafPregameRecovery";
import { footballTeamKey } from "./footballTeamTrends";
import { workloadStillCurrent } from "./nbaConditionalWorkload";
import { createHash } from "node:crypto";
import { readTursoDatasetByDateKeys, runTursoSql, runTursoAtomicSql, invalidateTursoDatasetReadCache, type TursoRow } from "./tursoStore";
import { MARKET_PROJECTION_POLICY as POLICY, MARKET_PROJECTION_PARAMETERS as P, MARKET_PROJECTION_ACTIVATION as ACTIVATION,
  MARKET_PROJECTION_UPDATES as UPDATES, trackingModelVersion, reversedMarketForCapture, REVERSED_MARKET_FROM, type TrackingSport, type MarketProjectionActivation } from "./marketProjectionPolicy";
import { buildMarketTrackedProjection, validMarketTrackedProjection, projectionTrackingInputs, projectionFingerprint,
  isStandaloneNcaafBaseline, ProjectionDataPending, projectionTime, projectionGameKey, type ProjectionBaseline } from "./marketProjectionTracking";
import { NCAAF_STANDALONE_EFFECTIVE_AT, NCAAF_STANDALONE_TRACKING_MODEL } from "./ncaafStandalone";

import { marketCapPolicyForNewCapture } from "./ncaamMarketFlow";

import { NCAAF_PROGRESSIVE, eligibleDay } from "./ncaafProgressive";

import { NCAAF_COMBINED_CUTOVER, NCAAF_COMBINED_HASH, NCAAF_COMBINED_TOTAL_HASH, NCAAF_DUAL_TOTAL_CUTOVER, NCAAF_DUAL_TOTAL_HASH, parseCombinedModel } from "./ncaafCombined";

function combinedParameters(includeTotalMatchup = false) {
  const raw=process.env.EZPZ_NCAAF_COMBINED_V1, total=process.env.EZPZ_NCAAF_COMBINED_TOTAL_V1;
  if (!raw && !total) return undefined;
  const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
  if (!raw || !total || digest(raw)!==NCAAF_COMBINED_HASH || digest(total)!==NCAAF_COMBINED_TOTAL_HASH)
    throw Error("NCAAF line-model parameters do not match the fixed replay.");
  const matchup=includeTotalMatchup ? process.env.EZPZ_NCAAF_TOTAL_MATCHUP_V1 : undefined;
  if (matchup && digest(matchup)!==NCAAF_DUAL_TOTAL_HASH)
    throw Error("NCAAF totals matchup parameters do not match the fixed replay.");
  return {spread:parseCombinedModel(raw),total:parseCombinedModel(total),...(matchup ? {totalMatchup:parseCombinedModel(matchup,true)} : {})};
}

type Row = Record<string, any>;
const q = (value: unknown) => `'${String(value ?? "").replaceAll("'", "''")}'`;
const decode = (rows: TursoRow[]) => rows.map(r => JSON.parse(r["Details JSON"]));
const canonical = (v: any): string => Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : v && typeof v === "object"
  ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}` : JSON.stringify(v);
export const projectionDigest = (v: unknown) => createHash("sha256").update(canonical(v)).digest("hex");
export async function readMarketProjectionActivation(sport: TrackingSport): Promise<MarketProjectionActivation | null> {
  const rows = decode(await readTursoDatasetByDateKeys(sport, ACTIVATION, ["policy"]));
  if (!rows.length) return null;
  const a = rows[0];
  if (rows.length !== 1 || a.sport !== sport || a.policy !== POLICY || a.modelVersion !== trackingModelVersion(sport)
    || !Number.isFinite(projectionTime(a.activatedAt)) || a.gradingStatus !== "ungraded") throw new Error("Invalid market tracking activation.");
  return a;
}
export async function readMarketProjectionUpdates(sport: TrackingSport, dates: string[]): Promise<Row[]> {
  if (!dates.length) return [];
  if (dates.length > 10 || dates.some(d => !/^\d{4}-\d{2}-\d{2}$/.test(d))) throw new Error("Choose bounded tracking slate dates.");
  const where = `sport=${q(sport)} AND dataset=${q(UPDATES)} AND date_key IN (${dates.map(q).join(",")})`;
  const result = await runTursoSql([`WITH ranked AS (SELECT row_index,ROW_NUMBER() OVER (PARTITION BY game_key ORDER BY CASE WHEN market='Final Forecast' THEN 0 ELSE 1 END,snapshot_time DESC,row_index DESC) AS rank FROM dataset_rows WHERE ${where}) SELECT d.payload_json FROM ranked r JOIN dataset_rows d ON d.sport=${q(sport)} AND d.dataset=${q(UPDATES)} AND d.row_index=r.row_index WHERE r.rank=1`]);
  return decode(result[0].map(r => JSON.parse(r.payload_json)));
}
/** Immutable, idempotent snapshots. No existing forecast, quote or grade is updated. */
export async function appendMarketProjectionRows(sport: TrackingSport, dataset: string, rows: TursoRow[]) {
  if (![ACTIVATION, UPDATES].includes(dataset)) throw new Error("Unsupported tracking dataset.");
  for (let start = 0; start < rows.length; start += 10) {
    const batch = rows.slice(start, start + 10), statements: string[] = [];
    for (const row of batch) {
      const ncaafFinal = sport === "NCAAF" && dataset === UPDATES && row.Market === "Final Forecast";
      const finalInfo = ncaafFinal ? JSON.parse(row["Details JSON"]).market_tracking : null;
      if (ncaafFinal) {
        const base = finalInfo?.baseline;
        if (base?.sourceDataset !== "daily_slate" || base?.original?.["Build Phase"] === "preview")
          throw new Error("NCAAF final locks require an authoritative daily_slate baseline.");
      }
      const authorityGate = ncaafFinal
        ? ` AND EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NCAAF' AND dataset='daily_slate' AND date_key=${q(row.Date)} AND game_key=${q(row["Game ID"])}
          AND COALESCE(json_extract(payload_json,'$."Build Phase"'),'')<>'preview'
          AND json_extract(payload_json,'$."Model Version"')=${q(finalInfo.baseline.modelVersion)}
          AND CAST(json_extract(payload_json,'$."Projected Home"') AS REAL)=${Number(finalInfo.baseline.original["Projected Home"])}
          AND CAST(json_extract(payload_json,'$."Projected Away"') AS REAL)=${Number(finalInfo.baseline.original["Projected Away"])}
          AND datetime(COALESCE(NULLIF(json_extract(payload_json,'$."Build At"'),''),json_extract(payload_json,'$."Build Captured At"')))<=datetime(${q(finalInfo.decision_as_of)}))` : "";
      const where = `sport=${q(sport)} AND dataset=${q(dataset)} AND date_key=${q(row.Date)} AND game_key=${q(row["Game Key"])} AND market=${q(row.Market)} AND selection=${q(row.Selection)}`;
      const recovery = finalInfo?.pregame_recovery;
      const rawGate = recovery ? recovery.rawRows.map((r:any)=>
        ` AND EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NCAAF' AND dataset='odds_snapshot' AND row_index=${Number(r.index)}
          AND date_key=${q(row.Date)} AND imported_at=${q(r.persistedAt)} AND payload_json=${q(r.payload)}
          AND julianday(imported_at)<julianday(${q(finalInfo.baseline.tipoff)}))`).join("") +
        ` AND EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NCAAF' AND dataset='daily_slate' AND date_key=${q(row.Date)} AND game_key=${q(row["Game ID"])}
          AND julianday(imported_at)<julianday(${q(finalInfo.baseline.tipoff)}))` : "";
      const dbClock = recovery ? ` AND julianday('now') >= julianday(${q(finalInfo.published_at)})${rawGate}` : finalInfo?.progressive ? ` AND julianday('now') >= julianday(${q(finalInfo.decision_as_of)})
        AND julianday('now') < julianday(${q(finalInfo.baseline.tipoff)})` : "";
      const freezeGate = dataset === UPDATES ? ` AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE sport=${q(sport)} AND dataset=${q(dataset)} AND date_key=${q(row.Date)} AND game_key=${q(row["Game Key"])} AND market='Final Forecast')` : "";
      const values = [q(sport), q(dataset), `(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE sport=${q(sport)} AND dataset=${q(dataset)})`, q(JSON.stringify(row)), "''",
        q(row.Date), q(row["Game Key"]), q(row.Game), q(row.Market), q(row.Selection), "''", q(row["Snapshot Time ET"] || row["Updated At"]), q(row["Updated At"])];
      statements.push(`INSERT INTO dataset_rows (sport,dataset,row_index,payload_json,source_hash,date_key,game_key,game,market,selection,result,snapshot_time,imported_at) SELECT ${values.join(",")} WHERE NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${where})${freezeGate}${authorityGate}${dbClock}`);
    }
    statements.push(`INSERT INTO dataset_manifest (sport,dataset,source_workbook,source_worksheet,headers_json,row_count,imported_at,source_kind) VALUES (${q(sport)},${q(dataset)},'turso-native',${q(dataset)},${q(JSON.stringify([...new Set(batch.flatMap(Object.keys))]))},(SELECT COALESCE(MAX(row_index),0) FROM dataset_rows WHERE sport=${q(sport)} AND dataset=${q(dataset)}),${q(batch[0]["Updated At"])},'turso') ON CONFLICT(sport,dataset) DO UPDATE SET headers_json=excluded.headers_json,row_count=excluded.row_count,imported_at=excluded.imported_at`);
    try { await runTursoAtomicSql(statements); } finally { invalidateTursoDatasetReadCache(sport, dataset); }
  }
}
async function activate(sport: TrackingSport, now: number) {
  const existing = await readMarketProjectionActivation(sport); if (existing) return existing;
  const a: MarketProjectionActivation = { sport, policy: POLICY, modelVersion: trackingModelVersion(sport), activatedAt: new Date(now).toISOString(), gradingStatus: "ungraded" };
  await appendMarketProjectionRows(sport, ACTIVATION, [{ Date: "policy", "Game Key": POLICY, Market: "Activation", Selection: a.modelVersion,
    "Updated At": a.activatedAt, "Details JSON": JSON.stringify(a) }]);
  const saved = await readMarketProjectionActivation(sport); if (!saved) throw new Error("Tracking activation was not saved."); return saved;
}
export function verifiedMarketProjections(rows: Row[], activation: MarketProjectionActivation | null, now: number) {
  if (!activation) return [];
  return rows.filter(f => {
    let combined;
    try { if (f.market_tracking?.progressive?.confirmation) combined=combinedParameters(f.market_tracking.progressive.totalGrade!==undefined); }
    catch { return false; }
    if (!validMarketTrackedProjection(f, activation, now, combined)) return false;
    const t = f.market_tracking;
    return t.input_digest === projectionDigest(projectionFingerprint(t.baseline, { histories: t.histories,
      observedAt: t.decision_as_of, finalPregame: t.final_pregame, source: t.source,
      ...(isStandaloneNcaafBaseline(t.baseline) ? { prices: t.paper_prices } : {}), ...(t.pregame_recovery ? {recovery:t.pregame_recovery} : {}) }, t.adjustment_cap_policy, f.modelVersion === NCAAF_PROGRESSIVE, !!t.progressive?.confirmation, t.progressive?.totalGrade!==undefined));
  });
}
export async function readMarketProjectionBundle(sport: TrackingSport, dates: string[], now = Date.now()) {
  const [activation, rows] = await Promise.all([readMarketProjectionActivation(sport), readMarketProjectionUpdates(sport, dates)]);
  return { activation, forecasts: verifiedMarketProjections(rows, activation, now) };
}
export async function refreshMarketProjections(sport: TrackingSport, baselines: ProjectionBaseline[], splits: TursoRow[], dates: string[], now: number) {
  const defaultCapPolicy = marketCapPolicyForNewCapture();
  const activation = await activate(sport, now), saved = verifiedMarketProjections(await readMarketProjectionUpdates(sport, dates), activation, now);
  const previous = new Map(saved.map(f => [projectionGameKey(sport, f.market_tracking.baseline.date, f.away_team, f.home_team, f.tipoff), f]));
  const grouped = new Map<string, ProjectionBaseline[]>();
  for (const base of baselines.filter(b => b.sport === sport && workloadStillCurrent(b,now) && (projectionTime(b.tipoff) > now || (sport === "NCAAF" && b.date >= NCAAF_RECOVERY_FROM && isStandaloneNcaafBaseline(b) && b.sourceDataset === "daily_slate")) && projectionTime(b.lockedAt) <= now)) {
    const key = projectionGameKey(sport, base.date, base.away_team, base.home_team, base.tipoff);
    grouped.set(key, [...(grouped.get(key) || []), base]);
  }
  const rows: TursoRow[] = [], errors: {game:string;reason:string}[] = [];
  let waitingForFreshMarket = 0, waitingForBaseline = 0, frozen = 0;
  for (const [key, candidates] of grouped) {
    const old = previous.get(key); if (old?.market_tracking.final_pregame) { frozen++; continue; }
    try {
      const preferStandalone = (a: ProjectionBaseline, b: ProjectionBaseline) =>
        Number(isStandaloneNcaafBaseline(b)) - Number(isStandaloneNcaafBaseline(a));
      const ordered = candidates.sort((a,b) => (sport === "NCAAF" ? Number(b.sourceDataset === "daily_slate") - Number(a.sourceDataset === "daily_slate") : 0)
        || preferStandalone(a,b) || projectionTime(b.lockedAt) - projectionTime(a.lockedAt) || b.recordId.localeCompare(a.recordId));
      let base = ordered[0];
      // Prefer an ordinary verified final. If the regular cutoff has passed
      // without one, recover from the durable original pregame archive.
      const normalInputs = projectionTime(base.tipoff)>now
        ? (()=>{try{return projectionTrackingInputs(base,splits,now)}catch(e){if(e instanceof ProjectionDataPending)return null;throw e;}})() : null;
      const delayed = sport === "NCAAF" && base.date>=NCAAF_RECOVERY_FROM && projectionTime(base.tipoff)-now<=10*60000 && !normalInputs?.finalPregame;
      if (delayed && (!isStandaloneNcaafBaseline(base) || base.sourceDataset !== "daily_slate" || process.env.EZPZ_NCAAF_PROGRESSIVE !== "1")) continue;
      const rawKey = `${base.date}|${footballTeamKey(base.away_team,"NCAAF")}|${footballTeamKey(base.home_team,"NCAAF")}`;
      const knownKeys = delayed ? [...new Set([rawKey,...splits.filter(r=>r.Date===base.date && projectionTime(r["Game Time"])===projectionTime(base.tipoff)
        && footballTeamKey(r["Away Team"],"NCAAF")===footballTeamKey(base.away_team,"NCAAF")
        && footballTeamKey(r["Home Team"],"NCAAF")===footballTeamKey(base.home_team,"NCAAF")).map(r=>r["Game Key"]).filter(Boolean)])] : [];
      const archive = delayed ? (await runTursoSql([`SELECT row_index,imported_at,payload_json FROM dataset_rows INDEXED BY idx_dataset_rows_date WHERE sport='NCAAF' AND dataset='odds_snapshot' AND date_key=${q(base.date)} AND game_key IN (${knownKeys.map(q).join(",")}) AND julianday(imported_at)<julianday(${q(base.tipoff)}) ORDER BY row_index`]))[0] : [];
      // A newer native build may postdate the last actual archived quartet.
      // Try each authoritative candidate before concluding evidence is missing.
      const recovered = delayed ? selectNcaafRecoveryCandidate(ordered.filter(isStandaloneNcaafBaseline),archive as any,now) : null;
      if(recovered) base=recovered.candidate;
      const firstInputs = delayed ? recovered?.inputs : normalInputs;
      if (!firstInputs) {waitingForFreshMarket++;continue;}
      let inputs = firstInputs;
      const cutoff = inputs.finalPregame ? projectionTime(inputs.observedAt) : now;
      const eligible = ordered.filter(b => (!(sport === "NCAAF" && inputs.finalPregame) || (b.sourceDataset === "daily_slate" && b.original["Build Phase"] !== "preview")) && projectionTime(b.lockedAt) <= cutoff && (inputs.recovery ? cutoff : now) - projectionTime(b.lockedAt) <= 30 * 3600000);
      if (!eligible.length) { waitingForBaseline++; continue; }
      if (sport === "NCAAF" && inputs.finalPregame) eligible.sort((a,b) => preferStandalone(a,b)
        || projectionTime(a.lockedAt)-projectionTime(b.lockedAt) || a.recordId.localeCompare(b.recordId));
      base = eligible[0];
      const standalone = isStandaloneNcaafBaseline(base);
      if (delayed) {
        const replay = recoverNcaafInputs(base,archive as any,now);
        if (!replay) {waitingForFreshMarket++;continue;}
        inputs = replay;
      } else if (Boolean(inputs.prices) !== standalone) inputs = projectionTrackingInputs(base, splits, now);
      const capPolicy = standalone ? "uncapped-v1" : defaultCapPolicy;
      if (projectionTime(base.tipoff) - now < 10 * 60000 && !inputs.finalPregame) continue;
      const progressive = standalone && process.env.EZPZ_NCAAF_PROGRESSIVE === "1" && eligibleDay(base.date)
        && base.sourceDataset === "daily_slate" && base.original["Build Phase"] !== "preview";
      const asOf = inputs.recovery ? projectionTime(inputs.observedAt) : now;
      const combined = progressive && asOf >= Date.parse(NCAAF_COMBINED_CUTOVER)
        ? combinedParameters(asOf >= Date.parse(NCAAF_DUAL_TOTAL_CUTOVER)) : undefined;
      const digest = projectionDigest(projectionFingerprint(base, inputs, capPolicy, progressive, !!combined, !!combined?.totalMatchup));
      if (old?.market_tracking.input_digest === digest) continue;
      const f = buildMarketTrackedProjection(base, inputs, activation, now, digest, capPolicy, reversedMarketForCapture(projectionTime(inputs.observedAt)), progressive, combined);
      rows.push({ Date: base.date, "Game Key": key, "Game ID": base.gameId, Game: `${base.away_team} @ ${base.home_team}`,
        Market: inputs.finalPregame ? "Final Forecast" : "Forecast", Selection: f.recordId, "Snapshot Time ET": f.lockedAt, "Updated At": f.lockedAt, "Details JSON": JSON.stringify(f) });
    } catch (error) {
      if (error instanceof ProjectionDataPending) waitingForFreshMarket++;
      else errors.push({game:key,reason:error instanceof Error ? error.message : String(error)});
    }
  }
  await appendMarketProjectionRows(sport, UPDATES, rows);
  const standaloneActive = sport === "NCAAF" && now >= Date.parse(NCAAF_STANDALONE_EFFECTIVE_AT);
  const result = { sport, modelVersion: standaloneActive ? NCAAF_STANDALONE_TRACKING_MODEL : trackingModelVersion(sport,reversedMarketForCapture(now)),
    adjustmentPolicyEffectiveAt: standaloneActive ? NCAAF_STANDALONE_EFFECTIVE_AT : REVERSED_MARKET_FROM,
    activatedAt: activation.activatedAt, gradingStatus: "ungraded",
    captured: rows.length, baselineGames: grouped.size, waitingForFreshMarket, waitingForBaseline, frozen, errors };
  console.info("[market-projection]", JSON.stringify(result)); return result;
}
/** Legacy grade eligibility is decided before latest-per-game selection. */
export function mergeTrackedBasketballForecasts(baselines: Row[], updates: Row[], activation: MarketProjectionActivation | null, now: number): Row[] {
  baselines = baselines.filter(f => workloadStillCurrent(f,now));
  updates = updates.filter(f => workloadStillCurrent(f,now));
  if (!activation) return baselines;
  const cutoff = projectionTime(activation.activatedAt), valid = verifiedMarketProjections(updates, activation, now);
  const games = new Set(valid.map(f => `${f.gameId}|${projectionTime(f.tipoff)}`));
  return [...baselines.filter(f => projectionTime(f.lockedAt) < cutoff || !games.has(`${f.gameId}|${projectionTime(f.tipoff)}`)).map(f => ({ ...f,
    legacy_grade_eligible: projectionTime(f.lockedAt) < cutoff,
    ...(projectionTime(f.tipoff) > cutoff ? { grading_status: "awaiting_market_tracking_grades", market_tracking_effective_at: activation.activatedAt } : {}) })), ...valid];
}
