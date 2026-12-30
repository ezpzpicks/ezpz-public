import {rankLocked,rankPending} from "./ncaamConfidenceRank.mjs";
import type { ConfidenceRank } from "./confidenceTiers";

// Work's tier overlay starts with the current NCAAM model's actual Dec. 20
// launch. It is a derived display field, never a new lock or a new grade.
// Call only after the existing saved receipt and fixture validators succeed.
export const NCAAM_CONFIDENCE_FROM = "2026-12-20";
type Fixture = Record<string,string>;
type Receipt = {date:string;gameId:string;confidenceTier?:ConfidenceRank};
export function ncaamConfidenceRank<T extends Receipt>(receipt:T,fixture:Fixture|undefined):ConfidenceRank|undefined {
  if (!fixture || receipt.date < NCAAM_CONFIDENCE_FROM) return;
  return rankLocked(receipt,fixture) ?? undefined;
}

export function withNcaamConfidenceRank<T extends Receipt>(receipt:T,fixtures:Fixture[]):T & {confidenceTier?:ConfidenceRank} {
  const matches=fixtures.filter(f=>f.Date===receipt.date && f["Game ID"]===receipt.gameId);
  const confidenceTier=matches.length===1 ? ncaamConfidenceRank(receipt,matches[0]) : undefined;
  return confidenceTier ? {...receipt,confidenceTier} : {...receipt,confidenceTier:undefined};
}

// Only the projections response uses this distinct provisional field. Records,
// Work receipts and Graded Plays continue to use verified locked ranks alone.
export function withNcaamProjectionRanks<T extends Receipt>(receipt:T,fixtures:Fixture[],now:number):T & {confidenceTier?:ConfidenceRank;pendingConfidenceTier?:ConfidenceRank} {
  const matches=fixtures.filter(f=>f.Date===receipt.date && f["Game ID"]===receipt.gameId);
  const ranked=withNcaamConfidenceRank(receipt,fixtures);
  const pendingConfidenceTier=matches.length===1 ? rankPending(receipt,matches[0],now) ?? undefined : undefined;
  return {...ranked,pendingConfidenceTier};
}
