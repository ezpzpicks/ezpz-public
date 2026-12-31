import type { ProjectionBaseline, ProjectionInputs } from "./marketProjectionTracking";
import type { MarketPoint } from "./ncaamMarketFlow";
import { footballTeamKey } from "./footballTeamTrends";

// The owner approved recovering delayed model saves, not using live-game odds.
// Keep the operational cutover explicit so older records are never regraded.
export const NCAAF_RECOVERY_FROM = "2026-12-31";
export const NCAAF_RECOVERY_APPROVED_AT = Date.parse("2026-12-31T19:08:29Z");
export const NCAAF_RECOVERY_POLICY = "archived-pregame-recovery-v1";
type ArchiveRow = { row_index:string; imported_at:string; payload_json:string };
export type PregameRecovery = { policy:typeof NCAAF_RECOVERY_POLICY; gameId:string; date:string; tipoff:string;
  capturedAt:string; rawRows:{index:number; persistedAt:string; payload:string}[] };
const stamp=(v:unknown)=>Date.parse(String(v||"").replace(/ EST$/," -0500").replace(/ EDT$/," -0400"));
const numeric=(v:any)=>v==null||String(v).trim()===""?null:Number.isFinite(Number(v))?Number(v):null;
const price=(v:any)=>{const n=numeric(v);return n!==null&&Number.isSafeInteger(n)&&Math.abs(n)>=100?n:null;};
const team=(v:any)=>footballTeamKey(v,"NCAAF");

export function validNcaafRecovery(value:any, gameId: string, date:string, tip:number, observed:number, published:number) {
  if (!value || value.policy!==NCAAF_RECOVERY_POLICY || value.gameId!==gameId || value.date!==date || date<NCAAF_RECOVERY_FROM
    || stamp(value.tipoff)!==tip || stamp(value.capturedAt)!==observed || !(observed<tip&&published>=tip-10*60000&&published>=NCAAF_RECOVERY_APPROVED_AT)
    || !Array.isArray(value.rawRows) || value.rawRows.length!==4 || new Set(value.rawRows.map((r:any)=>r.index)).size!==4) return false;
  return value.rawRows.every((r:any)=>{
    try {const p=JSON.parse(r.payload);return Number.isSafeInteger(r.index)&&r.index>0&&stamp(r.persistedAt)>=observed&&stamp(r.persistedAt)<tip&&stamp(r.persistedAt)<=published
      && p.Date===date && stamp(p["Game Time"])===tip && stamp(p["Snapshot Time ET"])===observed && p.Source==="ScoresAndOdds";}
    catch{return false;}
  });
}

/** Select complete, coherent, genuinely persisted pregame quartet observations.
 * Tie the new model receipt to the latest complete quartet, never to a result or
 * a post-kickoff fetch. All evidence is from the append-only odds archive. */
export function recoverNcaafInputs(base:ProjectionBaseline, raw:ArchiveRow[], now:number):ProjectionInputs|null {
  const tip=stamp(base.tipoff),captured=stamp(base.lockedAt);
  if(base.sport!=="NCAAF"||base.date<NCAAF_RECOVERY_FROM||base.sourceDataset!=="daily_slate"||base.original["Build Phase"]==="preview"||!(captured<tip&&tip-10*60000<=now&&now>=NCAAF_RECOVERY_APPROVED_AT)) return null;
  const away=team(base.away_team),home=team(base.home_team);
  if (!away||!home||away===home) return null;
  type Side={index:number;persistedAt:string;payload:string;p:any};
  const batches=new Map<number,Map<string,Side>>();
  for(const r of raw){
    let p:any;try{p=JSON.parse(r.payload_json)}catch{continue;}
    const t=stamp(p["Snapshot Time ET"]),saved=stamp(r.imported_at),index=Number(r.row_index);
    if(!Number.isSafeInteger(index)||index<=0||!(t<=saved&&saved<tip&&saved<=now)||p.Source!=="ScoresAndOdds"||p.Date!==base.date
      ||stamp(p["Game Time"])!==tip||team(p["Away Team"])!==away||team(p["Home Team"])!==home)continue;
    const side=p.Market==="Spread"?(team(p.Selection)===home?"home":team(p.Selection)===away?"away":""):
      p.Market==="Total"?(p.Side==="Over"?"over":p.Side==="Under"?"under":""):"";
    if(!side)continue;
    const batch=batches.get(t)||new Map();
    if(batch.has(side)){const old=batch.get(side)!;if(old.payload!==r.payload_json)batch.set("conflict",old);}
    else batch.set(side,{index,persistedAt:r.imported_at,payload:r.payload_json,p});
    batches.set(t,batch);
  }
  const complete=[...batches.entries()].sort((a,b)=>a[0]-b[0]).flatMap(([t,b])=>{
    if(b.size!==4||!["home","away","over","under"].every(s=>b.has(s)))return [];
    const point=(a:any,c:any,spread:boolean):MarketPoint|null=>{
      const l=numeric(a.Line),r=numeric(c.Line),bets=numeric(a["Bets %"]),otherBets=numeric(c["Bets %"]),
        money=numeric(a["Handle %"]),otherMoney=numeric(c["Handle %"]);
      if(l===null||r===null||Math.abs(spread?l+r:l-r)>1e-7||[bets,otherBets,money,otherMoney].some(x=>x===null||x<0||x>100)
        ||Math.abs(bets!+otherBets!-100)>1.01||Math.abs(money!+otherMoney!-100)>1.01)return null;
      if(!spread&&l<=0)return null;
      const placeholder=bets===money&&(bets===0||bets===100);
      return {snapshotTime:new Date(t).toISOString(),line:l,betsPct:placeholder?null:bets,moneyPct:placeholder?null:money};
    };
    const s=point(b.get("home")!.p,b.get("away")!.p,true),o=point(b.get("over")!.p,b.get("under")!.p,false);
    return s&&o?[{t,b,s,o}]:[];
  });
  const latest=complete.at(-1);if(!latest||latest.t<captured||complete.length<2)return null;
  const observedAt=new Date(latest.t).toISOString();
  const quote=(s:string)=>price(latest.b.get(s)!.p.Odds);
  const recovery:PregameRecovery={policy:NCAAF_RECOVERY_POLICY,gameId:base.gameId,date:base.date,tipoff:base.tipoff,capturedAt:observedAt,
    rawRows:["home","away","over","under"].map(side=>{const {index,persistedAt,payload}=latest.b.get(side)!;return {index,persistedAt,payload};})};
  if(!validNcaafRecovery(recovery,base.gameId,base.date,tip,latest.t,now))return null;
  return {histories:{Spread:complete.map(r=>r.s),Total:complete.map(r=>r.o)},observedAt,finalPregame:true,source:"ScoresAndOdds",
    prices:{Spread:{high:quote("home"),low:quote("away")},Total:{high:quote("over"),low:quote("under")}},recovery};
}

/** Verify the published receipt's four exact source rows against its final
 * stored line, splits and price rather than trusting the recovery flag alone. */
export function validRecoveredNcaafInputs(base:ProjectionBaseline, inputs:ProjectionInputs, now:number){
 const proof=inputs.recovery, tip=stamp(base.tipoff), observed=stamp(inputs.observedAt);
 if(!proof||!validNcaafRecovery(proof,base.gameId,base.date,tip,observed,now))return false;
 try {
  const sides=proof.rawRows.map(r=>JSON.parse(r.payload)),away=team(base.away_team),home=team(base.home_team);
  if(sides.some(p=>team(p["Away Team"])!==away||team(p["Home Team"])!==home))return false;
  for(const market of ["Spread","Total"] as const){
   const r=sides.filter(p=>p.Market===market);
   const high=r.filter(p=>market==="Spread"?team(p.Selection)===home:p.Side==="Over"),
     low=r.filter(p=>market==="Spread"?team(p.Selection)===away:p.Side==="Under");
   if(high.length!==1||low.length!==1||r.length!==2)return false;
   const a=high[0],b=low[0],last=inputs.histories[market].at(-1),l=numeric(a.Line),other=numeric(b.Line),
    bets=numeric(a["Bets %"]),money=numeric(a["Handle %"]),ob=numeric(b["Bets %"]),om=numeric(b["Handle %"]);
   if(!last||l===null||other===null||[bets,money,ob,om].some(x=>x===null||x<0||x>100)||
    Math.abs(market==="Spread"?l+other:l-other)>1e-7||Math.abs(bets!+ob!-100)>1.01||Math.abs(money!+om!-100)>1.01)return false;
   const placeholder=bets===money&&(bets===0||bets===100);
   if(last.snapshotTime!==inputs.observedAt||last.line!==l||last.betsPct!==(placeholder?null:bets)||last.moneyPct!==(placeholder?null:money)||
    inputs.prices?.[market]?.high!==price(a.Odds)||inputs.prices?.[market]?.low!==price(b.Odds))return false;
  }
  return true;
 }catch{return false;}
}

export function selectNcaafRecoveryCandidate(baselines:ProjectionBaseline[],raw:ArchiveRow[],now:number) {
  const ordered=baselines.filter(b=>b.sport==="NCAAF"&&b.sourceDataset==="daily_slate"&&b.original["Build Phase"]!=="preview")
    .sort((a,b)=>stamp(a.lockedAt)-stamp(b.lockedAt)||a.recordId.localeCompare(b.recordId));
  for(const candidate of ordered){const inputs=recoverNcaafInputs(candidate,raw,now);if(inputs)return {candidate,inputs};}
  return null;
}
