import {instant} from "./nflEditorialFindings.ts";

type Contract = {eventId:string; playerId:string; market:string};
type Finding = Contract & {date:string; tip?:string; kickoff?:string};
type Quote = Contract & {book:string; receipt:string; status:string; threshold?:number; designation:string; observedAt:string; capturedAt?:string; source:string};
export type LineReview = Contract & {
  date:string; action:"pass"|"reactivate"; book:string; previousReceipt:string; currentReceipt:string;
  reviewer:string; reviewedAt:string; reason:string;
};
const fields = "eventId playerId market date action book previousReceipt currentReceipt reviewer reviewedAt reason".split(" ");
export const contractKey = (r:Contract) => JSON.stringify([r.eventId,r.playerId,r.market]);

// Receipts reference the immutable quote rows, including thresholds, source, capture/review clocks and classification.
export function heldContracts(input:unknown, findings:Finding[], quotes:Quote[], previousCount?:number, now=Date.now()) {
  if (!Array.isArray(input)) throw Error("Expected a line review ledger");
  const held = new Set<string>();
  const last = new Map<string,LineReview>();
  for (const [i,r] of (input as LineReview[]).entries()) {
    if (!r || Object.keys(r).length!==fields.length || fields.some(k=>{
      const v=r[k as keyof LineReview]; return typeof v!=="string" || !v.trim() || v!==v.trim() || v.length>500;
    })) throw Error("Invalid line review fields");
    const key=contractKey(r);
    const f=findings.find(f=>contractKey(f)===key && f.date===r.date);
    if (!f) throw Error("Missing exact scouting finding");
    const start=instant(f.tip??f.kickoff!), time=instant(r.reviewedAt);
    const adding=previousCount!==undefined && i>=previousCount;
    if (time>now || time>=start || adding && now>=start) throw Error("Line review frozen");
    const series=quotes.filter(q=>contractKey(q)===key && q.book===r.book && q.designation==="main")
      .sort((a,b)=>instant(a.observedAt)-instant(b.observedAt));
    const index=series.findIndex(q=>q.receipt===r.currentReceipt);
    const before=series[index-1], current=series[index];
    if (adding && index!==series.length-1) throw Error("Superseded quote");
    if (!before || !current || before.receipt!==r.previousReceipt || current.receipt!==r.currentReceipt ||
      ![before,current].every(q=>["verified-main","reported-main"].includes(q.status) && Number.isFinite(q.threshold)) ||
      before.threshold===current.threshold || !current.capturedAt || instant(current.capturedAt)<=instant(before.capturedAt??before.observedAt) ||
      instant(current.capturedAt)>instant(current.observedAt) || instant(current.observedAt)>time) throw Error("Expected a fresh changed same-book pair");
    const prior=last.get(key);
    if (prior && (instant(prior.reviewedAt)>=time || prior.currentReceipt===current.receipt || prior.book!==r.book || instant(current.capturedAt)<=instant(prior.reviewedAt))) throw Error("Expected a later independent same-book review");
    if (r.action==="pass" && !held.has(key)) held.add(key);
    else if (r.action==="reactivate" && held.has(key)) held.delete(key);
    else throw Error("Invalid editorial action transition");
    last.set(key,r);
  }
  return held;
}
