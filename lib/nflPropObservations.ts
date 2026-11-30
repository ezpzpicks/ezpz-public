import {instant,type Focus} from "./nflEditorialFindings.ts";

type Common={eventId:string;kickoff:string;source:string;observedAt:string;receipt:string};
export type Weather=Common & {kind:"weather";venue:string;roof:"outdoor"|"open"|"closed"|"dome"|"unknown";issuedAt:string;validFrom:string;validUntil:string;
  temperatureF?:number;windMph?:number;windDirection?:string;gustMph?:number;precipPct?:number;impact?:string;impactSource?:string};
export type Market=Common & {kind:"market";playerId:string;market:string;book:string;capturedAt?:string;thesis?:"Over"|"Under";designation:"main";
  status:"verified-main"|"reported-main"|"closed"|"unavailable";threshold?:number;overOdds?:number;underOdds?:number};
export type Observation=Weather|Market;
const common="kind eventId kickoff source observedAt receipt";
const words=(s:unknown)=>typeof s==="string" && s.trim()===s && s.length>0 && s.length<=350;
function url(s:unknown) {
  if(!words(s)) return false;
  try {const u=new URL(s as string);return u.protocol==="https:" && !u.username && !u.password;} catch{return false;}
}
function numberIn(n:unknown,min:number,max:number){return typeof n==="number" && Number.isFinite(n) && n>=min && n<=max;}
function fail(why:string):never{throw Error("Invalid NFL observation: "+why);}
export const bookKey=(s:string)=>s.trim().toLowerCase().replace(/\s+/g," ");
export function readObservations(input:unknown,focus:Focus[],now=Date.now()):Observation[] {
  if(!Array.isArray(input)) return fail("expected list");
  const receipts=new Set<string>(),latest=new Map<string,number>(),captures=new Map<string,number>(),theses=new Map<string,string>();
  for(const row of input as Observation[]){
    if(!row || !["market","weather"].includes(row.kind)) return fail("type");
    const allowed=(common+" "+(row.kind==="weather"?"venue roof issuedAt validFrom validUntil temperatureF windMph windDirection gustMph precipPct impact impactSource":
      "playerId market book capturedAt thesis designation status threshold overOdds underOdds")).split(" ");
    if(Object.keys(row).some(k=>!allowed.includes(k)) || !url(row.source) || !words(row.receipt)) return fail("receipt or fields");
    const observed=instant(row.observedAt),start=instant(row.kickoff);
    const relevant=focus.filter(f=>f.eventId===row.eventId && instant(f.kickoff)===start);
    if(!relevant.length || observed>=start || observed>now) return fail("unreviewed game or timing");
    let key=row.eventId;
    if(row.kind==="weather"){
      const issued=instant(row.issuedAt);
      if(!words(row.venue) || !["outdoor","open","closed","dome","unknown"].includes(row.roof) || issued>observed ||
        instant(row.validFrom)>start || instant(row.validUntil)<=start ||
        row.temperatureF!==undefined && !numberIn(row.temperatureF,-100,150) ||
        [row.windMph,row.gustMph].some(n=>n!==undefined && !numberIn(n,0,250)) ||
        row.windDirection!==undefined && !/^(?:N|NNE|NE|ENE|E|ESE|SE|SSE|S|SSW|SW|WSW|W|WNW|NW|NNW|Variable)$/.test(row.windDirection) ||
        row.precipPct!==undefined && !numberIn(row.precipPct,0,100) ||
        ((row.impact!==undefined || row.impactSource!==undefined) && (!words(row.impact) || !url(row.impactSource)))) return fail("weather evidence");
      if(issued<=(captures.get(key)??-Infinity)) return fail("repeat or older forecast");
      captures.set(key,issued);
    } else {
      const ref=relevant.find(f=>f.playerId===row.playerId && (f.finding?.market??f.pick?.market)===row.market);
      if(!ref || observed<Math.min(...[ref.finding?.reviewedAt,ref.pick?.reviewedAt].filter((v):v is string=>!!v).map(instant)) ||
        !words(row.book) || row.designation!=="main" || !["verified-main","reported-main","closed","unavailable"].includes(row.status) ||
        row.thesis!==undefined && !["Over","Under"].includes(row.thesis)) return fail("market identity or timing");
      key=JSON.stringify([key,row.playerId,row.market,bookKey(row.book)]);
      const open=row.status==="verified-main" || row.status==="reported-main";
      if(open ? !numberIn(row.threshold,-1000,5000) : row.threshold!==undefined) return fail("main threshold");
      if([row.overOdds,row.underOdds].some(o=>o!==undefined && (!open || !Number.isInteger(o) || Math.abs(o)<100))) return fail("attributed odds");
      if(row.thesis && theses.has(key) && row.thesis!==theses.get(key)) return fail("conflicting thesis");
      if(row.thesis) theses.set(key,row.thesis);
      if(row.capturedAt!==undefined){
        const capture=instant(row.capturedAt);
        if(capture>observed || capture<=(captures.get(key)??-Infinity)) return fail("repeat or older source capture");
        captures.set(key,capture);
      }
    }
    const receipt=JSON.stringify([key,row.receipt]);
    if(receipts.has(receipt) || observed<=(latest.get(key)??-Infinity)) return fail("duplicate or out of order");
    receipts.add(receipt);latest.set(key,observed);
  }
  return input;
}
export function validateObservationAppend(previous:unknown[],next:unknown[],focus:Focus[],now=Date.now()){
  if(next.length<previous.length || previous.some((r,i)=>JSON.stringify(r)!==JSON.stringify(next[i]))) return fail("prior rows changed");
  readObservations(next,focus,now);
  if(next.slice(previous.length).some(r=>now>=instant((r as Observation).kickoff))) return fail("kickoff freeze");
}
export function movement(series:Market[]) {
  const current=series.at(-1);
  if(current?.status!=="verified-main") return null;
  let prior:Market|undefined;
  for(let i=series.length-2;i>=0;i--){
    const p=series[i];
    if(p.eventId!==current.eventId || p.playerId!==current.playerId || p.market!==current.market || bookKey(p.book)!==bookKey(current.book)) continue;
    if(p.status==="closed" || p.status==="unavailable") break;
    if(p.status==="verified-main"){prior=p;break;}
  }
  if(!current.thesis || !prior || current.threshold===prior.threshold) return null;
  const up=current.threshold!>prior.threshold!;
  return {arrow:up?"↑":"↓",agrees:up===(current.thesis==="Over")};
}
