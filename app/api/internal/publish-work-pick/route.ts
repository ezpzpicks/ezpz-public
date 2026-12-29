import {verifyNflManualFinal,type NflFinalReceipt} from "../../../../lib/nflManualFinalVerification";
import {readApprovedManualPickResults} from "../../../../lib/manualEzpzResults";
import type {ManualApprovedPick} from "../../../../lib/manualEzpzPicks";
import {verifyPropPregame,verifyPropFinal} from "../../../../lib/propPublishingVerification";
import { exactGrade, validateManualAgainstGrade } from "../../../../lib/manualPublishing";
import type { PublicationSport } from "../../../../lib/publishingJournal";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { appendJournal, publishingEnabled, readJournal, validRequestId, payloadDigest } from "../../../../lib/publishingJournal";
import { propState, propRecords, validatePropPublish, validatePropSettlement, validatePropDesignation } from "../../../../lib/propPublishingState";
import { officialPropId, officialWorkProps, publicationDeadline, type Decision, type Publication } from "../../../../lib/officialWorkProps";

export const runtime="nodejs", dynamic="force-dynamic", revalidate=0;
const headers={"Cache-Control":"no-store, max-age=0","X-Robots-Tag":"noindex"};
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers});
const hash=(value:string)=>createHash("sha256").update(value).digest();
function authorized(req:NextRequest) {
  const secret=process.env.EZPZ_PUBLISH_TOKEN;
  return !!secret && secret.length>=32 && timingSafeEqual(hash(req.headers.get("authorization")||""),hash("Bearer "+secret));
}
const keys=(o:Record<string,unknown>,allowed:string[])=>Object.keys(o).every(k=>allowed.includes(k));

export async function POST(request:NextRequest) {
  if(!authorized(request)) return json({ok:false,error:"Unauthorized"},401);
  if(!publishingEnabled() || process.env.EZPZ_PUBLISH_WRITES_DISABLED==="1" || process.env.VERCEL_ENV!=="production") return json({ok:false,error:"Production publishing is disabled."},503);
  try{
    const raw=await request.text();
    if(raw.length>64000) return json({ok:false,error:"Request too large."},413);
    const body=JSON.parse(raw);
    if(!body||typeof body!=="object"||!keys(body,["sport","requestId","payload"])||
      !["NBA","NFL","NCAAM","NCAAF"].includes(body.sport)||!validRequestId(body.requestId)||
      !body.payload||typeof body.payload!=="object"||Array.isArray(body.payload))
      return json({ok:false,error:"Invalid publication request."},400);
    const sport=body.sport as PublicationSport,requestId=body.requestId as string,p=body.payload as Record<string,unknown>;
    const journal=await readJournal(sport);
    const existing=journal.find(r=>r.requestId===requestId);
    if(existing){
      if(p.kind==="prop-confirm" ? existing.payload.kind!=="prop-confirm"|| (existing.payload.confirmation as Publication)?.id!==p.id
        : payloadDigest(existing.payload)!==payloadDigest(p)) return json({ok:false,error:"Conflicting request ID."},409);
      return json({ok:true,requestId,revision:existing.revision,committedAt:existing.committedAt,idempotent:true});
    }
    const now=Date.now();
    let normalized=p, before:string|undefined;
    if(p.kind==="manual-publish"&&keys(p,["kind","workMessage","eventId","policy","pick"])){
      const pick=p.pick as {date:string;market:"Spread"|"Total"};
      if(!pick||!/^20\d{2}-\d{2}-\d{2}$/.test(pick.date)||!["Spread","Total"].includes(pick.market)||!/^\d{9}$/.test(String(p.eventId)))return json({ok:false,error:"Invalid market identity."},400);
      const grade=await exactGrade(sport,pick.date,String(p.eventId),pick.market);
      before=validateManualAgainstGrade(sport,p,journal,grade,Date.now());
    }else if(sport==="NFL"&&p.kind==="manual-settle"&&keys(p,["kind","receipt"])){
      const receipt=p.receipt as NflFinalReceipt;
      if(!receipt||typeof receipt.pickId!=="string")return json({ok:false,error:"Exact approved NFL final required."},400);
      const matches=journal.filter(row=>row.payload.kind==="manual-publish"&&
        (row.payload.pick as ManualApprovedPick)?.id===receipt.pickId);
      if(matches.length!==1||journal.some(row=>row.payload.kind==="manual-settle"&&
        (row.payload.receipt as NflFinalReceipt)?.pickId===receipt.pickId))
        return json({ok:false,error:"No unique unsettled database approval."},409);
      const pick=matches[0].payload.pick as ManualApprovedPick;
      const visible=(await readApprovedManualPickResults("NFL",pick.date,now)).filter(row=>row.id===pick.id);
      if(visible.length!==1||visible[0].result&&visible[0].result!=="PENDING")
        return json({ok:false,error:"Approval already settled or unavailable."},409);
      await verifyNflManualFinal(pick,receipt);
    }else if(sport!=="NBA"&&sport!=="NFL"){return json({ok:false,error:"Unsupported prop sport."},400);}
    else {
    const state=propState(sport,journal);
    if(p.kind==="prop-publish"&&keys(p,["kind","workMessage","decidedAt","finding","quote","pin","selection","official","espnEventId","espnPlayerId"])){
      before=validatePropPublish(sport,state,p,now).before;
      await verifyPropPregame(sport,p);
    }else if(p.kind==="prop-designate"&&keys(p,["kind","workMessage","official","espnEventId","espnPlayerId","currentPrice","priceBook","priceSource","priceObservedAt"])){
      const designated=validatePropDesignation(sport,state,p,now);
      before=designated.before;
      await verifyPropPregame(sport,{...p,finding:designated.finding});
    }else if(p.kind==="prop-settle"&&keys(p,["kind","final","result"])){
      validatePropSettlement(sport,state,p,now);
      await verifyPropFinal(sport,state,p);
    }else if(p.kind==="prop-confirm"&&keys(p,["kind","id"])&&typeof p.id==="string"){
      const decision=state.events.find((e):e is Decision=>e.kind==="final-work-ezpz-prop"&&e.sport===sport&&officialPropId(e)===p.id);
      if(!decision||state.events.some(e=>e.kind==="production-readback"&&e.id===p.id)||now>=publicationDeadline(decision.start))
        return json({ok:false,error:"No eligible unconfirmed selection."},409);
      const url=new URL("https://www.ezpzpicks.com/api/ezpz-results");url.searchParams.set("sport",sport);url.searchParams.set("date",decision.date);
      const response=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000)});
      const visible=await response.json();
      const expected=officialWorkProps(state.events.filter(e=>e.kind==="production-readback"?e.id.startsWith("work-prop/"+sport+"/"):e.sport===sport),propRecords(sport,state),Date.now()).find(r=>r.id===p.id);
      const fields=["pickType","sport","date","gameTime","game","eventId","playerId","market","side","line","receipt","basis","book","sourceUrl","decisionSource","approvedAt","result"] as const;
      const matches=expected&&Array.isArray(visible.picks)?visible.picks.filter((r:any)=>r.id===p.id&&fields.every(k=>r[k]===expected[k])):[];
      const generated=Date.parse(visible.generatedAt);
      if(!response.ok||visible.ok!==true||visible.sport!==sport||visible.date!==decision.date||matches.length!==1||!Number.isFinite(generated)||generated<Date.parse(decision.decidedAt)||generated>Date.now()+1000||Date.now()-generated>30000) return json({ok:false,error:"Public readback did not match the exact Work pick."},409);
      const confirmation:Publication={kind:"production-readback",id:p.id,observedAt:new Date().toISOString()};
      officialWorkProps(state.events.filter(e=>e.kind==="production-readback"?e.id.startsWith("work-prop/"+sport+"/"):e.sport===sport).concat(confirmation),
        propRecords(sport,state),Date.now());
      normalized={kind:"prop-confirm",confirmation};
      before=new Date(publicationDeadline(decision.start)).toISOString();
    }else return json({ok:false,error:"Unsupported operation."},400);
    }
    const saved=await appendJournal(sport,journal,requestId,normalized,before);
    return json({ok:true,requestId,revision:saved.revision,committedAt:saved.committedAt});
  }catch(error){
    // Keep private evidence, payloads, auth and database errors out of responses and logs.
    return json({ok:false,error:"Publication failed validation, conflicted, or persistence unavailable. Check readback before retrying."},409);
  }
}

/** Authenticated readiness check: no synthetic picks or settlements. */
export async function GET(request:NextRequest){
  if(!authorized(request))return json({ok:false,error:"Unauthorized"},401);
  if(!publishingEnabled()||process.env.VERCEL_ENV!=="production")return json({ok:false,error:"Production publishing is disabled."},503);
  try{
    const sports=["NBA","NFL","NCAAM","NCAAF"] as const;
    const rows=await Promise.all(sports.map(readJournal));
    return json({ok:true,readReady:true,writeEnabled:process.env.EZPZ_PUBLISH_WRITES_DISABLED!=="1",
      revisions:Object.fromEntries(sports.map((s,i)=>[s,rows[i].length]))});
  }catch{return json({ok:false,error:"Publication journal unavailable"},503);}
}
