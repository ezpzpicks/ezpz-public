import { runTursoSql, runTursoAtomicSql } from "./tursoStore";
import { projectionDigest, readMarketProjectionActivation, verifiedMarketProjections } from "./marketProjectionStore";
import { MARKET_PROJECTION_UPDATES } from "./marketProjectionPolicy";
import { projectionTrackingInputs, projectionFingerprint } from "./marketProjectionTracking";
import { nflTrendTeamKey as team } from "./nflTrendIdentity";
import { nflKickoffIso } from "./footballWeeklyMarket";
import { loadFootballWeekSchedule } from "./footballScheduleSource";
import { etDate, gradePacket, gradeWindow, isPregame, NFL_GRADE_FROM, NFL_GRADE_POLICY, type EvidenceRow, type NflGradePacket } from "./nflPublicGrades";

const dataset="nfl_public_full_game_grades_v1";
const q=(s:string)=>"'"+s.replaceAll("'","''")+"'";
const dbClock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const iso=(n:number)=>new Date(n).toISOString();
type Raw = {row_index:string;payload_json:string;dataset:string;game_key:string;row:EvidenceRow};
type Envelope={card:NflGradePacket; proof:string; sourceRows:{dataset:string;index:string;digest:string}[]};
const enabled=()=>process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED!=="1";
const productionWriter=()=>enabled() && process.env.VERCEL_ENV==="production";
const activationWhere=`sport='NFL' AND dataset=${q(dataset)} AND date_key='policy' AND market='Activation' AND selection=${q(NFL_GRADE_POLICY)}`;
export async function readNflGradeActivation() {
  const [rows]=await runTursoSql([`SELECT imported_at FROM dataset_rows WHERE ${activationWhere}`]);
  return rows.length===1 ? rows[0].imported_at : null;
}
async function activate() {
  await runTursoAtomicSql([`INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)
    SELECT 'NFL',${q(dataset)},(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE sport='NFL' AND dataset=${q(dataset)}),'policy','policy','','Activation',${q(NFL_GRADE_POLICY)},'','{}','',${dbClock},${dbClock}
    WHERE ${dbClock}>=${q(NFL_GRADE_FROM)} AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${activationWhere})`]);
}
const key=(c:NflGradePacket)=>c.date+"|NFL|"+c.gameId;
async function queryRows(date:string,nativeId:string,forecastKey:string) {
  const [rows]=await runTursoSql([`SELECT dataset,row_index,payload_json,game_key FROM dataset_rows WHERE sport='NFL' AND date_key=${q(date)} AND
    ((dataset='daily_slate' AND game_key=${q(nativeId)}) OR (dataset='${MARKET_PROJECTION_UPDATES}' AND row_index=(
    SELECT row_index FROM dataset_rows WHERE sport='NFL' AND dataset='${MARKET_PROJECTION_UPDATES}' AND date_key=${q(date)} AND game_key=${q(forecastKey)}
    ORDER BY CASE WHEN market='Final Forecast' THEN 0 ELSE 1 END,snapshot_time DESC,row_index DESC LIMIT 1)) OR
    (dataset='weekly_market_trends' AND market IN ('Spread','Total') AND json_extract(payload_json,'$.Source')='ScoresAndOdds')) ORDER BY dataset,row_index`]);
  return rows.map(r=>({...r,row:JSON.parse(r.payload_json)})) as Raw[];
}
function sources(rows:Raw[],a:string,h:string) {
  return rows.filter(r=>r.dataset!=="weekly_market_trends" || (team(r.row["Away Team"])===team(a) && team(r.row["Home Team"])===team(h)));
}
const refs=(rows:Raw[])=>rows.map(r=>({dataset:r.dataset,index:r.row_index,digest:projectionDigest(r.payload_json)}));

/** Recheck the exact current source rows and uniqueness in the INSERT itself. */
export function gradeInsert(e:Envelope,rows:Raw[],stage:"Sealed"|"Published",schedule?:{at:string;event:EvidenceRow}) {
  const c=e.card, w=gradeWindow(c.tipoff), event=`sport='NFL' AND dataset=${q(dataset)} AND date_key=${q(c.date)} AND game_key=${q(key(c))}`;
  const data=q(JSON.stringify(e));
  const receipt=stage==="Sealed" ? data : q(JSON.stringify({...e,schedule}));
  if(stage==="Published" && (!schedule || !matchesSchedule(c,schedule.event))) throw Error("Unverified scheduled event");
  const witnesses=rows.map(r=>`EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NFL' AND dataset=${q(r.dataset)} AND row_index=${Number(r.row_index)} AND payload_json=${q(r.payload_json)})`);
  if(c.date==="2026-12-13") witnesses.push(`NOT EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NFL' AND dataset='nfl_astra_full_game_v1' AND date_key=${q(c.date)} AND game_key=${q(key(c))} AND market='Published')`);
  const forecast=rows.find(r=>r.dataset===MARKET_PROJECTION_UPDATES)!, quartet=rows.filter(r=>r.dataset==="weekly_market_trends");
  if (rows.length!==6 || !forecast || quartet.length!==4 || new Set(quartet.map(r=>r.game_key)).size!==1) throw Error("Incomplete grade witnesses");
  witnesses.push(`(SELECT count(*) FROM dataset_rows WHERE sport='NFL' AND dataset='daily_slate' AND date_key=${q(c.date)} AND game_key=${q(c.nativeId)})=1`,
    `(SELECT count(*) FROM dataset_rows WHERE sport='NFL' AND dataset='weekly_market_trends' AND date_key=${q(c.date)} AND game_key=${q(quartet[0].game_key)} AND market IN ('Spread','Total') AND json_extract(payload_json,'$.Source')='ScoresAndOdds')=4`,
    `(SELECT row_index FROM dataset_rows WHERE sport='NFL' AND dataset='${MARKET_PROJECTION_UPDATES}' AND date_key=${q(c.date)} AND game_key=${q(forecast.game_key)} ORDER BY CASE WHEN market='Final Forecast' THEN 0 ELSE 1 END,snapshot_time DESC,row_index DESC LIMIT 1)=${Number(forecast.row_index)}`);
  if(stage==="Published") witnesses.push(`EXISTS(SELECT 1 FROM dataset_rows WHERE ${event} AND market='Sealed' AND payload_json=${data} AND imported_at BETWEEN ${q(iso(w.earliest))} AND ${q(iso(w.decision))})`,
    `${q(schedule?.at||"")} BETWEEN ${q(iso(w.decision))} AND ${dbClock}`);
  const [start,end]=stage==="Sealed"?[w.earliest,w.decision]:[w.decision,w.deadline];
  return `INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)
    SELECT 'NFL',${q(dataset)},(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE sport='NFL' AND dataset=${q(dataset)}),${q(c.date)},${q(key(c))},${q(c.away+" @ "+c.home)},${q(stage)},${q(e.proof)},'',${receipt},${q(e.proof)},${dbClock},${dbClock}
    WHERE ${dbClock} BETWEEN ${q(iso(start))} AND ${q(iso(end))} AND ${dbClock}>=${q(NFL_GRADE_FROM)} AND ${q(iso(w.decision))}>=${q(NFL_GRADE_FROM)} AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${activationWhere} AND imported_at<=${q(c.forecastAt)}) AND ${witnesses.join(" AND ")}
    AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${event} AND market=${q(stage)}${stage==="Sealed"?" AND selection="+q(e.proof):""})`;
}
export function matchesAppliedNflQuote(t:EvidenceRow,raw:EvidenceRow[],n:EvidenceRow,date:string) {
  // The independently saved four sides must reproduce the applied forecast inputs.
  // A newer heartbeat may corroborate the old decision only if its material history agrees.
  const asOf=Date.parse(t.decision_as_of);
  const asApplied=raw.map(r=>{
    const saved=JSON.parse(r["Details JSON"]);
    const end=Date.parse(r["Updated At"]), history=saved.movementHistory;
    if(!Array.isArray(history) || !Number.isFinite(end) || end<asOf || saved.date!==date || team(saved.awayTeam)!==team(n["Away Team"])
      || team(saved.homeTeam)!==team(n["Home Team"]) || saved.market!==r.Market || saved.selection!==r.Selection
      || String(saved.line)!==r.Line || String(saved.odds)!==r.Odds || saved.updatedAt!==r["Updated At"] || saved.snapshotStatus!==r["Snapshot Status"]
      || String(saved.betsPct)!==r["Current Bets %"] || String(saved.moneyPct)!==r["Current Handle %"]) return null;
    const material=(v:EvidenceRow)=>JSON.stringify([v.line,v.odds,v.betsPct,v.moneyPct]);
    const span=history.filter((v:EvidenceRow)=>Date.parse(v.snapshotTime)>=asOf && Date.parse(v.snapshotTime)<=end);
    if(history.some((v:EvidenceRow)=>!Number.isFinite(Date.parse(v.snapshotTime)) || Date.parse(v.snapshotTime)>end)
      || span.some((v:EvidenceRow)=>material(v)!==material(saved))
      || (end>asOf && ![asOf,end].every(ms=>span.some((v:EvidenceRow)=>Date.parse(v.snapshotTime)===ms)))) return null;
    return {...r,"Game Time":nflKickoffIso(date,r["Game Time"]),"Updated At":t.decision_as_of,"Details JSON":JSON.stringify({...saved,movementHistory:history.filter((v:EvidenceRow)=>Date.parse(v.snapshotTime)<=asOf)})};
  });
  if(asApplied.some(r=>r===null)) return false;
  const independent=projectionTrackingInputs(t.baseline,asApplied.filter(r=>r!==null),asOf);
  return projectionDigest(projectionFingerprint(t.baseline,independent,t.adjustment_cap_policy))===t.input_digest;
}
export async function sealNflGrades(payload:EvidenceRow,weekly:EvidenceRow) {
  if (!productionWriter() || !payload.ok || payload.stale || payload.draftKings?.displayMode!=="LIVE" || payload.draftKings?.stale || !weekly.ok || weekly.sport!=="NFL") return;
  const now=Date.now(), date=etDate(now);
  const slate:EvidenceRow[]=payload.slateToday||[];
  for(const b of slate) {
    const tip=nflKickoffIso(date,b["Game Time"]), w=gradeWindow(tip);
    if (b.Date!==date || !(now>=w.earliest && now<=w.decision) || slate.filter(r=>r["Game ID"]===b["Game ID"]).length!==1) continue;
    const tracking=JSON.parse(b["Market Tracking JSON"]||"null"); if(!tracking) continue;
    const forecastKey=[date,"NFL",team(b["Away Team"]),team(b["Home Team"]),Date.parse(tip)].join("|");
    // Native season/week abbreviations are authoritative. Resolve them from the independent daily slate.
    const [nativeRows]=await runTursoSql([`SELECT payload_json FROM dataset_rows WHERE sport='NFL' AND dataset='daily_slate' AND date_key=${q(date)}`]);
    const native=nativeRows.map(r=>JSON.parse(r.payload_json)).filter(r=>team(r["Away Team"])===team(b["Away Team"]) && team(r["Home Team"])===team(b["Home Team"]) && Date.parse(r["Game Time"])===Date.parse(tip));
    if(native.length!==1) continue;
    const n=native[0], rows=sources(await queryRows(date,n["Game ID"],forecastKey),n["Away Team"],n["Home Team"]);
    if(rows.length!==6 || rows.filter(r=>r.dataset==="daily_slate").length!==1 || rows.filter(r=>r.dataset===MARKET_PROJECTION_UPDATES).length!==1) continue;
    const f=JSON.parse(rows.find(r=>r.dataset===MARKET_PROJECTION_UPDATES)!.row["Details JSON"]);
    if(verifiedMarketProjections([f],await readMarketProjectionActivation("NFL"),now).length!==1) continue;
    const same=(r:EvidenceRow)=>r.date===date && team(r.awayTeam)===team(n["Away Team"]) && team(r.homeTeam)===team(n["Home Team"]) && ["Spread","Total"].includes(r.market);
    const raw=rows.filter(r=>r.dataset==="weekly_market_trends").map(r=>r.row);
    const publicSides=(payload.trendPlays||[]).filter(same), weeklySides=(weekly.trendPlays||[]).filter(same);
    if(!raw.every(r=>weeklySides.some((x:EvidenceRow)=>x.market===r.Market && x.selection===r.Selection && String(x.line)===r.Line && String(x.odds)===r.Odds
      && x.updatedAt===r["Updated At"] && x.snapshotStatus===r["Snapshot Status"] && String(x.moneyPct)===r["Current Handle %"] && String(x.betsPct)===r["Current Bets %"]))) continue;
    if(!matchesAppliedNflQuote(f.market_tracking,raw,n,date)) continue;
    const card=gradePacket(rows.find(r=>r.dataset==="daily_slate")!.row,b,f,publicSides,weeklySides,now);
    if(!card) continue;
    const sourceRows=refs(rows), envelope={card,sourceRows,proof:projectionDigest({card,sourceRows})};
    await runTursoAtomicSql([gradeInsert(envelope,rows,"Sealed")]);
  }
}
const where=(date:string,stage:string)=>`sport='NFL' AND dataset=${q(dataset)} AND date_key=${q(date)} AND market=${q(stage)}`;
export function matchesSchedule(c:NflGradePacket,g:EvidenceRow) {
  return g["Game ID"]===c.gameId && g.Date===c.date && Date.parse(g["Source Game Time"])===Date.parse(c.tipoff) && g["Time Valid"]==="TRUE"
    && team(g["Away Team"])===team(c.away) && team(g["Home Team"])===team(c.home) && g.Status==="STATUS_SCHEDULED" && g.Completed==="FALSE" && isPregame(g);
}
export async function publishDueNflGrades() {
  if(!productionWriter()) return;
  if(!await readNflGradeActivation()) await activate();
  const now=Date.now(),date=etDate(now);
  const [sealed]=await runTursoSql([`SELECT payload_json,imported_at FROM dataset_rows WHERE ${where(date,"Sealed")} AND imported_at BETWEEN ${q(iso(now-9*60000))} AND ${q(iso(now))} ORDER BY imported_at DESC,row_index DESC`]);
  const due=sealed.map(r=>JSON.parse(r.payload_json) as Envelope).filter(e=>{const w=gradeWindow(e.card.tipoff);return now>=w.decision && now<=w.deadline});
  if(!due.length) return;
  const schedule=await loadFootballWeekSchedule("NFL",date,date,true), scheduleAt=iso(Date.now());
  for(const e of due){
    const c=e.card, games=schedule.filter(g=>g["Game ID"]===c.gameId);
    if(games.length!==1 || !matchesSchedule(c,games[0]) || projectionDigest({card:c,sourceRows:e.sourceRows})!==e.proof) continue;
    const fkey=[date,"NFL",team(c.away),team(c.home),Date.parse(c.tipoff)].join("|");
    const rows=sources(await queryRows(date,c.nativeId,fkey),c.away,c.home);
    if(JSON.stringify(refs(rows))!==JSON.stringify(e.sourceRows)) continue;
    await runTursoAtomicSql([gradeInsert(e,rows,"Published",{at:scheduleAt,event:games[0]})]);
  }
}
export async function readNflGrades(date:string) {
  if(!enabled() || date<NFL_GRADE_FROM.slice(0,10)) return [];
  const [rows]=await runTursoSql([`SELECT d.payload_json,d.source_hash,d.imported_at,s.imported_at AS sealed_at FROM dataset_rows d JOIN dataset_rows s
    ON s.sport=d.sport AND s.dataset=d.dataset AND s.date_key=d.date_key AND s.game_key=d.game_key AND s.market='Sealed' AND s.source_hash=d.source_hash
    WHERE d.sport='NFL' AND d.dataset=${q(dataset)} AND d.date_key=${q(date)} AND d.market='Published' ORDER BY d.snapshot_time,d.game_key`]);
  return rows.flatMap(r=>{
    const e=JSON.parse(r.payload_json) as Envelope & {schedule:{at:string;event:EvidenceRow}},c=e.card,w=gradeWindow(c.tipoff),ms=Date.parse(r.imported_at);
    if(!e.schedule || !matchesSchedule(c,e.schedule.event) || !(Date.parse(e.schedule.at)>=w.decision && Date.parse(e.schedule.at)<=ms)
      || !(Date.parse(r.sealed_at)>=w.earliest && Date.parse(r.sealed_at)<=w.decision) || c.policy!==NFL_GRADE_POLICY || c.date!==date || !(ms>=w.decision && ms<=w.deadline && ms<=Date.now() && w.decision>=Date.parse(NFL_GRADE_FROM))
      || r.source_hash!==projectionDigest({card:c,sourceRows:e.sourceRows})) return [];
    return [{gameId:c.gameId,nativeId:c.nativeId,date,tipoff:c.tipoff,away:c.away,home:c.home,source:c.kind,publishedAt:r.imported_at,confirmedAt:c.confirmedAt,markets:c.markets}];
  });
}
