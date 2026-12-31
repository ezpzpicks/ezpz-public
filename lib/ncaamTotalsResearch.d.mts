export const VERSION: 'ncaam-totals-1.0.0';
export type Id=number|string;
export interface Fixture { id:Id; home_id:Id; away_id:Id; neutral:boolean; }
export interface VenueFinal extends Fixture { tip:string; result_at:string; residual:number; }
export interface Pregame extends Fixture {
  A:number; B:number; C:number; v:number; base_total:number; t_raw:number;
  o_money:number; o_bets:number; tip:string; frozen:string; cut:string;
  a_time:string; b_time:string; base_at:string; ratings_at:string;
}
export type Grade='Pass'|'B−'|'B'|'B+'|'A−'|'A'|'A+';
export interface TotalDecision {
  id:Id; version:typeof VERSION; line:number; projected_total:number; raw_edge:number; edge:number;
  p_over:number; prob:number; support:number; agrees:boolean; lean:'Over'|'Under'|'Even';
  pick:'Over'|'Under'|'Pass'; grade:Grade; status:'pass'|'watch'|'track'; reason:string; liveEligible:false;
}
export interface VerifiedMarket {
  verified:true; recovered?:true; history:ReadonlyArray<{snapshotTime:string;line:number;moneyPct?:number|null;betsPct?:number|null}>;
  quoteAt:string; tip:string; baseAt:string; ratingsAt:string; raw:number; baseTotal:number;
  venueTotal:number; id:Id; homeId:Id; awayId:Id; neutral:boolean;
}
export function grade(p:number):Grade;
export function venueFor(g:Fixture & {frozen:string}, finals:ReadonlyArray<VenueFinal>):number;
export interface TotalWeights { beta:number[]; market:number[]; shift:number; sigma:number; }
export function createTotalsScorer(weights:TotalWeights):{ score(g:Pregame):TotalDecision; fromVerified(input:VerifiedMarket):{data:Pregame;decision:TotalDecision} };
