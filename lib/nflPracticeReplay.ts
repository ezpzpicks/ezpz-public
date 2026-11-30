import {markets} from "./nflAnalystLedger.ts";
import {instant,validBlock,type Finding,type EvidenceBlock} from "./nflEditorialFindings.ts";
type ArchiveBlock=Omit<EvidenceBlock,"observedAt">&{asOf:string;retrievedAt:string};
type Angle=Pick<Finding,"playerId"|"player"|"team"|"market"|"angle"|"grade"|"support"|"rank"|"why"|"caveat">&{defense:ArchiveBlock;usage:ArchiveBlock};
export type Replay={mode:"retrospective-practice-replay";date:"2026-11-29";generatedAt:string;reviewer:string;historyThroughWeek:11;targetGamesExcluded:true;
  games:{eventId:string;kickoff:string;passReason?:string;findings:Angle[]}[]};
// Frozen schedule identity only. No scores, player data or selections.
export const practiceSchedule:Record<string,string>=Object.fromEntries([
  ["NO_CIN","18:00"],["BAL_HOU","18:00"],["NYG_IND","18:00"],["TEN_JAX","18:00"],["NYJ_MIA","18:00"],["ATL_MIN","18:00"],
  ["NE_LAC","21:05"],["WAS_ARI","21:25"],["SEA_SF","21:25"],["LV_CLE","01:20"]
].map(([teams,time])=>["2026_12_"+teams,(teams==="LV_CLE"?"2026-11-30":"2026-11-29")+"T"+time+":00Z"]));
function fields(obj:object,allowed:string) {
  if(!obj || typeof obj!=="object" || Array.isArray(obj) || Object.keys(obj).some(k=>!allowed.split(" ").includes(k))) throw Error("Unexpected practice fields");
}
const prose=(s:unknown)=>typeof s==="string" && !!s.trim() && s.length<=500;
function checkBlock(b:ArchiveBlock,start:number,generated:number) {
  fields(b,"source asOf retrievedAt metrics");
  const asOf=instant(b.asOf),retrieved=instant(b.retrievedAt);
  if(asOf>=start || retrieved<asOf || retrieved>generated || !validBlock({source:b.source,observedAt:b.asOf,metrics:b.metrics},start)) throw Error("Invalid archived evidence or timing");
}
export function readReplay(input:unknown,now=Date.now()):Replay|null {
  if(!Array.isArray(input) || input.length>1) throw Error("Only one authorized practice slate");
  if(!input.length) return null;
  const r=input[0] as Replay;
  fields(r,"mode date generatedAt reviewer historyThroughWeek targetGamesExcluded games");
  const generated=instant(r.generatedAt);
  if(r.mode!=="retrospective-practice-replay" || r.date!=="2026-11-29" || r.historyThroughWeek!==11 || r.targetGamesExcluded!==true ||
    generated>now || generated<=Math.max(...Object.values(practiceSchedule).map(Date.parse)) || !prose(r.reviewer) ||
    !Array.isArray(r.games) || r.games.length!==10) throw Error("Invalid practice slate");
  const seen=new Set<string>();
  for(const game of r.games) {
    fields(game,"eventId kickoff findings passReason");
    const start=instant(game.kickoff);
    if(!Object.prototype.hasOwnProperty.call(practiceSchedule,game.eventId) || start!==Date.parse(practiceSchedule[game.eventId]) || seen.has(game.eventId) ||
      !Array.isArray(game.findings) || game.findings.length>12 || (game.findings.length ? game.passReason!==undefined : !prose(game.passReason))) throw Error("Incomplete game review");
    seen.add(game.eventId);
    const ranks=new Set<number>(),contracts=new Set<string>();
    for(const f of game.findings) {
      fields(f,"playerId player team market angle grade support rank why caveat defense usage");
      const contract=f.playerId+"|"+f.market;
      if(!/^00-\d{7}$/.test(f.playerId) || !game.eventId.split("_").slice(2).includes(f.team) || !markets.includes(f.market) ||
        ![f.player,f.angle,f.why,f.caveat].every(prose) || !/\d/.test(f.why) || !["A+","A","A-","B+","B","B-","C"].includes(f.grade) ||
        !["Strong","Conditional"].includes(f.support) || !Number.isInteger(f.rank) || f.rank<1 || f.rank>12 || ranks.has(f.rank) || contracts.has(contract)) throw Error("Invalid practice angle");
      ranks.add(f.rank);contracts.add(contract);
      checkBlock(f.defense,start,generated); checkBlock(f.usage,start,generated);
    }
  }
  return r;
}
export function validateReplayAppend(previous:unknown[],next:unknown[],now=Date.now()) {
  if(previous.length && JSON.stringify(previous)!==JSON.stringify(next)) throw Error("Published practice replay is immutable");
  readReplay(next,now);
}
