import { withNcaamConfidenceRank } from "./ncaamConfidenceTiers";
import { earlyFinalEnabled, finalCaptureInWindow } from "./pregameFinalWindow";
import { gunzipSync } from "node:zlib";
import { createTotalsScorer, grade, venueFor, VERSION, type TotalDecision, type TotalWeights } from "./ncaamTotalsResearch.mjs";
import { evaluatePrimary, identity, matches, type Forecast } from "./ncaamPrimaryEvidence";
import { readNcaamVenueHistory } from "./ncaamVenueHistory";
import type { VenueFinal } from "./ncaamProgressive";
import type { ConferenceEvidence } from "./ncaamConferenceHybrid";
import { ncaamDate } from "./ncaamMarketCore";
import { primaryGradeWindow } from "./ncaamPublicGrades";
import { NCAAM_TRACKING_FORECAST_TAB, type NcaamTrackingActivation } from "./ncaamMarketTrackingPolicy";
import { ncaamTotalMatches, type NcaamTotalCard, type NcaamTotalGrade } from "./ncaamTotalsPublic";
import { runTursoAtomicSql, runTursoSql, type TursoRow as Row } from "./tursoStore";

const ledger = "ncaam_totals_forward_decisions";
const settlements = "ncaam_totals_forward_settlements";
const nowSql = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const q = (s: string | number) => "'" + String(s).replaceAll("'", "''") + "'";
const iso = (ms: number) => new Date(ms).toISOString();
export const totalsResearchSchema = [
  `CREATE TABLE IF NOT EXISTS ${ledger} (
    version TEXT NOT NULL, game_id TEXT NOT NULL, slate_date TEXT NOT NULL, game_key TEXT NOT NULL,
    tip TEXT NOT NULL, sealed_at TEXT NOT NULL, state TEXT NOT NULL,
    payload_json TEXT NOT NULL, PRIMARY KEY(version,game_id))`,
  `CREATE TABLE IF NOT EXISTS ${settlements} (
    version TEXT NOT NULL, game_id TEXT NOT NULL, result_at TEXT NOT NULL, settled_at TEXT NOT NULL,
    result TEXT NOT NULL, final_total INTEGER NOT NULL, scheduled_final_json TEXT NOT NULL,
    PRIMARY KEY(version,game_id,result_at))`,
];
type Pack = { version:string; weights:TotalWeights; seedThrough:string; finals:VenueFinal[] };
let fit: Pack | undefined;
function loadFit(): Pack {
  if (fit) return fit;
  const encoded = process.env.NCAAM_TOTALS_FORWARD_V1_PACK;
  if (!encoded) throw Error("Totals forward fit is missing");
  const p = JSON.parse(gunzipSync(Buffer.from(encoded,"base64"),{ maxOutputLength:600_000 }).toString("utf8")) as Pack;
  if (p.version!==VERSION || !/^2026-12-19$/.test(p.seedThrough) || !Array.isArray(p.finals) || !p.finals.length ||
      new Set(p.finals.map(x=>x.id)).size!==p.finals.length || p.finals.some(x=>!/^\d+$/.test(x.id) ||
        !/^\d+$/.test(x.homeId) || !/^\d+$/.test(x.awayId) || x.homeId===x.awayId ||
        ![x.tip,x.available,x.total].every(Number.isFinite) || x.tip>=x.available || ncaamDate(x.tip)>p.seedThrough)) throw Error("Invalid totals venue seed");
  createTotalsScorer(p.weights);
  return fit=p;
}

export const totalsResearchWindow = (tip:string, clock:number) => {
  const t=Date.parse(tip);
  return Number.isFinite(t) && t-(earlyFinalEnabled(clock)?1800_000:900_000)<=clock && clock<t;
};
const identityKeys = ["Date","Game Key","Game ID","Game Time","Away Team","Home Team","Away Team ID","Home Team ID","Neutral Site","Source","Fixture Revision"] as const;
function scheduleWhere(g:Row) {
  return `sport='NCAAM' AND dataset='schedule' AND date_key=${q(g.Date)} AND game_key=${q(g["Game Key"])}`;
}
function scheduleMatches(g:Row) {
  return identityKeys.map(k=>k==="Fixture Revision"?`COALESCE(json_extract(payload_json,'$."${k}"'),'')=${q(g[k]||"")}`:`json_extract(payload_json,'$."${k}"')=${q(g[k])}`).join(" AND ");
}
type GuardProof = { quotePayloads: string[]; forecast: Forecast; baseline: Forecast; baselineDetails: string };
export function totalsDecisionSql(g:Row,payload:Record<string,unknown>,state:string, proof?:GuardProof) {
  const date=q(g.Date), key=q(g["Game Key"]), gid=q(g["Game ID"]), tip=Date.parse(g["Game Time"]), event=scheduleWhere(g);
  if (!["pass","watch","track","unavailable"].includes(state) || (state!=="unavailable" && !proof)) throw Error("Missing totals proof");
  const guards = [`${nowSql} >= ${q(iso((proof && earlyFinalEnabled(Date.parse(proof.forecast.market_tracking?.decision_as_of || "")) ? primaryGradeWindow(g.Date,g["Game Time"]).earliestFinal : tip-(proof ? 900_000 : 300_000))))}`,`${nowSql}<${q(iso(tip))}`,
    `(SELECT COUNT(*) FROM dataset_rows WHERE ${event})=1`,
    `EXISTS(SELECT 1 FROM dataset_rows WHERE ${event} AND ${scheduleMatches(g)}
       AND json_extract(payload_json,'$.Status')='STATUS_SCHEDULED' AND json_extract(payload_json,'$.Completed')='FALSE')`];
  if (proof) {
    const { sealBy } = primaryGradeWindow(g.Date, g["Game Time"]);
    const marketScope=`sport='NCAAM' AND date_key=${date} AND game_key=${key}`;
    guards.push(`${nowSql} >= ${q(proof.forecast.lockedAt)}`, `${nowSql} <= ${q(iso(sealBy))}`);
    const frozen=`${marketScope} AND dataset='public_split_snapshots'`;
    if (proof.quotePayloads.length!==4 || new Set(proof.quotePayloads).size!==4) throw Error("Missing totals quartet");
    guards.push(`(SELECT COUNT(*) FROM dataset_rows WHERE ${frozen})=4`,
      `(SELECT COUNT(DISTINCT payload_json) FROM dataset_rows WHERE ${frozen}
        AND payload_json IN (${proof.quotePayloads.map(q).join(",")}))=4`);
    if (typeof proof.baselineDetails !== "string" ||
        JSON.stringify(JSON.parse(proof.baselineDetails)) !== JSON.stringify(proof.baseline)) throw Error("Unmatched totals baseline proof");
    for (const [dataset, value, details] of [
      [NCAAM_TRACKING_FORECAST_TAB,proof.forecast,JSON.stringify(proof.forecast)],
      ["ncaam_model_forecasts",proof.baseline,proof.baselineDetails],
    ] as const) {
      const where=`${marketScope} AND dataset=${q(dataset)}`;
      // The baseline dataset is keyed by its JSON record ID rather than Selection.
      guards.push(`(SELECT COUNT(*) FROM dataset_rows WHERE ${where}
        AND json_extract(json_extract(payload_json,'$."Details JSON"'),'$.recordId')=${q(value.recordId)})=1`,
        `EXISTS(SELECT 1 FROM dataset_rows WHERE ${where} AND json_extract(payload_json,'$."Details JSON"')=${q(details)})`);
    }
  }
  return `INSERT INTO ${ledger}(version,game_id,slate_date,game_key,tip,sealed_at,state,payload_json)
    SELECT ${q(VERSION)},${gid},${date},${key},${q(iso(tip))},${nowSql},${q(state)},${q(JSON.stringify(payload))}
    WHERE ${guards.join(" AND ")} ON CONFLICT(version,game_id) DO NOTHING`;
}

function observedPrice(row:Row|undefined) {
  const price = String(row?.Odds ?? "").trim(), basis = String(row?.["Odds Basis"] ?? "").trim();
  const number = Number(price);
  return /^[+-]?[1-9]\d{2,}$/.test(price) && Number.isSafeInteger(number) &&
    basis && !/assumed|default|unknown|unverified|unavailable|n\/a/i.test(basis)
    ? { odds:number, basis } : null;
}
function phaseOf(day:string, ev:ConferenceEvidence|undefined) {
  if (ev?.conferenceCompetition) return "Conference";
  return day.slice(5,7)==="11" ? "November nonconference" : day.slice(5,7)==="12" ? "December nonconference" : "Later nonconference/postseason";
}
export function researchResult(d: Pick<TotalDecision,"pick"|"line">, final:number) {
  if (d.pick==="Pass" || !Number.isInteger(final) || final <= 0 || !Number.isFinite(d.line)) return null;
  return final===d.line ? "P" : (final>d.line)===(d.pick==="Over") ? "W" : "L";
}
async function settleAndCount() {
  const [rows]=await runTursoSql([`SELECT r.game_id,r.payload_json,s.payload_json AS schedule
    FROM ${ledger} r JOIN dataset_rows s ON s.sport='NCAAM' AND s.dataset='schedule' AND s.date_key=r.slate_date AND s.game_key=r.game_key
    WHERE r.version=${q(VERSION)} AND r.state IN ('track','watch')
    AND json_extract(s.payload_json,'$.Status')='STATUS_FINAL' AND json_extract(s.payload_json,'$.Completed')='TRUE'
    AND (SELECT COUNT(*) FROM dataset_rows c WHERE c.sport=s.sport AND c.dataset=s.dataset AND c.date_key=s.date_key AND c.game_key=s.game_key)=1
    AND NOT EXISTS(SELECT 1 FROM ${settlements} z WHERE z.version=r.version AND z.game_id=r.game_id
      AND z.result_at>=json_extract(s.payload_json,'$."Result Updated"'))`]);
  const inserts:string[]=[];
  for (const row of rows) {
    const g:Row=JSON.parse(row.schedule), original=JSON.parse(row.payload_json);
    const scores=[g["Away Score"],g["Home Score"]];
    const resultAt=Date.parse(g["Result Updated"]), tip=Date.parse(g["Game Time"]);
    if (!identityKeys.every(k=>(g[k]||"")===(original.schedule[k]||"")) || !(tip<resultAt && resultAt<=Date.now()) ||
        scores.some(s=>!/^\d+$/.test(s) || +s<=0) || +scores[0]===+scores[1]) continue;
    const final=+scores[0]+(+scores[1]), result=researchResult(original.decision,final);
    if (!result) continue;
    const where=scheduleWhere(g);
    inserts.push(`INSERT INTO ${settlements} (version,game_id,result_at,settled_at,result,final_total,scheduled_final_json)
      SELECT ${q(VERSION)},${q(row.game_id)},${q(g["Result Updated"])},${nowSql},${q(result)},${final},${q(row.schedule)}
      WHERE ${nowSql}>=${q(iso(resultAt))} AND (SELECT COUNT(*) FROM dataset_rows WHERE ${where})=1
      AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${where} AND payload_json=${q(row.schedule)})
      ON CONFLICT(version,game_id,result_at) DO NOTHING`);
  }
  for (let i=0;i<inserts.length;i+=8) await runTursoAtomicSql(inserts.slice(i,i+8));
  const [counts]=await runTursoSql([`SELECT d.state,COUNT(*) AS decisions,
    SUM(CASE WHEN EXISTS(SELECT 1 FROM ${settlements} s WHERE s.version=d.version AND s.game_id=d.game_id) THEN 1 ELSE 0 END) AS settled
    FROM ${ledger} d WHERE d.version=${q(VERSION)} GROUP BY d.state`]);
  return counts.map(x=>({state:x.state,decisions:Number(x.decisions),settled:Number(x.settled)}));
}

export async function advanceNcaamTotalsResearch(date:string,games:Row[],forecasts:Forecast[],bases:Map<string,Forecast>,
  activation:NcaamTrackingActivation,evidence:Map<string,ConferenceEvidence|undefined>, clock=Date.now(),
  baselineDetails:ReadonlyMap<Forecast,string>=new Map()) {
  const from=process.env.NCAAM_TOTALS_FORWARD_FROM_ET;
  if (process.env.VERCEL_ENV!=="production" || !from || !/^20\d{2}-\d{2}-\d{2}$/.test(from) || date<from || ncaamDate(clock)!==date || date>="2027-07-01") return;
  const pack=loadFit(), scorer=createTotalsScorer(pack.weights);
  await runTursoAtomicSql(totalsResearchSchema);
  const due=games.filter(g=>g.Date===date && g.Status==="STATUS_SCHEDULED" && g.Completed==="FALSE" &&
    totalsResearchWindow(g["Game Time"],clock) && matches(g,identity(g)) &&
    games.filter(x=>x["Game ID"]===g["Game ID"]).length===1);
  const [old] = due.length ? await runTursoSql([`SELECT game_id FROM ${ledger}
    WHERE version=${q(VERSION)} AND game_id IN (${due.map(g=>q(g["Game ID"])).join(",")})`]) : [[]];
  const open=due.filter(g=>!old.some(r=>r.game_id===g["Game ID"]));
  const [archive, venueFinals] = open.length ? await Promise.all([
    runTursoSql([`SELECT game_key,market,selection,payload_json FROM dataset_rows WHERE sport='NCAAM' AND dataset='public_split_snapshots'
       AND date_key=${q(date)} AND game_key IN (${open.map(g=>q(g["Game Key"])).join(",")})`]).then(r=>r[0]),
    readNcaamVenueHistory(date,open,clock,pack),
  ]) : [[],[]];
  const statements:string[]=[];
  const wanted:{id:string;state:string}[]=[];
  const waiting:Record<string,number>={};
  for (const g of open) {
    const id=g["Game ID"], tip=g["Game Time"], { sealBy }=primaryGradeWindow(date,tip);
    const schedule=Object.fromEntries(identityKeys.map(k=>[k,g[k]]));
    const source=archive.filter(r=>r.game_key===g["Game Key"]);
    let reason="Totals evidence unavailable";
    try {
      const rows:Row[]=source.map(r=>{
        const x=JSON.parse(r.payload_json);
        if (x.Market!==r.market || x.Selection!==r.selection) throw Error("Archive identity conflict");
        return x;
      });
      let receipt: { data: ReturnType<typeof scorer.fromVerified>["data"]; decision:TotalDecision;
        forecast:Forecast; baseline:Forecast; historyDigest:string } | undefined;
      // Exact quote, baseline and ratings remain frozen, with a prospective early slot.
      // The verification clock may follow the processing delay, not the quote cutoff.
      if (clock>sealBy) throw Error("No paired totals decision saved within pregame grace");
      const v=evaluatePrimary(g,rows,evidence.get(id),forecasts,bases,activation,clock,true,true,undefined,undefined,x=>{
        const frozen=Date.parse(x.quoteAt), neutral=g["Neutral Site"].toLowerCase()==="true";
        if (!finalCaptureInWindow(Date.parse(tip),frozen,900_000)) throw Error("No timely totals quote");
        const venue=venueFor({ id,home_id:g["Home Team ID"],away_id:g["Away Team ID"],neutral,frozen:x.quoteAt },
          venueFinals.map(t=>({id:t.id,home_id:t.homeId,away_id:t.awayId,neutral:false,tip:iso(t.tip),result_at:iso(t.available),residual:t.total})));
        receipt={...scorer.fromVerified({verified:true,id,homeId:g["Home Team ID"],awayId:g["Away Team ID"],
          neutral,tip,history:x.history,quoteAt:x.quoteAt,baseAt:x.baseAt,ratingsAt:x.ratingsAt,raw:x.raw,baseTotal:x.baseTotal,venueTotal:venue}),
          forecast:x.forecast,baseline:x.baseline,historyDigest:x.historyDigest};
      });
      if (!v.recordId || !receipt) throw Error(v.reason || reason);
      const rawBaseline=baselineDetails.get(receipt.baseline);
      if (!rawBaseline) throw Error("Missing original totals baseline proof");
      const result=receipt.decision, proof={quotePayloads:source.map(r=>r.payload_json),forecast:receipt.forecast,
        baseline:receipt.baseline,baselineDetails:rawBaseline};
      const offered=observedPrice(rows.find(r=>r.Market==="Total" && r.Side===result.pick));
      statements.push(totalsDecisionSql(g,{schedule,phase:phaseOf(date,evidence.get(id)),
        absSpread:Math.abs(Number(rows.find(r=>r.Market==="Spread")?.Line)), offered, source:"ScoresAndOdds", decision:result,
        data:receipt.data, historyDigest:receipt.historyDigest, baselineId:v.baselineId, forecastId:v.recordId},result.status,proof));
      wanted.push({id,state:result.status});
      continue;
    } catch (e) { reason=e instanceof Error ? e.message : reason; }
    waiting[reason]=(waiting[reason] ?? 0)+1;
    if (clock>=Date.parse(tip)-300_000) {
      statements.push(totalsDecisionSql(g,{schedule,phase:phaseOf(date,evidence.get(id)),reason},"unavailable"));
      wanted.push({id,state:"unavailable"});
    }
  }
  for (let i=0;i<statements.length;i+=4) await runTursoAtomicSql(statements.slice(i,i+4));
  let persisted:Row[]=[];
  if (wanted.length) [persisted]=await runTursoSql([`SELECT game_id,state,sealed_at FROM ${ledger}
    WHERE version=${q(VERSION)} AND game_id IN (${wanted.map(x=>q(x.id)).join(",")})`]);
  const counts=await settleAndCount();
  if (open.length || persisted.length) console.info("[ncaam-totals-forward]",JSON.stringify({version:VERSION,date,
    observed:iso(clock),due:due.length,persisted,waiting,rejected:wanted.filter(x=>!persisted.some(r=>r.game_id===x.id)).map(x=>x.id),counts}));
}

const publicBands = new Set<NcaamTotalGrade>(["B","B+","A−","A","A+"]);
export const ncaamTotalsPublicActive=(date:string) => {
  const from=process.env.NCAAM_TOTALS_FORWARD_FROM_ET;
  return !!from && /^20\d{2}-\d{2}-\d{2}$/.test(from) && date>=from;
};
export function publicTotalsReceipt(row:Row, g:Row, now:number):NcaamTotalCard[] {
  try {
    const {schedule,decision:d,data}=JSON.parse(row.payload_json);
    const tip=Date.parse(row.tip), locked=Date.parse(row.sealed_at), quote=Date.parse(data.frozen);
    if (row.state!=="track" || row.version!==VERSION || d.version!==VERSION || row.game_id!==String(d.id) || d.status!=="track" ||
        !publicBands.has(d.grade) || d.grade!==grade(d.prob) || d.agrees!==true || d.edge*d.support<=0 ||
        (d.pick!=="Over" && d.pick!=="Under") || d.pick!==(d.edge>0?"Over":"Under") ||
        ![d.line,d.edge,d.support,d.prob].every(Number.isFinite) || d.line<=0 || d.line!==data.C ||
        !finalCaptureInWindow(tip,quote,900_000) || !(quote<=locked) || !totalsResearchWindow(row.tip,locked) || locked>now || (!earlyFinalEnabled(quote) && locked<tip-900_000) || (earlyFinalEnabled(quote) && locked>primaryGradeWindow(row.slate_date,row.tip).sealBy) ||
        !identityKeys.every(k=>(schedule[k]||"")===(g[k]||"")) || row.game_key!==g["Game Key"] ||
        String(data.home_id)!==g["Home Team ID"] || String(data.away_id)!==g["Away Team ID"] ||
        Date.parse(data.tip)!==tip) return [];
    const result=row.result==="W" || row.result==="L" || row.result==="P" ? row.result : "Pending";
    const card: NcaamTotalCard={policy:VERSION,date:row.slate_date,gameId:row.game_id,tipoff:row.tip,
      home:schedule["Home Team"],away:schedule["Away Team"],homeId:schedule["Home Team ID"],awayId:schedule["Away Team ID"],
      sealedAt:row.sealed_at,quoteAt:data.frozen,grade:d.grade,side:d.pick,line:d.line,probability:d.prob,edge:d.edge,result};
    return ncaamTotalMatches(card,g) ? [card] : [];
  } catch { return []; }
}
export async function readPublicNcaamTotals(date:string, onlyDate:boolean, now=Date.now(), includeConfidenceTier=false):Promise<NcaamTotalCard[]> {
  if (!ncaamTotalsPublicActive(date) || !/^20\d{2}-\d{2}-\d{2}$/.test(date)) return [];
  const filter=onlyDate?"=":"<=";
  try {
    const [rows]=await runTursoSql([`SELECT d.*,
      (SELECT r.result FROM ${settlements} r WHERE r.version=d.version AND r.game_id=d.game_id
         AND r.settled_at<=${q(iso(now))} ORDER BY r.result_at DESC LIMIT 1) AS result,s.payload_json AS schedule
       FROM ${ledger} d JOIN dataset_rows s ON s.sport='NCAAM' AND s.dataset='schedule'
       AND s.date_key=d.slate_date AND s.game_key=d.game_key
       WHERE d.version=${q(VERSION)} AND d.state='track' AND d.slate_date${filter}${q(date)}
       AND (SELECT COUNT(*) FROM dataset_rows c WHERE c.sport=s.sport AND c.dataset=s.dataset
       AND c.date_key=s.date_key AND c.game_key=s.game_key)=1 ORDER BY d.tip,d.game_id`]);
    return rows.flatMap(r=>{try {const fixture=JSON.parse(r.schedule);const receipts=publicTotalsReceipt(r,fixture,now);return includeConfidenceTier ? receipts.map(card=>withNcaamConfidenceRank(card,[fixture])) : receipts;} catch {return [];}});
  } catch (e) {
    // A first read may precede the first configured collector. Spread rendering is independent.
    if (!/no such table/i.test(String(e))) console.warn("[ncaam-totals] Grade read unavailable");
    return [];
  }
}

// Work needs a decision status, not a silent empty grades list. This reader is
// limited to requested current games and deliberately propagates DB failures.
// Qualifying cards still use the exact public receipt validator above.
export type NcaamWorkTotalState = {
  gameId:string; state:"qualified"|"not_qualified"|"awaiting_lock"|"unavailable";
  receipt:NcaamTotalCard|null; reason:string;
};
export async function readNcaamWorkTotals(date:string,games:Row[],now=Date.now()):Promise<NcaamWorkTotalState[]> {
  if (!games.length) return [];
  const unavailable=(id:string,reason:string):NcaamWorkTotalState=>({gameId:id,state:"unavailable",receipt:null,reason});
  if (!ncaamTotalsPublicActive(date)) return games.map(g=>unavailable(g["Game ID"],"Current totals policy not active"));
  const [rows]=await runTursoSql([`SELECT d.* FROM ${ledger} d WHERE d.version=${q(VERSION)}
    AND d.slate_date=${q(date)} AND d.game_id IN (${games.map(g=>q(g["Game ID"])).join(",")})`],
    AbortSignal.timeout(10_000));
  now=Math.max(now,Date.now());
  return games.map(g=>{
    const id=g["Game ID"], tip=Date.parse(g["Game Time"]), {earliestFinal,decision,sealBy}=primaryGradeWindow(date,g["Game Time"]);
    const saved=rows.filter(r=>r.game_id===id);
    if (!saved.length) return now<=sealBy
      ? {gameId:id,state:"awaiting_lock",receipt:null,reason:"No final totals decision saved yet"}
      : unavailable(id,"No totals decision saved within the pregame cutoff");
    if (saved.length!==1) return unavailable(id,"Ambiguous totals receipt");
    const row=saved[0];
    try {
      const {schedule,decision:d,data,reason}=JSON.parse(row.payload_json);
      const seal=Date.parse(row.sealed_at);
      if (row.version!==VERSION || row.slate_date!==date || row.game_key!==g["Game Key"] ||
          Date.parse(row.tip)!==tip || !(earliestFinal<=seal && seal<=now && seal<tip) ||
          !identityKeys.every(k=>(schedule[k]||"")===(g[k]||""))) throw Error("Totals receipt identity or clock mismatch");
      if (row.state==="unavailable" && seal>=decision) return unavailable(id,typeof reason==="string"?reason:"Totals evidence unavailable");
      const quote=Date.parse(data.frozen);
      if (!finalCaptureInWindow(tip,quote,900_000) || !(quote<=seal && seal<=sealBy) || (!earlyFinalEnabled(quote) && seal<decision) ||
          row.state!==d.status || d.version!==VERSION || String(d.id)!==id || String(data.id)!==id ||
          String(data.home_id)!==g["Home Team ID"] || String(data.away_id)!==g["Away Team ID"] ||
          Date.parse(data.tip)!==tip || Date.parse(data.cut)!==decision ||
          !(Date.parse(data.base_at)<=quote && Date.parse(data.ratings_at)<=quote) ||
          ![d.line,d.edge,d.support,d.prob].every(Number.isFinite) || d.line<=0 || data.C!==d.line || d.prob<.5 || d.prob>1 ||
          typeof d.agrees!=="boolean" || d.agrees!==(d.edge*d.support>0) || d.grade!==(d.agrees?grade(d.prob):"Pass"))
        throw Error("Invalid saved totals decision proof");
      if (row.state==="track") {
        const [receipt]=publicTotalsReceipt(row,g,now);
        if (!receipt) throw Error("Invalid saved public totals grade");
        return {gameId:id,state:"qualified",receipt,reason:""};
      }
      if ((row.state==="pass" && d.grade==="Pass" && d.pick==="Pass") ||
          (row.state==="watch" && d.grade==="B−" && d.pick===(d.edge>0?"Over":"Under")))
        return {gameId:id,state:"not_qualified",receipt:null,reason:row.state==="watch"?"Watch only · below B":String(d.reason || "No qualifying grade")};
      throw Error("Invalid saved totals state");
    } catch(e) { return unavailable(id,e instanceof Error?e.message:"Invalid totals receipt"); }
  });
}
