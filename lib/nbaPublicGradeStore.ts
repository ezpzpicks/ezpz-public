import { nbaDate } from "./nbaMarketCore";
import { nbaGradeCard, nbaGradeIdentity, nbaGradeWindow, NBA_PUBLIC_GRADE_DATASET as dataset, NBA_PUBLIC_GRADE_POLICY as policy,
  type NbaGradeCard, type NbaGradeEvidence, type PublishedNbaGrade } from "./nbaPublicGrades";
import { readMarketProjectionBundle } from "./marketProjectionStore";
import { MARKET_PROJECTION_UPDATES } from "./marketProjectionPolicy";
import { readTursoDatasetByDateKeys, runTursoSql, runTursoAtomicSql, type TursoRow } from "./tursoStore";
const q = (v: string) => "'"+v.replaceAll("'","''")+"'";
const dbClock = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const rows = `sport='NBA' AND dataset='${dataset}'`;
const activationWhere = `${rows} AND date_key='policy' AND market='Activation' AND selection='${policy}'`;
const insert = (date: string,key: string,game: string,stage: string,id: string,payload: string,condition: string) =>
  `INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)
   SELECT 'NBA','${dataset}',(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE ${rows}),${q(date)},${q(key)},${q(game)},${q(stage)},${q(id)},'',${q(payload)},'',${dbClock},${dbClock} WHERE ${condition}`;
export async function readNbaPublicGradeActivation() {
  const [saved] = await runTursoSql([`SELECT imported_at FROM dataset_rows WHERE ${activationWhere}`]);
  return saved.length === 1 ? saved[0].imported_at : null;
}
/** Actual DB clock establishes a prospective cohort only after verified production rollout is enabled. */
export async function activateNbaPublicGrades() {
  if (process.env.VERCEL_ENV !== "production" || process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED !== "1") return null;
  await runTursoAtomicSql([insert("policy",policy,"","Activation",policy,JSON.stringify({policy}),`NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${activationWhere})`)]);
  return readNbaPublicGradeActivation();
}
export function nbaGradeInsert(card: NbaGradeCard, stage: "Sealed" | "Published", evidence?: NbaGradeEvidence) {
  const key = `${card.date}|nba|${card.gameId}`, event = `${rows} AND date_key=${q(card.date)} AND game_key=${q(key)}`;
  const w = nbaGradeWindow(card.tipoff), iso = (n: number) => q(new Date(n).toISOString());
  const active = `EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NBA' AND dataset='schedule' AND date_key=${q(card.date)} AND game_key=${q(key)}
    AND json_extract(payload_json,'$.Status')='STATUS_SCHEDULED' AND json_extract(payload_json,'$.Completed')='FALSE'
    AND julianday(json_extract(payload_json,'$."Game Time"'))=julianday(${q(card.tipoff)})
    AND json_extract(payload_json,'$."Away Team ID"')=${q(card.awayId)} AND json_extract(payload_json,'$."Home Team ID"')=${q(card.homeId)}
    AND json_extract(payload_json,'$."Away Team"')=${q(card.away)} AND json_extract(payload_json,'$."Home Team"')=${q(card.home)})`;
  const cohort = `EXISTS(SELECT 1 FROM dataset_rows WHERE ${activationWhere} AND imported_at=${q(card.activatedAt)}) AND ${dbClock}>=${q(card.activatedAt)}`;
  const payload = JSON.stringify(card);
  let proof: string;
  if (stage === "Sealed") {
    if (!evidence) throw new Error("NBA seal requires exact saved evidence");
    proof = `EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NBA' AND dataset='${MARKET_PROJECTION_UPDATES}' AND date_key=${q(card.date)}
      AND selection=${q(card.recordId)} AND json_extract(payload_json,'$."Details JSON"')=${q(JSON.stringify(evidence.forecast))})
      AND EXISTS(SELECT 1 FROM nba_research_predictions WHERE record_id=${q(card.baselineId)} AND payload_json=${q(evidence.nativeJson)})`;
  } else {
    proof = `EXISTS(SELECT 1 FROM dataset_rows WHERE ${event} AND market='Sealed' AND selection=${q(card.recordId)}
      AND json_extract(payload_json,'$.card')=${q(payload)} AND imported_at>=${q(card.activatedAt)} AND imported_at<=${iso(w.decision)})`;
  }
  return insert(card.date,key,`${card.away} @ ${card.home}`,stage,card.recordId,stage === "Sealed" ? JSON.stringify({card,evidence}) : payload,
    `${dbClock} BETWEEN ${iso(stage === "Sealed" ? w.seal : w.decision)} AND ${iso(stage === "Sealed" ? w.decision : w.deadline)}
     AND ${cohort} AND ${active} AND ${proof} AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${event} AND market=${q(stage)})`);
}
/** Existing NBA collector only; public reads never activate, capture, or publish. */
export async function advanceNbaPublicGrades(date: string, schedule: TursoRow[]) {
  const activatedAt = await activateNbaPublicGrades();
  if (!activatedAt) return {enabled:false,sealed:0,published:0};
  const now = Date.now(), due = schedule.filter(g => {
    const w = nbaGradeWindow(g["Game Time"]);
    return g.Date === date && g.Status === "STATUS_SCHEDULED" && g.Completed === "FALSE" && now >= w.seal && now <= w.deadline;
  });
  if (!due.length) return {enabled:true,sealed:0,published:0};
  const [seals] = await runTursoSql([`SELECT payload_json,imported_at FROM dataset_rows WHERE ${rows} AND date_key=${q(date)} AND market='Sealed'`]);
  const bundle = await readMarketProjectionBundle("NBA",[date],now), statements: string[] = [];
  const splits = await readTursoDatasetByDateKeys("NBA","weekly_market_trends",[date]);
  let sealed=0,published=0;
  for (const game of due) {
    if (due.filter(g => g["Game ID"] === game["Game ID"]).length !== 1) continue;
    const w = nbaGradeWindow(game["Game Time"]);
    if (now >= w.decision) {
      const matches = seals.filter(r => JSON.parse(r.payload_json).card.gameId === game["Game ID"]);
      if (matches.length !== 1) continue;
      const {card,evidence} = JSON.parse(matches[0].payload_json), sealClock=Date.parse(matches[0].imported_at);
      if (card.activatedAt !== activatedAt || !nbaGradeIdentity(game,card)) continue;
      const checked = nbaGradeCard(game,evidence,activatedAt,sealClock);
      if (!checked || JSON.stringify(checked) !== JSON.stringify(card)) continue;
      statements.push(nbaGradeInsert(card,"Published")); published++;
    } else {
      const matches = bundle.forecasts.filter(f => f.gameId === game["Game ID"]);
      if (matches.length !== 1 || !bundle.activation) continue;
      const f = matches[0];
      const [native] = await runTursoSql([`SELECT payload_json FROM nba_research_predictions WHERE record_id=${q(f.market_tracking.baseline_forecast_record_id)} LIMIT 2`]);
      if (native.length !== 1) continue;
      const evidence = {forecast:f,native:JSON.parse(native[0].payload_json),nativeJson:native[0].payload_json,quartet:splits.filter(r => r["Game ID"] === f.gameId),trackingActivation:bundle.activation};
      const card = nbaGradeCard(game,evidence,activatedAt,now);
      if (card) { statements.push(nbaGradeInsert(card,"Sealed",evidence)); sealed++; }
    }
  }
  if (statements.length) await runTursoAtomicSql(statements);
  return {enabled:true,sealed,published}; // attempts; DB clock remains authoritative
}
export async function readPublicNbaGrades(date: string, games: TursoRow[]): Promise<PublishedNbaGrade[]> {
  const activatedAt = await readNbaPublicGradeActivation();
  if (!activatedAt || date < nbaDate(Date.parse(activatedAt))) return [];
  const [saved] = await runTursoSql([`SELECT p.payload_json,p.imported_at,s.payload_json AS seal,s.imported_at AS sealed_at FROM dataset_rows p
    JOIN dataset_rows s ON s.sport=p.sport AND s.dataset=p.dataset AND s.date_key=p.date_key AND s.game_key=p.game_key AND s.market='Sealed'
    WHERE p.sport='NBA' AND p.dataset='${dataset}' AND p.date_key=${q(date)} AND p.market='Published' ORDER BY p.snapshot_time,p.game_key`]);
  return saved.flatMap(row => {
    try {
      const card:NbaGradeCard=JSON.parse(row.payload_json), seal=JSON.parse(row.seal), w=nbaGradeWindow(card.tipoff), stamp=Date.parse(row.imported_at);
      if (card.policy !== policy || card.activatedAt !== activatedAt || card.date !== date || JSON.stringify(seal.card) !== JSON.stringify(card)
        || !(stamp >= w.decision && stamp <= w.deadline && stamp >= Date.parse(activatedAt) && stamp <= Date.now())) return [];
      const matches=games.filter(g=>nbaGradeIdentity(g,card));
      if (matches.length !== 1 || /POSTPON|CANCEL/.test(matches[0].Status || "")) return [];
      // Validate immutable proof at its own clock. Current scores/status never influence its side or grade.
      const checked=nbaGradeCard({...matches[0],Status:"STATUS_SCHEDULED",Completed:"FALSE"},seal.evidence,activatedAt,Date.parse(row.sealed_at));
      if (!checked || JSON.stringify(checked)!==JSON.stringify(card)) return [];
      return [{...card,publishedAt:row.imported_at}];
    } catch { return []; }
  });
}
