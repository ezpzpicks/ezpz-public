import {getDocumentProxy} from "unpdf";
import type {ManualApprovedPick} from "./manualEzpzPicks";

export type NflFinalReceipt = {
  pickId:string; sport:"NFL"; date:string; gameId:string; gameTime:string;
  completed:true; status:"STATUS_FINAL"; away:{name:string;score:number}; home:{name:string;score:number};
  source:string; gamebook:string; observedAt:string; actualGameTime?:string;
};

const assert=(ok:unknown,message:string)=>{if(!ok)throw Error(message)};
const exactKeys=(value:unknown,required:string[],optional:string[]=[])=>{
  if(!value || typeof value!=="object" || Array.isArray(value)) return false;
  const keys=Object.keys(value);
  return required.every(k=>keys.includes(k))&&keys.every(k=>required.includes(k)||optional.includes(k));
};
const etDate=(ms:number)=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(ms);
const timestamp=(value:unknown)=>typeof value==="string" && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value):NaN;
const score=(value:unknown)=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
const escapeRx=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
const GAMEBOOK=/^https:\/\/static\.www\.nfl\.com\/gamecenter\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.pdf$/;

export function validateReceiptIdentity(pick:ManualApprovedPick,r:NflFinalReceipt,now:number){
  assert(exactKeys(r,["pickId","sport","date","gameId","gameTime","completed","status","away","home","source","gamebook","observedAt"],["actualGameTime"]),"Exact final receipt fields required");
  assert(pick.sport==="NFL"&&pick.status==="approved"&&(!pick.result||pick.result==="PENDING")&&["Spread","Total","Moneyline"].includes(pick.market),"No pending approved NFL market");
  const id=pick.id.match(/(?:^|_)(\d{9})(?:_|$)/)?.[1];
  const start=timestamp(pick.gameTime),approved=timestamp(pick.approvedAt),observed=timestamp(r.observedAt);
  assert(!!id&&r.pickId===pick.id&&r.sport==="NFL"&&r.date===pick.date&&r.gameId===id
    &&r.gameTime===pick.gameTime&&etDate(start)===pick.date&&approved<start&&observed>=start+7200000&&observed<=now
    &&r.completed===true&&r.status==="STATUS_FINAL","Frozen approval/date/clock mismatch");
  assert(exactKeys(r.away,["name","score"])&&exactKeys(r.home,["name","score"])
    &&typeof r.away.name==="string"&&typeof r.home.name==="string"&&r.away.name!==r.home.name
    &&pick.game===r.away.name+" @ "+r.home.name&&score(r.away.score)&&score(r.home.score),"Ordered teams or score mismatch");
  assert(r.source==="https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event="+id&&GAMEBOOK.test(r.gamebook),"Exact trusted source URLs required");
  const actual=r.actualGameTime===undefined?start:timestamp(r.actualGameTime);
  assert(Number.isFinite(actual)&&actual>=start&&actual<=start+300000&&actual<observed&&etDate(actual)===pick.date,"Actual kickoff mismatch");
}

export function verifyEspnReceipt(pick:ManualApprovedPick,r:NflFinalReceipt,payload:any,now:number){
  validateReceiptIdentity(pick,r,now);
  const header=payload?.header,c=header?.competitions?.[0];
  assert(header?.id===r.gameId&&header?.competitions?.length===1&&c?.id===r.gameId
    &&c.status?.type?.name==="STATUS_FINAL"&&c.status.type.completed===true
    &&timestamp(c.date)===timestamp(r.gameTime)&&c.competitors?.length===2,"Exact ESPN final required");
  for(const side of ["away","home"] as const){
    const rows=c.competitors.filter((x:any)=>x.homeAway===side);
    assert(rows.length===1&&rows[0].team?.displayName===r[side].name
      &&/^\d+$/.test(String(rows[0].score))&&Number(rows[0].score)===r[side].score,"ESPN final score mismatch");
  }
}

type TextItem={str:string;transform:number[]};
export function sortedPdfRows(items:unknown[]):string[]{
  const runs=items.filter((v):v is TextItem=>!!v&&typeof (v as TextItem).str==="string"&&!!(v as TextItem).str.trim()
      &&Array.isArray((v as TextItem).transform)&&(v as TextItem).transform.length===6
      &&(v as TextItem).transform.every(Number.isFinite))
    .map(i=>({t:i.str.trim(),x:i.transform[4],y:i.transform[5]})).sort((a,b)=>b.y-a.y||a.x-b.x);
  const rows:{y:number;items:typeof runs}[]=[];
  for(const item of runs){
    let row=rows.find(r=>Math.abs(r.y-item.y)<=3);
    if(!row){row={y:item.y,items:[]};rows.push(row)}
    row.items.push(item);
  }
  return rows.map(r=>r.items.sort((a,b)=>a.x-b.x).map(i=>i.t).join(" ").replace(/\s+/g," ").trim());
}

export function verifyLeagueRows(pick:ManualApprovedPick,r:NflFinalReceipt,rows:string[],now:number) {
  validateReceiptIdentity(pick,r,now);
  const headers=rows.map(x=>x.match(new RegExp("^Date: \\w+, (\\d{1,2})/(\\d{1,2})/(\\d{4}) "+escapeRx(r.away.name+" at "+r.home.name)+" Start Time: (\\d{1,2}):(\\d{2}) ([AP]M) ([A-Z]+)$"))).filter(Boolean);
  assert(headers.length===1,"Exact league gamebook header required");
  const m=headers[0]!;
  const offsets:Record<string,number>={PST:-8,PDT:-7,MST:-7,MDT:-6,CST:-6,CDT:-5,EST:-5,EDT:-4,GMT:0};
  assert(Object.hasOwn(offsets,m[7])&&Number(m[4])>=1&&Number(m[4])<=12&&Number(m[5])<=59,"League kickoff timezone or time invalid");
  const hour=Number(m[4])%12+(m[6]==="PM"?12:0);
  const actual=Date.UTC(Number(m[3]),Number(m[1])-1,Number(m[2]),hour-offsets[m[7]],Number(m[5]));
  const expected=r.actualGameTime===undefined?timestamp(r.gameTime):timestamp(r.actualGameTime);
  assert(actual===expected&&etDate(actual)===r.date,"League gamebook actual kickoff mismatch");
  for(const [side,label] of [["away","VISITOR"],["home","HOME"]] as const){
    const hits=rows.filter(x=>x.startsWith(label+":")).map(x=>x.match(new RegExp("^"+label+": "+escapeRx(r[side].name)+" ((?:\\d+ ){4,}\\d+)$"))).filter(Boolean);
    assert(hits.length===1,"Unique league final score row required");
    const scores=hits[0]![1].split(" ").map(Number),total=scores.pop();
    assert(scores.length>=4&&scores.every(score)&&scores.reduce((a,b)=>a+b,0)===total&&total===r[side].score,"League gamebook final score mismatch");
  }
}

export async function verifyNflManualFinal(pick:ManualApprovedPick,r:NflFinalReceipt,now=Date.now()){
  validateReceiptIdentity(pick,r,now);
  const [espn,pdf]=await Promise.all([r.source,r.gamebook].map(url=>fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)})));
  assert(espn.ok&&pdf.ok,"Authoritative source unavailable");
  verifyEspnReceipt(pick,r,await espn.json(),now);
  const bytes=new Uint8Array(await pdf.arrayBuffer());
  assert(bytes.length>500&&bytes.length<=16_000_000&&new TextDecoder().decode(bytes.subarray(0,5))==="%PDF-","Invalid league PDF");
  const doc=await getDocumentProxy(bytes);
  const page=await doc.getPage(1);
  const content=await page.getTextContent();
  verifyLeagueRows(pick,r,sortedPdfRows(content.items),now);
}
