import { ncaamRecoveryDue, ncaamRecoveryStatus, recoveryGame, recoveryForecasts, validNcaamRecovery, recoveryReceipt, type NcaamRecovery } from "./ncaamPregameRecovery";
import type { ConfidenceRank } from "./confidenceTiers";
import { ncaamConfidenceRank } from "./ncaamConfidenceTiers";
import { finalCaptureInWindow } from "./pregameFinalWindow";
import { validNcaamEnrollment, ncaamLockVisible } from "./ncaamGradeWindow";
import { runTursoAtomicSql, runTursoSql, type TursoRow as Row } from "./tursoStore";
import { gradeWindow, primaryGradeWindow, type PublishedHybridGrade } from "./ncaamPublicGrades";
import { NCAAM_TRACKING_FORECAST_TAB, type NcaamTrackingActivation } from "./ncaamMarketTrackingPolicy";
import type { ConferenceEvidence } from "./ncaamConferenceHybrid";
import {
  evaluatePrimary,
  lastSavedPrimaryPreview,
  identity,
  matches,
  scheduleSource,
  type Evaluation,
  type Forecast,
  type Identity,
} from "./ncaamPrimaryEvidence";
import { classification, PRIMARY_POLICY } from "./ncaamPrimarySpread";

import { NCAAM_PROGRESSIVE, progressiveNcaamGrade, type VenueFinal } from "./ncaamProgressive";
import { readNcaamVenueHistory } from "./ncaamVenueHistory";

export const primaryDataset = "ncaam_primary_spreads_v1";
const q = (s: string) => "'" + s.replaceAll("'", "''") + "'";
const iso = (t: number) => new Date(t).toISOString();
const clock = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const scope = "sport='NCAAM' AND dataset='" + primaryDataset + "'";
// A single insert-only marker shares the production collector's database clock.
// Preview requests and data replays cannot move the cutover or backdate it.
const firstSlate = "2026-12-13";
const earliestCutover = firstSlate + "T05:00:00.000Z"; // midnight ET
export const primaryCutoverSql = `(SELECT snapshot_time FROM dataset_rows WHERE ${scope} AND row_index=0 AND market='Activation')`;
const policyForNewEnrollment = (date: string, now: number) => {
  const from = process.env.NCAAM_PROGRESSIVE_FROM_ET;
  // Immutable enrollments prevent any replacement of games already assigned a model.
  return from && /^20\d{2}-\d{2}-\d{2}$/.test(from) && date >= from &&
    new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(now)>=from
    ? NCAAM_PROGRESSIVE : PRIMARY_POLICY;
};
async function venueFor(date:string, games:Row[], now:number, needed:boolean):Promise<VenueFinal[] | undefined> {
  if (!needed) return undefined;
  try { return await readNcaamVenueHistory(date,games,now); }
  catch (e) { console.error("[ncaam-progressive] Venue history unavailable",e instanceof Error ? e.message : String(e)); return undefined; }
}
const enabled = () => process.env.VERCEL_ENV === "production" && process.env.NCAAM_PRIMARY_SPREAD_ENABLED === "1";

function cutoverTime(rows: Row[]) {
  const marker = rows.find((r) => r.market === "Activation");
  if (!marker) return undefined;
  const stamp = Date.parse(marker.snapshot_time);
  if (!(stamp >= Date.parse(earliestCutover)) || iso(stamp) !== marker.snapshot_time)
    throw Error("Invalid Primary activation");
  return stamp;
}

type Enrollment = Identity & { evidence?: ConferenceEvidence };
export type SpreadView = Identity & {
  state: "Preview" | "Locked" | "Market only" | "Unavailable";
  evaluation?: Evaluation & {recovery?:NcaamRecovery};
  grade: "Primary" | null;
  reason: string;
  expiresAt?: number;
  sealedAt?: string;
  confidenceTier?: ConfidenceRank;
  pendingConfidenceTier?: ConfidenceRank;
  lastSavedPreview?: boolean;
};

async function readDay(date: string, gameKeys?: string[]) {
  const [rows] = await runTursoSql([
    `SELECT market,game_key,imported_at,payload_json,snapshot_time FROM dataset_rows
    WHERE ${scope} AND ${gameKeys ? `(row_index=0 OR (date_key=${q(date)} AND game_key IN (${gameKeys.map(q).join(",")})))` : `(date_key=${q(date)} OR row_index=0)`} ORDER BY row_index`,
  ], gameKeys ? AbortSignal.timeout(10_000) : undefined);
  return rows;
}

// Pin ownership before the first possible freeze. Turning off enrollment only
// affects unassigned games. All writes recheck identity and time under the DB lock.
function insert(g: Row, value: Enrollment | (Evaluation & {recovery?:NcaamRecovery}), guard: string) {
  const stage = "score" in value ? "Locked" : "Enrolled";
  const key = q(g["Game Key"]),
    date = q(g.Date);
  const schedule = `sport='NCAAM' AND dataset='schedule' AND date_key=${date} AND game_key=${key}`;
  const exact = [
    "Game ID",
    "Away Team",
    "Home Team",
    "Away Team ID",
    "Home Team ID",
    "Source",
    "Date",
    "Game Key",
    "Neutral Site",
  ]
    .map((k) => `json_extract(payload_json,'$."${k}"')=${q(g[k])}`)
    .join(" AND ");
  return `INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)
    SELECT 'NCAAM','${primaryDataset}',(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE ${scope}),
    ${date},${key},${q(value.away + " @ " + value.home)},'${stage}',${q("score" in value ? value.recordId! : value.policy)},'',
    ${q(JSON.stringify(value))},'',${clock},${clock}
    WHERE (${guard}) AND NOT EXISTS (SELECT 1 FROM dataset_rows WHERE ${scope} AND date_key=${date} AND game_key=${key} AND market='${stage}')
    AND (SELECT COUNT(*) FROM dataset_rows WHERE ${schedule})=1
    AND EXISTS (SELECT 1 FROM dataset_rows WHERE ${schedule} AND ${exact}
      AND ${'recovery' in value && value.recovery ? "json_extract(payload_json,'$.Status') IN ('STATUS_SCHEDULED','STATUS_IN_PROGRESS','STATUS_HALFTIME','STATUS_END_PERIOD','STATUS_FINAL')" : "json_extract(payload_json,'$.Completed')='FALSE' AND json_extract(payload_json,'$.Status')='STATUS_SCHEDULED'"}
      AND COALESCE(json_extract(payload_json,'$."Fixture Revision"'),'')=${q(g["Fixture Revision"]||"")}
      AND julianday(json_extract(payload_json,'$."Game Time"'))=julianday(${q(value.tipoff)}))`;
}
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function advancePrimary(
  date: string,
  games: Row[],
  forecasts: Forecast[],
  bases: Map<string, Forecast>,
  activation: NcaamTrackingActivation,
  evidence: Map<string, ConferenceEvidence | undefined>,
  now: number,
) {
  if (process.env.VERCEL_ENV !== "production") throw Error("Production collector required");
  let rows = await readDay(date);
  if (enabled() && date >= firstSlate && now >= Date.parse(earliestCutover) && cutoverTime(rows) === undefined) {
    await runTursoAtomicSql([
      `INSERT OR IGNORE INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)
      SELECT 'NCAAM','${primaryDataset}',0,'','','','Activation','','','{}','',${clock},${clock}
      WHERE ${clock}>=${q(earliestCutover)}`,
    ]);
    rows = await readDay(date);
    if (cutoverTime(rows) === undefined) throw Error("Primary activation not confirmed");
  }
  const cutover = cutoverTime(rows);
  const owned = new Set(rows.filter((r) => r.market === "Enrolled").map((r) => r.game_key));
  const errors: { gameId: string; reason: string }[] = [];
  const enroll = enabled() && cutover !== undefined && date >= firstSlate;
  const statements: string[] = [];
  const due = games.filter(
    (g) =>
      ((g.Status === "STATUS_SCHEDULED" && g.Completed === "FALSE") || (ncaamRecoveryDue(date,g["Game Time"],now) && ncaamRecoveryStatus(g))) &&
      g.Date === date &&
      g.Source === scheduleSource &&
      games.filter((v) => v["Game ID"] === g["Game ID"]).length === 1,
  );
  const ready = due.filter(
    (g) =>
      owned.has(g["Game Key"]) &&
      !rows.some((r) => r.game_key === g["Game Key"] && r.market === "Locked") &&
      now >= gradeWindow(g["Game Time"]).earliestFinal &&
      (now <= primaryGradeWindow(date,g["Game Time"]).sealBy || ncaamRecoveryDue(date,g["Game Time"],now)),
  );
  const [archive] = ready.length
    ? await runTursoSql([
        `SELECT game_key,market,selection,payload_json,dataset,imported_at FROM dataset_rows
    WHERE sport='NCAAM' AND dataset IN ('public_split_snapshots','weekly_market_trends') AND date_key=${q(date)}
    AND game_key IN (${ready.map((g) => q(g["Game Key"])).join(",")}) AND (dataset='public_split_snapshots' OR game_key IN (${ready.filter(g=>ncaamRecoveryDue(date,g["Game Time"],now)).map(g=>q(g["Game Key"])).join(",")||"''"}))`,
      ])
    : [[]];
  const progressiveGames = ready.filter(g => rows.some(r => r.game_key===g["Game Key"] &&
    r.market==="Enrolled" && JSON.parse(r.payload_json).policy===NCAAM_PROGRESSIVE));
  const venueFinals = await venueFor(date,progressiveGames,now,progressiveGames.length>0);
  const attempts = new Map<string, string>();
  for (const g of due) {
    const key = g["Game Key"],
      id = identity(g,policyForNewEnrollment(date,now)),
      w = primaryGradeWindow(id.date,id.tipoff),
      ev = evidence.get(id.gameId);
    try {
      const enrollmentBy = Date.parse(id.tipoff)-20*60_000;
      if (enroll && g.Status==="STATUS_SCHEDULED" && g.Completed==="FALSE" && cutover < enrollmentBy && !owned.has(key) && now < enrollmentBy && matches(g, id)) {
        statements.push(
          insert(
            g,
            { ...id, evidence: ev },
            `${clock}>=${primaryCutoverSql} AND ${clock}<${q(iso(enrollmentBy))}
          AND NOT EXISTS (SELECT 1 FROM dataset_rows WHERE sport='NCAAM' AND date_key=${q(date)} AND game_key=${q(key)}
            AND dataset IN ('ncaam_public_flip_grades_v2','public_split_snapshots'))`,
          ),
        );
      }
      if (!ready.includes(g)) continue;
      const binding = rows.find((r) => r.game_key === key && r.market === "Enrolled")!;
      const entry: Enrollment = JSON.parse(binding.payload_json);
      if (!matches(g, entry) || !validNcaamEnrollment(Date.parse(binding.imported_at),id.tipoff))
        throw Error("Enrollment conflict");
      const recovering=ncaamRecoveryDue(date,id.tipoff,now);
      if(recovering && entry.policy!==NCAAM_PROGRESSIVE) continue;
      const frozenSource=archive.filter(r=>r.game_key===key&&r.dataset==="public_split_snapshots");
      const liveSource=archive.filter(r=>r.game_key===key&&r.dataset==="weekly_market_trends");
      // Existing fixtures in normal non-recovery calls may not expose dataset metadata.
      let source=frozenSource.length?frozenSource:archive.filter(r=>r.game_key===key&&!r.dataset);
      let sourceName:"public_split_snapshots"|"weekly_market_trends"="public_split_snapshots";
      if(recovering&&!recoveryForecasts(g,forecasts,source.map(r=>JSON.parse(r.payload_json)),sourceName).length){
        source=liveSource;sourceName="weekly_market_trends";
      }
      const quotes = source.map((r) => {
        const side = JSON.parse(r.payload_json);
        if (side.Market !== r.market || side.Selection !== r.selection) throw Error("Archive identity conflict");
        return side;
      });
      const exact = recovering ? recoveryForecasts(g,forecasts,quotes,sourceName) : forecasts;
      const calcAt = recovering && exact.length===1 ? Date.parse(exact[0].lockedAt) : now;
      if(recovering && (exact.length!==1 || !source.every(r=>Date.parse(r.imported_at)<Date.parse(id.tipoff) && Date.parse(r.imported_at)>=Date.parse(quotes[0]["Updated At"])))) throw Error("No exact pregame archive and matching forecast");
      const v = evaluatePrimary(recovering?recoveryGame(g):g, quotes, recovering?entry.evidence:ev, exact, bases, activation, calcAt, sourceName==="public_split_snapshots",true,entry.policy,venueFinals,undefined,recovering);
      const restored = recovering ? {...v,recovery:recoveryReceipt(sourceName,v)} : v;
      if (!v.recordId || !v.lockedAt || !validNcaamEnrollment(Date.parse(binding.imported_at),id.tipoff,Date.parse(v.quoteAt))) throw Error(v.reason || "Missing paired spread forecast");
      const event = `sport='NCAAM' AND date_key=${q(date)} AND game_key=${q(key)}`;
      const frozen = `${event} AND dataset='${sourceName}'`;
      const stored = `${event} AND dataset='${NCAAM_TRACKING_FORECAST_TAB}' AND selection=${q(v.recordId)} AND snapshot_time=${q(v.lockedAt)}`;
      attempts.set(key, id.gameId);
      statements.push(
        insert(
          g,
          restored,
          `${recovering ? `${clock}>${q(iso(w.sealBy))} AND ${clock}>=${q(iso(Date.parse("2026-12-31T19:08:29Z")))} AND ${clock}>=${q(v.lockedAt)}` : `${clock} BETWEEN ${q(v.lockedAt)} AND ${q(iso(w.sealBy))}`}
        AND EXISTS (SELECT 1 FROM dataset_rows WHERE ${event} AND dataset='${primaryDataset}' AND market='Enrolled' AND payload_json=${q(binding.payload_json)})
        AND (SELECT COUNT(*) FROM dataset_rows WHERE ${stored} ${recovering ? `AND julianday(imported_at)<julianday(${q(id.tipoff)})` : ""})=1
        AND EXISTS (SELECT 1 FROM dataset_rows WHERE ${stored} AND json_extract(payload_json,'$."Details JSON"')=${q(JSON.stringify(forecasts.find((f) => f.recordId === v.recordId)))})
        AND ${recovering ? `EXISTS(SELECT 1 FROM dataset_rows WHERE ${event} AND dataset='ncaam_model_forecasts' AND json_extract(json_extract(payload_json,'$."Details JSON"'),'$.recordId')=${q(v.baselineId!)} AND julianday(imported_at)<julianday(${q(id.tipoff)}))` : "1"}
        AND (SELECT COUNT(*) FROM dataset_rows WHERE ${frozen})=4
        AND (SELECT COUNT(DISTINCT payload_json) FROM dataset_rows WHERE ${frozen}
          ${recovering ? `AND julianday(imported_at)<julianday(${q(id.tipoff)}) AND julianday(imported_at)>=julianday(${q(v.quoteAt)})` : ""}
          AND payload_json IN (${source.map((r) => q(r.payload_json)).join(",")}))=4`,
        ),
      );
    } catch (e) {
      errors.push({ gameId: id.gameId, reason: errorMessage(e) });
    }
  }
  for (let i = 0; i < statements.length; i += 8) await runTursoAtomicSql(statements.slice(i, i + 8));
  if (attempts.size) {
    const saved = await readDay(date);
    const timing: { gameId:string; quoteAt:string; forecastAt:string; sealedAt:string }[] = [];
    for (const [key, gameId] of attempts) {
      const row = saved.find((r) => r.game_key === key && r.market === "Locked");
      if (!row) errors.push({ gameId, reason: "Spread lock rejected by database clock or evidence guard" });
      else {
        const v: Evaluation = JSON.parse(row.payload_json);
        if (v.lockedAt && Date.parse(row.imported_at) > gradeWindow(v.tipoff).decision)
          timing.push({ gameId, quoteAt:v.quoteAt, forecastAt:v.lockedAt, sealedAt:row.imported_at });
      }
    }
    if (timing.length) console.info("[ncaam-primary-save-grace]", JSON.stringify({date,games:timing}));
  }
  return { owned, errors, cutover };
}

function validLock(v: Evaluation & {recovery?:NcaamRecovery}, sealed: string, now: number) {
  const { decision, sealBy } = primaryGradeWindow(v.date,v.tipoff),
    at = Date.parse(v.quoteAt),
    lock = Date.parse(v.lockedAt || "");
  const s = v.score,
    stamp = Date.parse(sealed);
  return (
    (v.policy === PRIMARY_POLICY || v.policy === NCAAM_PROGRESSIVE) &&
    v.recordId &&
    v.baselineId &&
    v.historyDigest &&
    (validNcaamRecovery(v.recovery,v.date,v.tipoff,v.quoteAt,v.lockedAt||"",stamp,now) ||
      (finalCaptureInWindow(Date.parse(v.tipoff),at,15*60_000) && at<=decision && at<=lock && lock<=stamp && stamp<=sealBy)) &&
    stamp <= now &&
    Date.parse(v.baselineAt || "") <= at &&
    Date.parse(v.ratingsAt || "") <= at &&
    s.combinedHome !== null &&
    [s.marketHome, s.combinedHome, s.homeCover].every((p) => p > 0 && p < 1) &&
    (v.policy === PRIMARY_POLICY
      ? s.homeCover === (s.marketHome + s.combinedHome) / 2 &&
        s.side === (s.homeCover > .5 ? "Home" : s.homeCover < .5 ? "Away" : "Even")
      : s.side === (s.marketHome > .5 ? "Home" : s.marketHome < .5 ? "Away" : "Even") &&
        typeof s.money==="number" && typeof s.tickets==="number" && s.letter===progressiveNcaamGrade(
          Math.max(s.marketHome,1-s.marketHome),s.money,s.tickets) &&
        s.classification === (s.letter ? "Primary" : "Below threshold") &&
        typeof s.totalLine==="number" && s.totalLine>0 &&
        [s.venueSpread,s.venueTotal,s.projectedHomeEdge,s.edge].every(Number.isFinite)
    ) &&
    Number.isFinite(s.homeLine) &&
    s.homeLine !== 0 &&
    s.line === (s.side === "Home" ? s.homeLine : -s.homeLine) &&
    (v.policy !== PRIMARY_POLICY || s.classification === classification(s.marketHome, s.combinedHome, s.homeMoney, s.awayMoney))
  );
}

// Reads never enroll a game, recreate a missed decision, or promote a live preview.
export async function primaryBoard(
  date: string,
  games: Row[],
  splits: Row[],
  forecasts: Forecast[],
  bases: Forecast[],
  activation: NcaamTrackingActivation | null,
  now: number,
  publications: Promise<PublishedHybridGrade[]> = Promise.resolve([]),
  locksOnly = false,
): Promise<SpreadView[]> {
  if (locksOnly && !games.length) return [];
  const [rows, published] = await Promise.all([readDay(date, locksOnly ? games.map(g => g["Game Key"]) : undefined), publications]);
  if (locksOnly) now = Math.max(now,Date.now());
  // While waiting for the first collector tick, suppress provisional flip
  // badges only for upcoming decisions. A read can never activate a policy.
  const cutover = cutoverTime(rows) ?? (enabled() ? Math.max(now, Date.parse(earliestCutover)) : Infinity);
  const byId = new Map(bases.map((f) => [f.recordId, f]));
  const progressivePreviews = locksOnly ? [] : games.filter(g=>g.Status==="STATUS_SCHEDULED" && rows.some(r=>
    r.game_key===g["Game Key"] && r.market==="Enrolled" && JSON.parse(r.payload_json).policy===NCAAM_PROGRESSIVE) &&
    !rows.some(r=>r.game_key===g["Game Key"] && r.market==="Locked") && now < Date.parse(g["Game Time"]));
  const venueFinals = await venueFor(date,progressivePreviews,now,progressivePreviews.length>0);
  const out: SpreadView[] = [];
  for (const game of games) {
    const event = rows.filter((r) => r.game_key === game["Game Key"]);
    const id = identity(game),
      { decision, deadline } = gradeWindow(id.tipoff);
    if (!event.length) {
      // The old provisional display runs through T−7. Cover the entire
      // remaining window except for an already published, exact game.
      const historical = published.some(
        (card) =>
          card.date === id.date &&
          card.gameId === id.gameId &&
          card.away === id.away &&
          card.home === id.home &&
          card.awayId === id.awayId &&
          card.homeId === id.homeId &&
          Date.parse(card.tipoff) === Date.parse(id.tipoff) &&
          Date.parse(card.publishedAt) < cutover,
      );
      if (date >= firstSlate && deadline >= cutover && !historical)
        out.push({ ...id, state: "Unavailable", grade: null, reason: "No pregame enrollment · Ungraded" });
      continue;
    }
    try {
      const entries = event.filter((r) => r.market === "Enrolled"),
        locks = event.filter((r) => r.market === "Locked");
      if (entries.length !== 1 || locks.length > 1 || games.filter((g) => g["Game ID"] === id.gameId).length !== 1)
        throw Error("Ambiguous enrollment");
      const entry: Enrollment = JSON.parse(entries[0].payload_json);
      if (!matches(game, entry) || !validNcaamEnrollment(Date.parse(entries[0].imported_at),id.tipoff))
        throw Error("Enrollment mismatch");
      if (locks.length) {
        const r = locks[0],
          v: Evaluation = JSON.parse(r.payload_json);
        if (v.policy!==entry.policy || !matches(game, v) || !validLock(v, r.imported_at, now) || !validNcaamEnrollment(Date.parse(entries[0].imported_at),id.tipoff,Date.parse(v.quoteAt))) throw Error("Invalid saved spread");
        out.push({
          ...identity(game,v.policy),
          evaluation: v,
          state: ncaamLockVisible(id.tipoff,Date.parse(v.quoteAt),now) ? "Locked" : "Preview",
          sealedAt: r.imported_at,
          expiresAt: ncaamLockVisible(id.tipoff,Date.parse(v.quoteAt),now) ? undefined : decision,
          grade: ncaamLockVisible(id.tipoff,Date.parse(v.quoteAt),now) && v.score.classification === "Primary" ? "Primary" : null,
          reason: "",
        });
        continue;
      }
      const quotes = splits.filter((r) => r["Game ID"] === id.gameId);
      const retained = (): SpreadView | undefined => {
        if (locksOnly || entry.policy !== NCAAM_PROGRESSIVE) return;
        const v = lastSavedPrimaryPreview(game,quotes,entry.evidence,forecasts,byId,activation,now,venueFinals);
        if (!v || !validNcaamEnrollment(Date.parse(entries[0].imported_at),id.tipoff,Date.parse(v.quoteAt))) return;
        return {...identity(game,entry.policy),evaluation:v,state:"Preview",grade:null,
          lastSavedPreview:true,expiresAt:Date.parse(id.tipoff),reason:"Last saved model calculation"};
      };
      if (now >= decision) {
        const saved = retained();
        if (saved) { out.push(saved); continue; }
        const { sealBy } = primaryGradeWindow(id.date,id.tipoff);
        const minutes = (Date.parse(id.tipoff)-sealBy)/60_000;
        throw Error(sealBy > decision && now <= sealBy ? "Awaiting final pregame lock"
          : `No paired decision saved by T−${minutes}`);
      }
      if (locksOnly) throw Error("Awaiting final pregame lock");
      const frozen = quotes.some((r) => r["Snapshot Status"] === "FINAL_PREGAME");
      let evaluation: Evaluation;
      try { evaluation = evaluatePrimary(
        game,
        quotes,
        entry.evidence,
        forecasts,
        byId,
        activation,
        now,
        frozen,
        false,
        entry.policy,
        venueFinals,
      ); } catch (e) {
        const saved = retained();
        if (saved) { out.push(saved); continue; }
        throw e;
      }
      if (!evaluation.recordId) {
        const saved = retained();
        if (saved) { out.push(saved); continue; }
      }
      out.push({
        ...identity(game,entry.policy),
        evaluation: entry.policy===NCAAM_PROGRESSIVE && !evaluation.recordId ? undefined : evaluation,
        state: evaluation.recordId ? "Preview" : "Market only",
        grade: null,
        expiresAt: decision,
        reason: evaluation.reason,
      });
    } catch (e) {
      out.push({ ...id, state: "Unavailable", grade: null, reason: errorMessage(e) });
    }
  }
  return out;
}

export async function primaryRecords(date: string) {
  const now = Date.now();
  const [rows] = await runTursoSql([
    `SELECT p.payload_json,p.imported_at,s.payload_json AS schedule,
      e.payload_json AS enrollment,e.imported_at AS enrolled FROM dataset_rows p
    JOIN dataset_rows e ON e.sport=p.sport AND e.dataset=p.dataset AND e.date_key=p.date_key AND e.game_key=p.game_key AND e.market='Enrolled'
    LEFT JOIN dataset_rows s ON s.sport=p.sport AND s.dataset='schedule' AND s.game_key=p.game_key AND s.date_key=p.date_key
    WHERE p.sport='NCAAM' AND p.dataset='${primaryDataset}' AND p.market='Locked' AND p.date_key<=${q(date)}
      AND json_extract(p.payload_json,'$.score.classification')='Primary' ORDER BY p.date_key,p.game_key`,
  ]);
  type RecordRow = Pick<
    Evaluation,
    "date" | "gameId" | "policy" | "recordId" | "quoteAt" | "odds" | "oddsBasis"
  > & { grade: string; selection: string; line: number; result: string; confidenceTier?: ConfidenceRank };
  const results = new Map<string, RecordRow>();
  const receiptCounts=new Map<string,number>();
  for(const r of rows) {
    const v:Evaluation=JSON.parse(r.payload_json);
    const key=v.date+"|"+v.gameId;
    receiptCounts.set(key,(receiptCounts.get(key)||0)+1);
  }
  for (const r of rows) {
    const v: Evaluation = JSON.parse(r.payload_json);
    const enrollment: Enrollment = JSON.parse(r.enrollment);
    if (
      enrollment.policy !== v.policy ||
      (enrollment.fixtureRevision||"")!==(v.fixtureRevision||"") ||
      enrollment.gameId !== v.gameId ||
      enrollment.date !== v.date ||
      enrollment.homeId !== v.homeId ||
      enrollment.awayId !== v.awayId ||
      enrollment.away !== v.away ||
      enrollment.home !== v.home ||
      Date.parse(enrollment.tipoff) !== Date.parse(v.tipoff) ||
      !validNcaamEnrollment(Date.parse(r.enrolled),v.tipoff,Date.parse(v.quoteAt))
    )
      continue;
    if (
      !validLock(v, r.imported_at, now) ||
      !ncaamLockVisible(v.tipoff,Date.parse(v.quoteAt),now) ||
      v.score.classification !== "Primary"
    )
      continue;
    const g: Row = r.schedule && JSON.parse(r.schedule),
      key = v.date + "|" + v.gameId;
    const final =
      !results.has(key) &&
      g &&
      matches(g, v) &&
      g.Status === "STATUS_FINAL" &&
      g.Completed === "TRUE" &&
      Date.parse(g["Result Updated"]) > Date.parse(v.tipoff) &&
      Date.parse(g["Result Updated"]) <= now &&
      [g["Home Score"], g["Away Score"]].every((x) => /^\d+$/.test(x)) &&
      +g["Home Score"] !== +g["Away Score"];
    const net = final
      ? (+g["Home Score"] - +g["Away Score"]) * (v.score.side === "Home" ? 1 : -1) + v.score.line
      : 0;
    const confidenceTier=receiptCounts.get(key)===1 && g && matches(g,v)
      ? ncaamConfidenceRank({...v,state:"Locked",grade:"Primary",sealedAt:r.imported_at,evaluation:v},g) : undefined;
    results.set(key, {
      date: v.date,
      gameId: v.gameId,
      policy: v.policy,
      grade: v.score.letter ?? "Primary",
      recordId: v.recordId,
      quoteAt: v.quoteAt,
      line: v.score.line,
      selection: v.score.side === "Home" ? v.home : v.away,
      odds: v.odds,
      oddsBasis: v.oddsBasis,
      result: !final ? "Pending" : net > 0 ? "W" : net < 0 ? "L" : "P",
      ...(confidenceTier ? {confidenceTier} : {}),
    });
  }
  return [...results.values()];
}
