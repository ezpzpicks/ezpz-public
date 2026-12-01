import { gradeWindow, hybridGradeCard, PUBLIC_GRADE_FROM, PUBLIC_GRADE_POLICY, type HybridGradeCard, type PublishedHybridGrade } from "./ncaamPublicGrades";
import { ncaamDivisionOneSchedule } from "./ncaamDivisionOne";
import { NCAAM_TRACKING_FORECAST_TAB, type NcaamTrackingActivation } from "./ncaamMarketTrackingPolicy";
import { readTursoDatasetByDateKeys, runTursoAtomicSql, runTursoSql, type TursoRow } from "./tursoStore";

const dataset = "ncaam_public_hybrid_grades_v1";
const q = (v: string) => "'" + v.replaceAll("'","''") + "'";
const dbClock = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
type Forecast = Record<string, any>;

// The first statement can only seal an already committed final. The second
// needs that exact seal AND a fresh scheduled-game validation during the window.
export function gradeInsert(card: HybridGradeCard, stage: "Sealed" | "Published") {
  const key = q(`${card.date}|ncaam|${card.gameId}`), date = q(card.date), id = q(card.recordId);
  const {decision,deadline} = gradeWindow(card.tipoff), iso = (n: number) => q(new Date(n).toISOString());
  const rows = `sport='NCAAM' AND dataset='${dataset}'`;
  const event = `${rows} AND date_key=${date} AND game_key=${key}`;
  const payload = q(JSON.stringify(card));
  const active = `EXISTS (SELECT 1 FROM dataset_rows WHERE sport='NCAAM' AND dataset='schedule'
    AND date_key=${date} AND game_key=${key} AND json_extract(payload_json,'$.Status')='STATUS_SCHEDULED'
    AND json_extract(payload_json,'$.Completed')='FALSE' AND julianday(json_extract(payload_json,'$."Game Time"'))=julianday(${q(card.tipoff)})
    AND json_extract(payload_json,'$."Away Team ID"')=${q(card.awayId)} AND json_extract(payload_json,'$."Home Team ID"')=${q(card.homeId)})`;
  const evidence = stage === "Sealed"
    ? `EXISTS (SELECT 1 FROM dataset_rows WHERE sport='NCAAM' AND dataset='${NCAAM_TRACKING_FORECAST_TAB}' AND date_key=${date} AND game_key=${key} AND selection=${id} AND snapshot_time=${q(card.lockedAt)})`
    : `EXISTS (SELECT 1 FROM dataset_rows WHERE ${event} AND market='Sealed' AND selection=${id} AND payload_json=${payload} AND imported_at<=${iso(decision)})`;
  const start = stage === "Sealed" ? q(card.lockedAt) : iso(decision);
  const end = stage === "Sealed" ? iso(decision) : iso(deadline);
  return `INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)
    SELECT 'NCAAM','${dataset}',(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE ${rows}),${date},${key},${q(card.away+" @ "+card.home)},${q(stage)},${id},'',${payload},'',${dbClock},${dbClock}
    WHERE ${dbClock} BETWEEN ${start} AND ${end} AND ${dbClock}>=${q(PUBLIC_GRADE_FROM)} AND ${active} AND ${evidence}
    AND NOT EXISTS (SELECT 1 FROM dataset_rows WHERE ${event} AND market=${q(stage)})`;
}

export async function advancePublicGrades(date: string, schedule: TursoRow[], forecasts: Forecast[], bases: Map<string, Forecast>,
  activation: NcaamTrackingActivation) {
  const now = Date.now();
  const due = ncaamDivisionOneSchedule(schedule).filter(game => {
    const w = gradeWindow(game["Game Time"]);
    return game.Date === date && game.Status === "STATUS_SCHEDULED" && now >= w.earliestFinal && now <= w.deadline;
  });
  if (!due.length) return;
  const finals = await readTursoDatasetByDateKeys("NCAAM","public_split_snapshots",[date]);
  const statements: string[] = [];
  for (const game of due) {
    const gid = game["Game ID"], matches = forecasts.filter(f => f.gameId === gid && f.market_tracking?.final_pregame);
    if (matches.length !== 1 || due.filter(g => g["Game ID"] === gid).length !== 1) continue;
    const f = matches[0], cutoff = gradeWindow(game["Game Time"]).decision;
    const card = hybridGradeCard(game,f,bases.get(f.market_tracking.baseline_forecast_record_id),finals.filter(r => r["Game ID"] === gid),activation,now);
    if (card) statements.push(gradeInsert(card,now < cutoff ? "Sealed" : "Published"));
  }
  if (statements.length) await runTursoAtomicSql(statements);
}

export async function readPublicHybridGrades(date: string, games: TursoRow[]): Promise<PublishedHybridGrade[]> {
  if (date < PUBLIC_GRADE_FROM.slice(0,10)) return [];
  const [rows] = await runTursoSql([`SELECT payload_json, imported_at FROM dataset_rows WHERE sport='NCAAM' AND dataset='${dataset}'
    AND date_key=${q(date)} AND market='Published' ORDER BY snapshot_time,game_key`]);
  return rows.flatMap(row => {
    const card: HybridGradeCard = JSON.parse(row.payload_json), stamp = Date.parse(row.imported_at), w = gradeWindow(card.tipoff);
    if (card.policy !== PUBLIC_GRADE_POLICY || card.date !== date || !(stamp >= w.decision && stamp <= w.deadline && stamp <= Date.now())
      || !games.some(g => g["Game ID"] === card.gameId && Date.parse(g["Game Time"]) === Date.parse(card.tipoff) && g["Away Team ID"] === card.awayId
        && g["Home Team ID"] === card.homeId && g["Away Team"] === card.away && g["Home Team"] === card.home)) return [];
    return [{...card,publishedAt:row.imported_at}];
  });
}
