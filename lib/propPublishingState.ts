import nba from "../data/nba-prop-editorial.json";
import nbaOut from "../data/nba-prop-withdrawals.json";
import nfl from "../data/nfl-editorial-findings.json";
import nflOut from "../data/nfl-prop-withdrawals.json";
import observations from "../data/nfl-prop-observations.json";
import analyst from "../data/nfl-analyst-ledger.json";
import finals from "../data/editorial-prop-finals.json";
import events from "../data/official-work-props.json";
import { readJournal, type JournalRow } from "./publishingJournal";
import { readBoard, appendCheck, type Entry } from "./nbaPropEditorial";
import { readFindings, validateFindingAppend, focusRows } from "./nflEditorialFindings";
import { readObservations, validateObservationAppend } from "./nflPropObservations";
import { readLedger, validateAppend } from "./nflAnalystLedger";
import { editorialRecords, type Final } from "./editorialPropRecords";
import { officialWorkProps, officialPropId, type Decision, type Event } from "./officialWorkProps";
import { isNbaWorkSelection } from "./nbaWorkSelections";

export type PropSport="NBA"|"NFL";
export const pin=(r:{date:string;eventId:string;playerId:string;market:string;quote?:{receipt:string}})=>
  [r.date,r.eventId,r.playerId,r.market,r.quote?.receipt].join("|");
const workUrl=(url:unknown)=>typeof url==="string" && /^https:\/\/chatgpt\.com\/c\/[a-zA-Z0-9-]+\?messageId=[a-zA-Z0-9-]+$/.test(url);
const sourceUrl=(url:unknown)=>{try{const u=new URL(String(url));return u.protocol==="https:"&&!u.username&&!u.password;}catch{return false;}};
const assert=(ok:unknown,m:string)=>{if(!ok)throw Error(m);};
const obj=(v:unknown):Record<string,any>=>{assert(v && typeof v==="object" && !Array.isArray(v),"Expected object");return v as Record<string,any>;};
const same=(a:{eventId:string;playerId:string;market:string},b:{eventId:string;playerId:string;market:string})=>
  a.eventId===b.eventId&&a.playerId===b.playerId&&a.market===b.market;
export function propState(sport:PropSport,journal:JournalRow[]) {
  const s={nba:[...nba] as unknown as Entry[],nfl:[...nfl] as unknown[],observations:[...observations] as unknown[],
    analyst:[...analyst] as unknown[],finals:[...finals] as Final[],events:[...events] as Event[],pins:[] as string[]};
  for(const {payload:p} of journal){
    if(p.kind==="prop-publish") {
      if(sport==="NBA"){s.nba.push(p.finding as Entry,p.quote as Entry);s.pins.push(p.pin as string);}
      else {s.nfl.push(p.finding);s.observations.push(p.quote);s.analyst.push(p.selection);}
      if(p.official) s.events.push(p.official as Event);
    } else if(p.kind==="prop-settle"){
      if(p.final) s.finals.push(p.final as Final);
      if(p.result) s.analyst.push(p.result);
    } else if(p.kind==="prop-designate") s.events.push(p.official as Event);
    else if(p.kind==="prop-confirm") s.events.push(p.confirmation as Event);
    else if(p.kind!=="manual-publish"&&(p.kind!=="manual-settle"||sport!=="NFL")) throw Error("Unknown journal operation");
  }
  return s;
}
export async function readPropState(sport:PropSport) {return propState(sport,await readJournal(sport));}
export type PropState=ReturnType<typeof propState>;
export function propRecords(sport:PropSport,s:PropState,now=Date.now()){
  if(sport==="NBA"){const b=readBoard(s.nba,now);return editorialRecords(sport,b.findings.map(f=>({...f,start:f.tip})),b.quotes,nbaOut,s.finals);}
  const f=readFindings(s.nfl,now),p=readLedger(s.analyst,now);
  return editorialRecords(sport,f.map(f=>({...f,start:f.kickoff})),readObservations(s.observations,focusRows(f,p),now).filter(q=>q.kind==="market"),nflOut,s.finals);
}
function scope(sport:PropSport,events:Event[]){
  return events.filter(e=>e.kind==="production-readback"?e.id.startsWith("work-prop/"+sport+"/"):e.sport===sport);
}
export function validatePropPublish(sport:PropSport,s:PropState,p:Record<string,unknown>,now:number) {
  assert(p.kind==="prop-publish"&&workUrl(p.workMessage),"Exact Work decision source required");
  const f=obj(p.finding),q=obj(p.quote);
  const start=Date.parse(sport==="NBA"?f.tip:f.kickoff),decision=Date.parse(String(p.decidedAt));
  assert(Number.isFinite(start)&&Number.isFinite(decision)&&decision<start&&decision<=now&&now<start,"Pregame decision and publication required");
  assert(same(f as any,q as any)&&Date.parse(q.observedAt)<=decision&&q.designation==="main"&&
    ["reported-main","verified-main"].includes(q.status)&&["Over","Under"].includes(q.thesis),"Exact named-book main quote required");
  const price=q.thesis==="Over"?q.overOdds:q.underOdds;
  assert(Number.isInteger(price)&&Math.abs(price)>=100&&price>=-140,"Price outside cap or absent");
  assert(["A+","A","A-","B+","B","B-"].includes(f.grade),"Invalid selection grade");
  // Same contract or receipt cannot be silently repinned.
  const existing=propRecords(sport,s,now);
  assert(!existing.some(r=>same(r,f as any)&&r.quote),"Contract already published");
  const next=propState(sport,[]); Object.assign(next,s,{nba:[...s.nba],nfl:[...s.nfl],observations:[...s.observations],
    analyst:[...s.analyst],events:[...s.events],pins:[...s.pins]});
  if(sport==="NBA"){
    assert(p.pin===pin({...f,quote:q} as any),"Exact NBA receipt pin required");
    next.nba.push(f as Entry,q as Entry);appendCheck(s.nba,next.nba,now);
    next.pins.push(p.pin as string);
    assert(p.selection===undefined,"Unexpected NFL selection");
  }else{
    const a=obj(p.selection),aq=obj(a.quote);
    assert(same(a as any,f as any)&&a.player===f.player&&a.team===f.team&&a.date===f.date&&a.side===q.thesis&&a.line===q.threshold&&
      aq.book===q.book&&aq.odds===price&&aq.source===q.source&&Date.parse(aq.observedAt)===Date.parse(q.observedAt)&&Date.parse(a.reviewedAt)===decision,"NFL exact Work pick mismatch");
    next.nfl.push(f);next.observations.push(q);next.analyst.push(a);
    validateFindingAppend(s.nfl,next.nfl,now);validateAppend(s.analyst,next.analyst,now);
    const focus=focusRows(readFindings(next.nfl,now),readLedger(next.analyst,now));
    validateObservationAppend(s.observations,next.observations,focus,now);
  }
  const records=propRecords(sport,next,now);
  const r=records.find(r=>same(r,f as any));
  assert(r&&r.quote?.receipt===q.receipt&&r.status==="Pending","Exact pending prop record required");
  if(p.official){
    const o=p.official as Decision;
    assert(o.message===p.workMessage&&Date.parse(o.decidedAt)===decision&&o.sport===sport&&same(o,f as any),"Official Work designation mismatch");
    next.events.push(o);const rows=officialWorkProps(scope(sport,next.events),records,now);
    assert(rows.some(r=>r.id===officialPropId(o)),"Official contract was not accepted");
  }
  return {before:new Date(start).toISOString(),receipt:q.receipt};
}
export function validatePropSettlement(sport:PropSport,s:PropState,p:Record<string,unknown>,now:number){
  assert(p.kind==="prop-settle","Expected settlement");
  const final=p.final as Final|undefined;
  const result=p.result as Record<string,any>|undefined;
  if(sport==="NBA") assert(final&&!result,"NBA final required");
  else assert(final&&result&&result.kind==="result","NFL confirmed final and result required");
  const records=propRecords(sport,s,now);
  const matches=records.filter(r=>same(r,(final??result) as any));
  const r=matches[0];
  assert(matches.length===1&&r.quote&&r.status==="Pending"&&Date.parse(r.start)<now,"Pending exact started record required");
  if(sport==="NBA") assert(isNbaWorkSelection(r,s.pins),"Not a Work pick");
  if(final){
    assert(final.sport===sport&&same(final,r)&&final.receipt===r.quote!.receipt&&sourceUrl(final.source)&&sourceUrl(final.gameSource)&&
      Date.parse(final.checkedAt)<=now&&Date.parse(final.checkedAt)>Date.parse(r.start)&&
      (final.actual===null?!!final.reason:Number.isInteger(final.actual)),"Invalid sourced final");
    const next={...s,finals:[...s.finals,final]};propRecords(sport,next,now);
  }
  if(result){
    assert(sport==="NFL"&&same(result as any,r)&&(final&&result.actual===final.actual),"NFL final conflict");
    validateAppend(s.analyst,[...s.analyst,result],now);
  }
}

/** An already published Work recommendation may be promoted only by a new explicit signed decision. */
export function validatePropDesignation(sport:PropSport,s:PropState,p:Record<string,unknown>,now:number){
  const d=p.official as Decision;
  assert(d&&d.kind==="final-work-ezpz-prop"&&d.sport===sport&&workUrl(p.workMessage)&&d.message===p.workMessage,"Explicit official Work decision required");
  const records=propRecords(sport,s,now),r=records.find(r=>same(r,d)),q=r?.quote as (NonNullable<typeof r>["quote"]&{overOdds?:number;underOdds?:number})|undefined;
  const price=q?.thesis==="Over"?q?.overOdds:q?.underOdds;
  assert(r&&q&&r.status==="Pending"&&Date.parse(r.start)>now&&d.receipt===q.receipt&&
    typeof price==="number"&&Number.isInteger(price)&&Math.abs(price)>=100&&price>=-140,"Current exact eligible ordinary pick required");
  assert(typeof p.currentPrice==="number"&&Number.isInteger(p.currentPrice)&&Math.abs(p.currentPrice)>=100&&p.currentPrice>=-140&&
    p.priceBook===q?.book&&sourceUrl(p.priceSource)&&Date.parse(String(p.priceObservedAt))>=Date.parse(q?.observedAt??"")&&
    Date.parse(String(p.priceObservedAt))<=Date.parse(d.decidedAt),"Fresh exact Work price evidence required");
  assert(r&& (sport==="NBA"?isNbaWorkSelection(r,s.pins):readLedger(s.analyst,now).some(a=>same(a,r)&&a.line===d.line&&a.side===d.side)),"Not a signed ordinary Work pick");
  assert(r&&["A+","A","A-","B+","B","B-"].includes(r.grade),"Grade below eligible range");
  const rows=officialWorkProps(scope(sport,[...s.events,d]),records,now);
  assert(rows.some(row=>row.id===officialPropId(d)),"Official designation not accepted");
  return {before:r!.start,finding:r!};
}
