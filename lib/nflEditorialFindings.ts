import {markets,teams,type Pick} from "./nflAnalystLedger.ts";
export type EvidenceBlock = {source:string;observedAt:string; metrics:{label:string;value:string;sample:string;rank?:number;outOf?:number}[]};
export type Finding = {
  defense:EvidenceBlock;usage:EvidenceBlock;kind:"finding"; id:string; date:string; eventId:string; team:string; playerId:string; player:string;
  kickoff:string; market:typeof markets[number]; angle:string; grade:"A+"|"A"|"A-"|"B+"|"B"|"B-"|"C";
  support:"Strong"|"Conditional"; rank:number; why:string; sample:string; caveat:string;
  source:string; observedAt:string; reviewedAt:string; reviewer:string;
};
export type Focus = { finding?:Finding; pick?:Pick; eventId:string; kickoff:string; team:string; player:string; playerId:string; image?:string };
const keys="defense usage kind id date eventId team playerId player kickoff market angle grade support rank why sample caveat source observedAt reviewedAt reviewer".split(" ");
const contract=(r:{eventId:string;playerId:string;market:string})=>[r.eventId,r.playerId,r.market].join("|");
export function instant(s:string) {
  if(typeof s!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s) || !Number.isFinite(Date.parse(s))) throw Error("Invalid editorial timestamp");
  return Date.parse(s);
}
export function validBlock(block:EvidenceBlock,review:number) {
  if(!block || Object.keys(block).some(k=>!["source","observedAt","metrics"].includes(k)) ||
    !Array.isArray(block.metrics) || block.metrics.length<1 || block.metrics.length>3 || instant(block.observedAt)>review) return false;
  const url=new URL(block.source);
  return url.protocol==="https:" && !url.username && !url.password && block.metrics.every(m=>{
    if(!m || Object.keys(m).some(k=>!["label","value","sample","rank","outOf"].includes(k)) ||
      ![m.label,m.value,m.sample].every(v=>typeof v==="string" && v.trim() && v.length<=150) || !/\d/.test(m.value) || !/\d/.test(m.sample)) return false;
    return m.rank===undefined && m.outOf===undefined || Number.isInteger(m.rank) && Number.isInteger(m.outOf) && m.rank!>=1 && m.rank!<=m.outOf! && m.outOf!<=32;
  });
}
export function readFindings(input:unknown,now=Date.now()):Finding[] {
  if(!Array.isArray(input)) throw Error("Expected finding events");
  const ids=new Set<string>(),contracts=new Set<string>(),ranks=new Set<string>(),starts=new Map<string,string>();
  for(const f of input) {
    if(!f || Object.keys(f).some(k=>!keys.includes(k)) || keys.some(k=>!(k in f))) throw Error("Unexpected finding fields");
    const match=/^(\d{4})_(\d{2})_([A-Z]{2,3})_([A-Z]{2,3})$/.exec(f.eventId);
    const start=instant(f.kickoff),review=instant(f.reviewedAt);
    if(f.kind!=="finding" || !/^finding_[a-zA-Z0-9_-]{4,100}$/.test(f.id) || !match || !teams.has(match[3]) || !teams.has(match[4]) ||
      match[3]===match[4] || !match.slice(3).includes(f.team) || !/^00-\d{7}$/.test(f.playerId) || !markets.includes(f.market) ||
      !["A+","A","A-","B+","B","B-","C"].includes(f.grade) || !["Strong","Conditional"].includes(f.support) ||
      !Number.isInteger(f.rank) || f.rank<1 || f.rank>12 || ![f.player,f.angle,f.why,f.sample,f.caveat,f.reviewer].every(v=>typeof v==="string" && v.trim() && v.length<=360) ||
      !/\d/.test(f.why) || !/\d/.test(f.sample) || review>=start || review>now || instant(f.observedAt)>review ||
      new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(start)!==f.date) throw Error("Invalid reviewed finding");
    if(!validBlock(f.defense,review) || !validBlock(f.usage,review)) throw Error("Missing comparable defense or role evidence");
    const url=new URL(f.source),key=contract(f),rank=f.eventId+"|"+f.rank;
    if(url.protocol!=="https:" || url.username || url.password || ids.has(f.id) || contracts.has(key) || ranks.has(rank) ||
      (starts.has(f.eventId) && starts.get(f.eventId)!==f.kickoff)) throw Error("Conflicting finding or source");
    ids.add(f.id); contracts.add(key); ranks.add(rank); starts.set(f.eventId,f.kickoff);
  }
  return input;
}
export function validateFindingAppend(previous:unknown[],next:unknown[],now=Date.now()) {
  if(next.length<previous.length || previous.some((r,i)=>JSON.stringify(r)!==JSON.stringify(next[i]))) throw Error("Historical finding changed");
  readFindings(next,now);
  for(const f of next.slice(previous.length) as Finding[]) if(now>=instant(f.kickoff)) throw Error("Finding publication closed");
}
export function focusRows(findings:Finding[],picks:Pick[]):Focus[] {
  const rows=new Map<string,Focus>();
  for(const f of findings) rows.set(contract(f),{finding:f,eventId:f.eventId,kickoff:f.kickoff,player:f.player,playerId:f.playerId,team:f.team});
  for(const p of picks) {
    const key=contract(p),row=rows.get(key);
    if(row && (row.team!==p.team || Date.parse(row.kickoff)!==Date.parse(p.kickoff))) throw Error("Conflicting selection identity");
    rows.set(key,{...row,pick:p,eventId:p.eventId,kickoff:p.kickoff,player:p.player,playerId:p.playerId,team:p.team});
  }
  return [...rows.values()].sort((a,b)=>Date.parse(a.kickoff)-Date.parse(b.kickoff) || a.eventId.localeCompare(b.eventId) ||
    (a.finding?.rank??99)-(b.finding?.rank??99) || a.player.localeCompare(b.player));
}
