import { advancePrimary, primaryCutoverSql, primaryDataset } from "./ncaamPrimaryStore";
import type { ConferenceEvidence } from "./ncaamConferenceHybrid";
import { gradeWindow, hybridGradeCard,  PUBLIC_GRADE_POLICY, type HybridGradeCard, type PublishedHybridGrade } from "./ncaamPublicGrades";
import { ncaamDivisionOneSchedule } from "./ncaamDivisionOne";
import { NCAAM_TRACKING_FORECAST_TAB, type NcaamTrackingActivation } from "./ncaamMarketTrackingPolicy";
import { readTursoDatasetByDateKeys, runTursoAtomicSql, runTursoSql, type TursoRow } from "./tursoStore";

const dataset = "ncaam_public_flip_grades_v2";
const q = (v: string) => "'" + v.replaceAll("'","''") + "'";
const dbClock = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
type Forecast = Record<string, any>;

// A production collector owns activation. Read-only pages and previews cannot enroll earlier games.
export async function flipActivation(): Promise<string | undefined> {
  const [rows] = await runTursoSql([`SELECT imported_at FROM dataset_rows WHERE sport='NCAAM'
    AND dataset='${dataset}' AND market='Activation' AND row_index=0`]);
  return rows.length === 1 ? rows[0].imported_at : undefined;
}

// The first statement can only seal an already committed final. The second
// needs that exact seal AND a fresh scheduled-game validation during the window.
export function gradeInsert(full: HybridGradeCard, stage: "Sealed" | "Published", totalsOnly = false) {
  const card = totalsOnly ? {...full, markets:full.markets.filter(m=>m.market==="Total")} : full;
  if (!card.markets.length) throw Error("Empty grade card");
  const key = q(`${card.date}|ncaam|${card.gameId}`), date = q(card.date), id = q(card.recordId);
  const {decision,deadline} = gradeWindow(card.tipoff), iso = (n: number) => q(new Date(n).toISOString());
  const rows = `sport='NCAAM' AND dataset='${dataset}'`;
  const event = `${rows} AND date_key=${date} AND game_key=${key}`;
  const payload = q(JSON.stringify(card));
  // Cutover can occur between seal and publication. Only accept the exact
  // original bytes or the same card with the spread removed.
  const seal = card.markets.length === full.markets.length
    ? `payload_json=${payload}` : `payload_json IN (${payload},${q(JSON.stringify(full))})`;
  const active = `EXISTS (SELECT 1 FROM dataset_rows WHERE sport='NCAAM' AND dataset='schedule'
    AND date_key=${date} AND game_key=${key} AND json_extract(payload_json,'$.Status')='STATUS_SCHEDULED'
    AND json_extract(payload_json,'$.Completed')='FALSE' AND COALESCE(json_extract(payload_json,'$."Fixture Revision"'),'')='' AND julianday(json_extract(payload_json,'$."Game Time"'))=julianday(${q(card.tipoff)})
    AND json_extract(payload_json,'$."Away Team ID"')=${q(card.awayId)} AND json_extract(payload_json,'$."Home Team ID"')=${q(card.homeId)})`;
  const evidence = stage === "Sealed"
    ? `EXISTS (SELECT 1 FROM dataset_rows WHERE sport='NCAAM' AND dataset='${NCAAM_TRACKING_FORECAST_TAB}' AND date_key=${date} AND game_key=${key} AND selection=${id} AND snapshot_time=${q(card.lockedAt)})`
    : `EXISTS (SELECT 1 FROM dataset_rows WHERE ${event} AND market='Sealed' AND selection=${id} AND ${seal}
      AND imported_at BETWEEN ${q(card.lockedAt)} AND ${dbClock})`;
  const allowed = card.markets.some(m=>m.market==="Spread")
    ? `COALESCE(${primaryCutoverSql}>${dbClock},1)
      AND NOT EXISTS (SELECT 1 FROM dataset_rows WHERE sport='NCAAM' AND dataset='${primaryDataset}' AND date_key=${date} AND game_key=${key} AND market='Enrolled')`
    : "1";
  const start = stage === "Sealed" ? q(card.lockedAt) : iso(decision);
  return `INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)
    SELECT 'NCAAM','${dataset}',(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE ${rows}),${date},${key},${q(card.away+" @ "+card.home)},${q(stage)},${id},'',${payload},'',${dbClock},${dbClock}
    WHERE ${allowed} AND ${dbClock} BETWEEN ${start} AND ${iso(deadline)} AND EXISTS (SELECT 1 FROM dataset_rows WHERE ${rows} AND market='Activation' AND row_index=0 AND imported_at<=${q(card.lockedAt)}) AND ${active} AND ${evidence}
    AND NOT EXISTS (SELECT 1 FROM dataset_rows WHERE ${event} AND market=${q(stage)})`;
}

export async function advancePublicGrades(date: string, schedule: TursoRow[], forecasts: Forecast[], bases: Map<string, Forecast>,
  activation: NcaamTrackingActivation, evidence = new Map<string,ConferenceEvidence|undefined>(),
  errors: {gameId:string;reason:string}[] = []) {
  const now = Date.now();
  const games = ncaamDivisionOneSchedule(schedule);
  let primary: Awaited<ReturnType<typeof advancePrimary>> | undefined;
  try {
    primary = await advancePrimary(date,games,forecasts,bases,activation,evidence,now);
    errors.push(...primary.errors);
  } catch (error) {
    // An uncertain assignment must not silently reinstate legacy spreads.
    errors.push({gameId:"primary",reason:error instanceof Error ? error.message : String(error)});
  }
  let effectiveAt = await flipActivation();
  if (!effectiveAt) {
    await runTursoAtomicSql([`INSERT OR IGNORE INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)
      VALUES('NCAAM','${dataset}',0,'','','','Activation','','','{}','',${dbClock},${dbClock})`]);
    effectiveAt = await flipActivation();
    if (!effectiveAt) return;
  }
  const due = games.filter(game => {
    const w = gradeWindow(game["Game Time"]);
    return !game["Fixture Revision"] && game.Date === date && game.Status === "STATUS_SCHEDULED" && now >= w.earliestFinal && now <= w.deadline;
  });
  if (!due.length) return;
  const finals = await readTursoDatasetByDateKeys("NCAAM","public_split_snapshots",[date]);
  const statements: string[] = [];
  for (const game of due) {
    const gid = game["Game ID"], matches = forecasts.filter(f => f.gameId === gid && f.market_tracking?.final_pregame);
    if (matches.length !== 1 || due.filter(g => g["Game ID"] === gid).length !== 1) continue;
    const f = matches[0];
    const full = hybridGradeCard(game,f,bases.get(f.market_tracking.baseline_forecast_record_id),finals.filter(r => r["Game ID"] === gid),activation,now,effectiveAt);
    if (!full) continue;
    const retired = !primary || primary.cutover !== undefined || primary.owned.has(game["Game Key"]);
    if (!retired || full.markets.some(m=>m.market==="Total"))
      statements.push(gradeInsert(full,"Sealed",retired),gradeInsert(full,"Published",retired));
  }
  if (statements.length) await runTursoAtomicSql(statements);
}

// Even a late v2 receipt from an overlapping old worker cannot surface as
// a new spread. Published history before the marker remains unchanged.
function visibleCard(row: TursoRow): HybridGradeCard {
  const card: HybridGradeCard = JSON.parse(row.payload_json);
  if (row.cutover && row.imported_at >= row.cutover)
    card.markets = card.markets.filter(m=>m.market==="Total");
  return card;
}

export async function readPublicHybridGrades(date: string, games: TursoRow[]): Promise<PublishedHybridGrade[]> {
  const [rows] = await runTursoSql([`SELECT payload_json, imported_at, ${primaryCutoverSql} AS cutover FROM dataset_rows WHERE sport='NCAAM' AND dataset='${dataset}'
    AND date_key=${q(date)} AND market='Published' ORDER BY snapshot_time,game_key`]);
  return rows.flatMap(row => {
    const card = visibleCard(row), stamp = Date.parse(row.imported_at), w = gradeWindow(card.tipoff);
    if (card.policy !== PUBLIC_GRADE_POLICY || card.date !== date || !(stamp >= w.decision && stamp <= w.deadline && stamp <= Date.now())
      || !games.some(g => g["Game ID"] === card.gameId && Date.parse(g["Game Time"]) === Date.parse(card.tipoff) && g["Away Team ID"] === card.awayId
        && g["Home Team ID"] === card.homeId && g["Away Team"] === card.away && g["Home Team"] === card.home)) return [];
    return card.markets.length ? [{...card,publishedAt:row.imported_at}] : [];
  });
}

/** Read only published v2 receipts; a missing or conflicting final stays pending. */
export async function readFlipRecords(through:string) {
  const [rows] = await runTursoSql([`SELECT p.payload_json, p.imported_at, s.payload_json AS schedule, ${primaryCutoverSql} AS cutover
    FROM dataset_rows p LEFT JOIN dataset_rows s ON s.sport=p.sport AND s.dataset='schedule'
      AND s.date_key=p.date_key AND s.game_key=p.game_key
    WHERE p.sport='NCAAM' AND p.dataset='${dataset}' AND p.market='Published' AND p.date_key<=${q(through)}
    ORDER BY p.date_key,p.game_key`]);
  const byGame = new Map<string,{card:HybridGradeCard; schedules:TursoRow[]}>();
  for (const row of rows) {
    const card = visibleCard(row);
    const w = gradeWindow(card.tipoff), stamp = Date.parse(row.imported_at);
    if (card.policy !== PUBLIC_GRADE_POLICY || !(stamp >= w.decision && stamp <= w.deadline && stamp <= Date.now())) continue;
    const key = card.date+"|"+card.gameId;
    const group = byGame.get(key) ?? {card,schedules:[]};
    if (row.schedule) group.schedules.push(JSON.parse(row.schedule));
    byGame.set(key,group);
  }
  return [...byGame.values()].flatMap(({card,schedules}) => {
    const g = schedules.length === 1 ? schedules[0] : undefined;
    const scores = [g?.["Away Score"],g?.["Home Score"]];
    const final = g && g.Source === "ESPN NCAAM schedule; ScoresAndOdds market lines" && g.Completed === "TRUE" && g.Status === "STATUS_FINAL"
      && g.Date === card.date && g["Game ID"] === card.gameId && g["Home Team ID"] === card.homeId && g["Away Team ID"] === card.awayId
      && g["Home Team"] === card.home && g["Away Team"] === card.away && Date.parse(g["Game Time"]) === Date.parse(card.tipoff)
      && Date.parse(g["Result Updated"]) > Date.parse(card.tipoff) && Date.parse(g["Result Updated"]) <= Date.now()
      && scores.every(v => /^\d+$/.test(String(v))) && Number(scores[0]) !== Number(scores[1]);
    return card.markets.map(m => {
      const margin = Number(scores[1])-Number(scores[0]);
      const net = m.market === "Spread" ? (m.edge>0 ? margin : -margin)+m.line : (Number(scores[0])+Number(scores[1])-m.line)*Math.sign(m.edge);
      return {date:card.date,market:m.market,grade:m.grade,result:!final ? "Pending" : net>0 ? "W" : net<0 ? "L" : "P"};
    });
  });
}
