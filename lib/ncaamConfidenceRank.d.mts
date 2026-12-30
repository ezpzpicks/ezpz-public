import type { ConfidenceRank } from "./confidenceTiers";
export function tierFor(p:number,market:"S"|"T"):Omit<ConfidenceRank,"id"|"market"|"line"|"side"|"letter">|null;
export function rankLocked(receipt:unknown,fixture:unknown):ConfidenceRank|null;
export function rankPending(receipt:unknown,fixture:unknown,now:number):ConfidenceRank|null;
export function compareRank(a:ConfidenceRank,b:ConfidenceRank):number;
