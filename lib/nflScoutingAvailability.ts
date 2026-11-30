import {instant,type Finding} from "./nflEditorialFindings.ts";
import type {Observation} from "./nflPropObservations.ts";

type Subject = Pick<Finding,"eventId"|"playerId"|"kickoff">;
type Withdrawal = Subject & Pick<Finding,"date"|"team"|"player"> & {
  sport:"NFL"; status:"Out"; source:string; reviewedAt:string; playerProfile:string;
};
const key=(row:Subject)=>[row.eventId,instant(row.kickoff),row.playerId].join("|");

export function injuryReportUrl(eventId:string) {
  const match=/^(\d{4})_(\d{2})_[A-Z]{2,3}_[A-Z]{2,3}$/.exec(eventId);
  if(!match || +match[2]<1 || +match[2]>22) throw Error("Invalid NFL season/week");
  const week=+match[2];
  return "https://www.nfl.com/injuries/league/"+match[1]+"/"+(week<=18?"reg"+week:"post"+(week-18));
}

export function withdrawnSubjects(input:unknown,findings:Finding[],now=Date.now()) {
  if(!Array.isArray(input)) throw Error("Expected NFL withdrawal list");
  const hidden=new Set<string>();
  const fields="date eventId kickoff player playerId playerProfile reviewedAt source sport status team".split(" ");
  for(const r of input as Withdrawal[]) {
    if(!r || Object.keys(r).sort().join(" ")!==fields.join(" ")) throw Error("Invalid NFL withdrawal fields");
    const refs=findings.filter(f=>f.eventId===r.eventId && f.playerId===r.playerId);
    const reviewed=instant(r.reviewedAt);
    if(!refs.length || refs.some(f=>f.team!==r.team || f.date!==r.date || f.player!==r.player || f.kickoff!==r.kickoff) ||
      findings.some(f=>f.eventId===r.eventId && f.team===r.team && f.player===r.player && f.playerId!==r.playerId) ||
      r.sport!=="NFL" || r.status!=="Out" || r.source!==injuryReportUrl(r.eventId) ||
      !/^\/players\/[a-z0-9-]+\/$/.test(r.playerProfile) || reviewed>now || reviewed>=instant(r.kickoff) ||
      reviewed<Math.min(...refs.map(f=>instant(f.reviewedAt))) || hidden.has(key(r))) throw Error("Invalid NFL withdrawal identity or timing");
    hidden.add(key(r));
  }
  return hidden;
}

export function activeEditorial(findings:Finding[], observations:Observation[],hidden:Set<string>) {
  return {findings:findings.filter(f=>!hidden.has(key(f))),
    observations:observations.filter(o=>o.kind==="weather" || !hidden.has(key(o)))};
}
