import {instant,validBlock,type EvidenceBlock} from "./nflEditorialFindings.ts";
import {bookKey,type Market} from "./nflPropObservations.ts";

export const markets=["Points","Rebounds","Assists","Made threes","Points + rebounds","Points + assists","Rebounds + assists","Points + rebounds + assists"] as const;
type Identity={eventId:string;playerId:string;market:typeof markets[number]};
export type Finding=Identity & {kind:"finding";espnEventId:string;espnPlayerId:string;date:string;tip:string;home:string;away:string;team:string;player:string;grade:string;rank:number;why:string;sample:string;caveat:string;defense:EvidenceBlock;usage:EvidenceBlock;reviewer:string;reviewedAt:string;source:string};
export type Quote=Identity & Omit<Market,"kickoff"|"market"|"kind"> & {kind:"market"};
export type Entry=Finding|Quote;
const teams=new Set("ATL BOS BKN CHA CHI CLE DAL DEN DET GSW HOU IND LAC LAL MEM MIA MIL MIN NOP NYK OKC ORL PHI PHX POR SAC SAS TOR UTA WAS".split(" "));
const key=(e:Identity)=>[e.eventId,e.playerId,e.market].join("|");
const words=(s:unknown)=>typeof s==="string" && s.length>0 && s===s.trim() && s.length<=1000;
const source=(s:string)=>{const u=new URL(s);return u.protocol==="https:" && !u.username && !u.password;};
const fail=(reason:string):never=>{throw Error("Invalid NBA editorial entry: "+reason);};
export const easternDate=(n:number)=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(n);
export function readBoard(input:unknown,now=Date.now()){
  if(!Array.isArray(input)) return fail("expected array");
  const findings=new Map<string,Finding>(),series=new Map<string,Quote[]>(),events=new Map<string,string>(),ranks=new Set<string>();
  for(const row of input as Entry[]){
    if(!row || !/^\d{10}$/.test(row.eventId) || typeof row.eventId!=="string" || typeof row.playerId!=="string" || !/^[1-9]\d{0,8}$/.test(row.playerId) || !markets.includes(row.market)) return fail("identity");
    const id=key(row);
    if(row.kind==="finding"){
      const allowed="kind eventId playerId espnEventId espnPlayerId market date tip home away team player grade rank why sample caveat defense usage reviewer reviewedAt source".split(" ");
      const tip=instant(row.tip),review=instant(row.reviewedAt),rank=row.eventId+"|"+row.rank,game=[row.home,row.away,tip].join("|");
      if(![row.espnEventId,row.espnPlayerId].every(v=>typeof v==="string"&&/^[1-9]\d{0,11}$/.test(v))||Object.keys(row).some(k=>!allowed.includes(k)) || !teams.has(row.home)||!teams.has(row.away)||row.home===row.away||![row.home,row.away].includes(row.team)||
        ![row.player,row.why,row.sample,row.caveat,row.reviewer].every(words)|| !/\d/.test(row.why)|| !/\d/.test(row.sample)||!source(row.source)||
        !["A+","A","A-","B+","B","B-","C"].includes(row.grade)||!Number.isInteger(row.rank)||row.rank<1||row.rank>12||
        !validBlock(row.defense,review)||!validBlock(row.usage,review)||[row.defense,row.usage].some(b=>b.metrics.some(m=>(m.outOf??0)>30))||
        row.date!==easternDate(tip)||review>=tip||review>now||findings.has(id)||ranks.has(rank)||events.has(row.eventId)&&events.get(row.eventId)!==game) return fail("finding or timing");
      findings.set(id,row);ranks.add(rank);events.set(row.eventId,game);
    } else if(row.kind==="market"){
      const allowed="kind eventId playerId market book designation status threshold overOdds underOdds source observedAt capturedAt receipt thesis".split(" ");
      const f=findings.get(id),observed=instant(row.observedAt);
      if(!f||Object.keys(row).some(k=>!allowed.includes(k))||!words(row.book)||!words(row.receipt)||!source(row.source)||row.designation!=="main"||
        observed<=instant(f.reviewedAt)||observed>=instant(f.tip)||observed>now||!["verified-main","reported-main","closed","unavailable"].includes(row.status)||
        row.thesis!==undefined&&!["Over","Under"].includes(row.thesis)) return fail("quote or timing");
      const open=row.status.endsWith("-main"),k=id+"|"+bookKey(row.book),prior=series.get(k)??[];
      if(open?typeof row.threshold!=="number"||!Number.isFinite(row.threshold)||row.threshold<0:row.threshold!==undefined) return fail("threshold");
      if([row.overOdds,row.underOdds].some(o=>o!==undefined&&(!open||!Number.isInteger(o)||Math.abs(o)<100))) return fail("odds");
      if(row.status==="verified-main" && !row.capturedAt || row.capturedAt!==undefined && (instant(row.capturedAt)>observed||instant(row.capturedAt)<=instant(f.reviewedAt))) return fail("fresh capture required");
      if(prior.some(p=>p.receipt===row.receipt||instant(p.observedAt)>=observed||p.thesis&&row.thesis&&p.thesis!==row.thesis||p.capturedAt&&row.capturedAt&&instant(p.capturedAt)>=instant(row.capturedAt))) return fail("duplicate or stale");
      prior.push(row);series.set(k,prior);
    } else return fail("kind");
  }
  return {findings:[...findings.values()],quotes:[...series.values()].flat()};
}
export function appendCheck(previous:Entry[],next:Entry[],now=Date.now()){
  if(next.length<previous.length||previous.some((r,i)=>JSON.stringify(r)!==JSON.stringify(next[i]))) return fail("production prefix changed");
  const board=readBoard(next,now);
  for(const e of next.slice(previous.length)){
    const f=board.findings.find(f=>key(f)===key(e))!;
    if(now>=instant(f.tip)) return fail("tip freeze");
  }
  return board;
}
