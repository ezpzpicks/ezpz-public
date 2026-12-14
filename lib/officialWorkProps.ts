import { instant } from "./nflEditorialFindings.ts";
import { markets as nbaMarkets } from "./nbaPropEditorial.ts";
import { markets as nflMarkets } from "./nflAnalystLedger.ts";
import type { editorialRecords } from "./editorialPropRecords.ts";

type RecordRow = ReturnType<typeof editorialRecords>[number] & {away?:string; home?:string};
export type Decision = {
  kind:"final-work-ezpz-prop" | "late-work-ezpz-prop"; sport:"NFL"|"NBA"; date:string; eventId:string; away:string; home:string;
  start:string; playerId:string; player:string; market:string; side:"Over"|"Under"; line:number;
  receipt:string; book:string; basis:"Reported"|"Verified"; source:string; decidedAt:string; message:string;
};
export type Publication = {kind:"production-readback" | "late-production-readback"; id:string; observedAt:string};
export type Event = Decision | Publication;
const fields="kind sport date eventId away home start playerId player market side line receipt book basis source decidedAt message".split(" ");
function requireFact(ok:unknown, reason:string):asserts ok {
  if (!ok) throw Error("Official Work prop: "+reason);
}
function exactFields(row:object, keys:string[]) {
  return Object.keys(row).length===keys.length && keys.every(key=>Object.hasOwn(row,key));
}
export function officialPropId(d:Decision) {
  return ["work-prop",d.sport,d.eventId,d.playerId,encodeURIComponent(d.market)].join("/");
}

/** Accepted entries have an exact pinned Records contract. A production readback is
 * required to retain a listing after start; an early decision alone cannot do that. */
export function officialWorkProps(events:Event[], records:RecordRow[], now=Date.now(), lane:"pregame"|"late"="pregame") {
  const decisions=new Map<string,Decision>(), confirmations=new Map<string,string>();
  for (const event of events) {
    if ("id" in event) {
      const d=decisions.get(event.id);
      requireFact(exactFields(event,["kind","id","observedAt"]) && d && !confirmations.has(event.id),"unmatched or duplicate publication");
      const late=d.kind==="late-work-ezpz-prop";
      requireFact(late===(event.kind==="late-production-readback"),"wrong publication lane");
      const published=instant(event.observedAt);
      requireFact(published>=instant(d.decidedAt) && (late ? published>=instant(d.start) : published<instant(d.start)) && published<=now,"invalid public readback time");
      confirmations.set(event.id,event.observedAt);
    } else {
      requireFact((event.kind==="final-work-ezpz-prop" || event.kind==="late-work-ezpz-prop") && exactFields(event,fields),"explicit final decision required");
      requireFact(["NBA","NFL"].includes(event.sport) && (event.sport==="NBA"?nbaMarkets:nflMarkets).some(m=>m===event.market),"unsupported market");
      requireFact(/^https:\/\/chatgpt\.com\/c\/[a-zA-Z0-9-]+\?messageId=[a-zA-Z0-9-]+$/.test(event.message),"exact Work message reference required");
      const id=officialPropId(event);
      requireFact(!decisions.has(id),"duplicate contract");
      decisions.set(id,event);
    }
  }
  return Array.from(decisions).flatMap(([id,d])=>{
    const hits=records.filter(r=>r.sport===d.sport && r.eventId===d.eventId && r.playerId===d.playerId && r.market===d.market);
    requireFact(hits.length===1,"missing or conflicting contract");
    const r=hits[0], q=r.quote;
    const [away,home]=d.sport==="NFL"?r.eventId.split("_").slice(2):[r.away,r.home];
    requireFact(r.player===d.player && r.date===d.date && away===d.away && home===d.home && instant(r.start)===instant(d.start),"identity mismatch");
    requireFact(q && q.receipt===d.receipt && q.book===d.book && q.source===d.source && r.basis===d.basis &&
      q.thesis===d.side && q.threshold===d.line && Number.isFinite(d.line),"pinned quote mismatch");
    const decision=instant(d.decidedAt), start=instant(d.start);
    requireFact(instant(q.observedAt)<=decision && decision<start && decision<=now,"invalid decision time");
    const publishedAt=confirmations.get(id);
    const late=d.kind==="late-work-ezpz-prop";
    if (late && now<start) throw Error("Late tracking requires game start");
    if (late !== (lane==="late")) return [];
    if (!late && !publishedAt && (now>=start || r.status==="Out")) return [];
    const outcomes:Record<string,string>={Win:"W",Loss:"L",Push:"P",Excluded:"VOID",Out:"VOID",Pending:"PENDING"};
    const result=outcomes[r.status];
    requireFact(result,"unsupported settlement status");
    return [{id,pickId:id,sport:d.sport,date:d.date,game:d.away+" at "+d.home,gameTime:d.start,player:d.player,
      eventId:d.eventId,playerId:d.playerId,market:d.market,side:d.side,selection:d.player+" "+d.side+" "+d.line+" "+d.market,
      line:d.line,book:d.book,basis:d.basis,receipt:d.receipt,sourceUrl:d.source,decisionSource:d.message,
      quoteObservedAt:q.observedAt,approvedAt:d.decidedAt,publishedAt:publishedAt??null,pickCategory:late?"tracking-only":"manual",pickLabel:late?"Late / Tracking Only":"EZPZ PICK",
      pickType:late?"late-work-player-prop":"official-work-player-prop",eligibleForPosting:false,selectedBy:"ChatGPT Work",result,
      actual:r.final?.actual,resultSource:r.final?.source,odds:null,units:null}];
  });
}
