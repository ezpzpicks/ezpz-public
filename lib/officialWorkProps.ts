import { pinnedPropPrice, settledUnits, type PerformanceOutcome } from "./recordPerformance.ts";
import { instant } from "./nflEditorialFindings.ts";
import { markets as nbaMarkets } from "./nbaPropEditorial.ts";
import { markets as nflMarkets } from "./nflAnalystLedger.ts";
import type { editorialRecords } from "./editorialPropRecords.ts";

type RecordRow = ReturnType<typeof editorialRecords>[number] & {away?:string; home?:string};
export type Decision = {
  kind:"final-work-ezpz-prop"; sport:"NFL"|"NBA"; date:string; eventId:string; away:string; home:string;
  start:string; playerId:string; player:string; market:string; side:"Over"|"Under"; line:number;
  receipt:string; book:string; basis:"Reported"|"Verified"; source:string; decidedAt:string; message:string;
};
export type Publication = {kind:"production-readback"; id:string; observedAt:string; witnessRun?:string};
export type Event = Decision | Publication;
export const publicationDeadline = (start:string) => instant(start) + 5 * 60_000;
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
export function officialWorkProps(events:Event[], records:RecordRow[], now=Date.now()) {
  const decisions=new Map<string,Decision>(), confirmations=new Map<string,string>();
  for (const event of events) {
    if (event.kind==="production-readback") {
      const d=decisions.get(event.id);
      requireFact(exactFields(event,event.witnessRun===undefined ? ["kind","id","observedAt"] : ["kind","id","observedAt","witnessRun"]) && (event.witnessRun===undefined || /^[1-9]\d*$/.test(event.witnessRun)) && d && !confirmations.has(event.id),"unmatched or duplicate publication");
      const published=instant(event.observedAt);
      requireFact(new Date(published).toISOString()===event.observedAt && published>=instant(d.decidedAt) && published<=publicationDeadline(d.start) && published<=now,"invalid public readback time");
      confirmations.set(event.id,event.observedAt);
    } else {
      requireFact(event.kind==="final-work-ezpz-prop" && exactFields(event,fields),"explicit final decision required");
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
    if (!publishedAt && (now>publicationDeadline(d.start) || r.status!=="Pending")) return [];
    const outcomes:Record<string,string>={Win:"W",Loss:"L",Push:"P",Excluded:"VOID",Out:"VOID",Pending:"PENDING"};
    const result=outcomes[r.status];
    requireFact(result,"unsupported settlement status");
    const odds=pinnedPropPrice(q);
    const netUnits=settledUnits(result as PerformanceOutcome,odds);
    return [{id,pickId:id,sport:d.sport,date:d.date,game:d.away+" at "+d.home,gameTime:d.start,player:d.player,
      eventId:d.eventId,playerId:d.playerId,market:d.market,side:d.side,selection:d.player+" "+d.side+" "+d.line+" "+d.market,
      line:d.line,book:d.book,basis:d.basis,receipt:d.receipt,sourceUrl:d.source,decisionSource:d.message,
      quoteObservedAt:q.observedAt,approvedAt:d.decidedAt,publishedAt:publishedAt??null,pickCategory:"manual",pickLabel:"EZPZ PICK",
      pickType:"official-work-player-prop",eligibleForPosting:false,selectedBy:"ChatGPT Work",result,
      actual:r.final?.actual,resultSource:r.final?.source,odds,units:netUnits,netUnits}];
  });
}
