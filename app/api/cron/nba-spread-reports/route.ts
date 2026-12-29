import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { nbaDate, normalizeNbaSlateIsolated } from "../../../../lib/nbaMarketCore";
import { pdfUrl, type NbaCombinedBundle } from "../../../../lib/nbaCombinedSpreadInputs";
import { parseOfficialNbaSpreadReport } from "../../../../lib/nbaSpreadReportPdf";
import { runTursoAtomicSql } from "../../../../lib/tursoStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const quarter=900_000, minute=60_000, bytesLimit=3_000_000;
const txt = (x:string)=>"'"+x.replaceAll("'","''")+"'";
const iso=(x:number)=>new Date(x).toISOString();
const respond=(x:unknown,status=200)=>NextResponse.json(x,{status,headers:{"Cache-Control":"no-store"}});

async function exactPdf(url:string) {
  const r=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000)});
  if (r.status===404) return;
  if (!r.ok||r.url!==url||r.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/pdf"
    ||!r.body||Number(r.headers.get("content-length"))>bytesLimit) throw new Error("Official NBA report was not a direct bounded PDF");
  const reader=r.body.getReader();const chunks:Uint8Array[]=[];let size=0;
  try {
    for(;;){
      const c=await reader.read();
      if(c.done) break;
      size+=c.value.byteLength;
      if(size>bytesLimit){ await reader.cancel();throw new Error("Official NBA report exceeded size cap");}
      chunks.push(c.value);
    }
  } finally {reader.releaseLock();}
  const observed=Date.now();
  const body=Buffer.concat(chunks);
  if(!body.subarray(0,5).equals(Buffer.from("%PDF-"))) throw new Error("Official NBA document was not a PDF");
  return {observed,body};
}
const ddl=`CREATE TABLE IF NOT EXISTS nba_spread_report_receipts
  (date_key TEXT NOT NULL, game_id TEXT NOT NULL, tipoff TEXT NOT NULL, published_at TEXT NOT NULL,
    observed_at TEXT NOT NULL, sha256 TEXT NOT NULL, payload_json TEXT NOT NULL,
    PRIMARY KEY(date_key,game_id,tipoff,published_at,sha256))`;
async function collect(persist:boolean){
  const now=Date.now(), slot=Math.floor(now/quarter)*quarter;
  const date=nbaDate(now);
  const r=await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${date.replaceAll("-","")}&limit=1000`,
    {cache:"no-store",signal:AbortSignal.timeout(7000),redirect:"error"});
  if(!r.ok) throw new Error("NBA slate fetch failed");
  const {games:slate,rejected:scheduleIssues}=normalizeNbaSlateIsolated(await r.json(),date);
  if(!slate.length&&scheduleIssues.length) throw new Error(`NBA schedule has no verified events: ${JSON.stringify(scheduleIssues)}`);
  const due=slate.filter(g=>g.status==="STATUS_SCHEDULED"&&!g.completed&&Date.parse(g.tipoff)>now&&Date.parse(g.tipoff)<=slot+60*minute);
  if(!due.length) return {date,edition:iso(slot),checked:0,complete:0,scheduleIssues};
  const url=pdfUrl(slot);
  let report=await exactPdf(url);
  if(!report&&Date.now()<slot+quarter-12_000){
    await new Promise(r=>setTimeout(r,2500));
    report=await exactPdf(url);
  }
  if(!report) return {date,edition:iso(slot),checked:due.length,complete:0,scheduleIssues,status:"PDF not published yet"};
  if(!(report.observed>=slot&&report.observed<slot+quarter)) throw new Error("NBA report arrived outside its edition");
  const digest=createHash("sha256").update(report.body).digest("hex");
  const rejected=new Map<string,string>();
  const matches=await parseOfficialNbaSpreadReport(new Uint8Array(report.body),slot,slate,(id,reason)=>rejected.set(id,reason));
  const receipts:NbaCombinedBundle["reports"]=due.flatMap<NbaCombinedBundle["reports"][number]>(g=>{
    const teams=matches.get(g.gameId),reason=rejected.get(g.gameId);
    if(Date.parse(g.tipoff)<=report.observed) return [];
    const identity={date,gameId:g.gameId,tipoff:iso(Date.parse(g.tipoff)),awayId:g.awayId,homeId:g.homeId,
      publishedAt:iso(slot),observedAt:iso(report.observed),url,sha256:digest};
    return reason?[{schema:"nba-spread-report-rejection-v1" as const,...identity,reason}]
      :teams?[{schema:"nba-spread-report-receipt-v1" as const,...identity,teams}]:[];
  });
  if(persist&&receipts.length) await runTursoAtomicSql([ddl,...receipts.map(r=>{
    const key=[r.date,r.gameId,r.tipoff,r.publishedAt,r.observedAt,r.sha256,JSON.stringify(r)].map(txt).join(",");
    return `INSERT INTO nba_spread_report_receipts(date_key,game_id,tipoff,published_at,observed_at,sha256,payload_json)
      SELECT ${key} WHERE julianday(${txt(r.observedAt)})<=julianday('now') AND julianday('now')<julianday(${txt(r.tipoff)})
      ON CONFLICT DO NOTHING`;
  })],AbortSignal.timeout(3500));
  return {date,edition:iso(slot),observedAt:iso(report.observed),sha256:digest,checked:due.length,
    complete:receipts.filter(r=>r.schema==="nba-spread-report-receipt-v1").length,
    gameIds:receipts.filter(r=>r.schema==="nba-spread-report-receipt-v1").map(r=>r.gameId),
    rejectedGameIds:receipts.filter(r=>r.schema==="nba-spread-report-rejection-v1").map(r=>r.gameId),
    missingGameIds:due.filter(g=>!matches.has(g.gameId)&&!rejected.has(g.gameId)).map(g=>g.gameId),scheduleIssues,persisted:persist};
}
export async function GET(request:NextRequest){
  if(!process.env.CRON_SECRET||request.headers.get("authorization")!==`Bearer ${process.env.CRON_SECRET}`)
    return respond({ok:false,error:"Unauthorized"},401);
  if(process.env.VERCEL_ENV!=="production"||process.env.EZPZ_NBA_SPREAD_REPORTS_ENABLED!=="1") return respond({ok:true,skipped:true});
  try {return respond({ok:true,...await collect(true)});}
  catch(e){console.error("[NBA report collector]",e);return respond({ok:false,error:"NBA report capture unavailable"},503);}
}
