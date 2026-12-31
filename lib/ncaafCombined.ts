// Dec. 19 Work replay, fixed fit (weeks 4–8). The fitted parameters are
// supplied server-side, not published in the source or client bundle.
import { probabilityPointEdge, qualifiesSpread, progressiveStatus, type SpreadEvidence } from "./ncaafProgressive";

export const NCAAF_COMBINED = "ncaaf-combined-spread-2026-12-19-v1";
export const NCAAF_COMBINED_HASH = "57778c59cca1499a3969cd87203b75db44cf0244f523d3444aa4979c48f968a9";
export const NCAAF_COMBINED_TOTAL_HASH = "34fcffd3c7f6011d662f2a27cb855dd99cf3f26af7e7d445265ea487c5536f01";
export const NCAAF_COMBINED_TOTAL = "ncaaf-combined-total-2026-12-19-v1";
const TOTAL_SIGMA = 15.35232074091899;
export const NCAAF_COMBINED_CUTOVER = "2026-12-19T18:05:00.000Z";
export const NCAAF_COMBINED_MATCHUP = ["rest","week_EPA","week_FEI","match_pass_explosive",
  "match_rush_explosive","match_turnover","drive_finish","expected_field","fitted_drive_points"] as const;
export const NCAAF_COMBINED_FEATURES = ["homeMargin","homeFav","lineSize","marketTotal","neutral","conference",
  "move","ticket","dollars","bets","handle","disparity","shift","rlm","gap","pace",
  ...NCAAF_COMBINED_MATCHUP] as const;

type Feature = typeof NCAAF_COMBINED_FEATURES[number];
export type CombinedModel = {intercept:number;terms:Record<Feature,[number,number,number]>};
const TOTAL_FLOW = new Set<Feature>(["move","ticket","dollars","bets","handle","disparity","shift","rlm"]);
export const TOTAL_MATCHUP_FEATURES = NCAAF_COMBINED_FEATURES.filter(k => !TOTAL_FLOW.has(k));
export const NCAAF_DUAL_TOTAL = "ncaaf-dual-total-2026-12-19-v1";
export const NCAAF_DUAL_TOTAL_HASH = "badf33ca7e0e4a6003dec2ff19ec31cccaa01abb7a1260580fde285179fd5c1e";
export const NCAAF_DUAL_TOTAL_CUTOVER = "2026-12-19T18:30:30.351Z";
type MatchupModel = {intercept:number;terms:Partial<CombinedModel["terms"]>};
export type CombinedModels = {spread:CombinedModel;total:CombinedModel;totalMatchup?:MatchupModel};
type TotalPrices = {high:number|null;low:number|null};
export type TotalGradeReceipt = ReturnType<typeof dualTotalReceipt>;

export type CombinedTotalReceipt = {policy:typeof NCAAF_COMBINED_TOTAL;hash:typeof NCAAF_COMBINED_TOTAL_HASH;overProbability:number;line:number;projection:number};
export type CombinedSpreadReceipt = {policy:typeof NCAAF_COMBINED; hash:typeof NCAAF_COMBINED_HASH; homeCover:number|null};

export function parseCombinedModel(raw: string): CombinedModel;
export function parseCombinedModel(raw: string, matchup: true): MatchupModel;
export function parseCombinedModel(raw: string, matchup = false): MatchupModel {
  const fields = matchup ? TOTAL_MATCHUP_FEATURES : NCAAF_COMBINED_FEATURES;
  const model=JSON.parse(raw);
  if (!Number.isFinite(model?.intercept) || !model.terms || Object.keys(model.terms).length!==fields.length
    || !fields.every(k => Array.isArray(model.terms[k]) && model.terms[k].length===3
      && model.terms[k].every(Number.isFinite) && model.terms[k][1]>0)) throw Error("Invalid fixed NCAAF confirmation model.");
  return model;
}

function flag(value: unknown): number {
  if (value===true || typeof value==="string" && /^true$/i.test(value)) return 1;
  if (value===false || typeof value==="string" && /^false$/i.test(value)) return 0;
  return NaN;
}

export function spreadConfirmationFeatures(base: Record<string,unknown>, margin: number, totalLine: number,
    evidence: SpreadEvidence, total?: {native:number; evidence:SpreadEvidence}): Record<Feature,number> | null {
  try {
    const proof=JSON.parse(String(base["Matchup Projection JSON"] || ""));
    const {first,last,count}=total?.evidence || evidence;
    if (!Number.isSafeInteger(count) || count<2 || !Number.isFinite(totalLine) || totalLine<=0
      || ![first,last].every(p=>Number.isFinite(p.line) && [p.betsPct,p.moneyPct].every(x=>Number.isFinite(x) && x!>=0 && x!<=100)))
      return null;
    const homeMargin=-evidence.last.line, move=total ? last.line-first.line : first.line-last.line;
    const ticket=last.betsPct!-first.betsPct!, dollars=last.moneyPct!-first.moneyPct!;
    const baseFeatures = {homeMargin,homeFav:Math.sign(homeMargin),lineSize:Math.abs(homeMargin),marketTotal:totalLine,
      neutral:flag(base["Neutral Site"]),conference:flag(base["Conference Game"]),move,ticket,dollars,
      bets:last.betsPct!-50,handle:last.moneyPct!-50,disparity:last.moneyPct!-last.betsPct!,shift:dollars-ticket,
      rlm:Math.sign(move)*Number((last.betsPct!-50)*move<0),gap:total ? total.native-totalLine : margin-homeMargin,pace:proof.expected_tempo};
    const x={...baseFeatures,...Object.fromEntries(NCAAF_COMBINED_MATCHUP.map(k=>[k,proof.inputs[total ? "total" : "margin"][k]]))} as Record<Feature,number>;
    return NCAAF_COMBINED_FEATURES.every(k=>Number.isFinite(x[k])) ? x : null;
  } catch { return null; }
}

export function combinedSpreadHomeCover(features: Record<Feature,number>, model: MatchupModel, fields: readonly Feature[] = NCAAF_COMBINED_FEATURES) {
  let z=model.intercept;
  for(const k of fields) {
    const [mean,sd,weight]=model.terms[k]!;
    z+=Math.max(-3,Math.min(3,(features[k]-mean)/sd))*weight;
  }
  return 1/(1+Math.exp(-z));
}
export function confirmationReceipt(features: Record<Feature,number>|null,model:CombinedModel): CombinedSpreadReceipt {
  return {policy:NCAAF_COMBINED,hash:NCAAF_COMBINED_HASH,homeCover:features ? combinedSpreadHomeCover(features,model) : null};
}
export function validConfirmationReceipt(x: any): x is CombinedSpreadReceipt {
  return Boolean(x && x.policy===NCAAF_COMBINED && x.hash===NCAAF_COMBINED_HASH &&
    (x.homeCover===null || typeof x.homeCover==="number" && x.homeCover>0 && x.homeCover<1));
}
export function totalProjectionReceipt(features: Record<Feature,number>|null,line:number,model:CombinedModel): CombinedTotalReceipt|null {
  if (!features) return null;
  const overProbability=combinedSpreadHomeCover(features,model);
  const projection=line+probabilityPointEdge(overProbability,TOTAL_SIGMA);
  return {policy:NCAAF_COMBINED_TOTAL,hash:NCAAF_COMBINED_TOTAL_HASH,overProbability,line,projection};
}

export function validTotalProjection(x:any): x is CombinedTotalReceipt {
  try {
    return Boolean(x && x.policy===NCAAF_COMBINED_TOTAL && x.hash===NCAAF_COMBINED_TOTAL_HASH &&
      x.overProbability>0 && x.overProbability<1 && Number.isFinite(x.line) && x.line>0 &&
      Number.isFinite(x.projection) && Math.abs(x.projection-x.line-probabilityPointEdge(x.overProbability,TOTAL_SIGMA))<1e-7);
  } catch {return false;}
}

export function dualTotalReceipt(lineTotal: CombinedTotalReceipt, matchupOver: number, prices: TotalPrices,
    final: boolean, tip: number, observed: number, locked: number, recovered = false) {
  const over = lineTotal.overProbability > .5;
  const model1 = over ? lineTotal.overProbability : 1-lineTotal.overProbability;
  const model2 = over ? matchupOver : 1-matchupOver;
  const odds = over ? prices.high : prices.low;
  const qualifies = qualifiesSpread(model1, odds) && qualifiesSpread(model2, odds);
  return {policy:NCAAF_DUAL_TOTAL, hash:NCAAF_DUAL_TOTAL_HASH, side: over ? "Over" : "Under", line:lineTotal.line,
    matchupOver, model1, model2, odds, status:progressiveStatus(final,tip,observed,locked,qualifies,recovered)};
}

export function validDualTotalReceipt(receipt:any, lineTotal:CombinedTotalReceipt, prices:TotalPrices,
    final:boolean, tip:number, observed:number, locked:number, recovered = false) {
  if (!receipt || locked < Date.parse(NCAAF_DUAL_TOTAL_CUTOVER) || typeof receipt.matchupOver!=="number"
    || !(receipt.matchupOver > 0 && receipt.matchupOver < 1)) return false;
  const rebuilt=dualTotalReceipt(lineTotal,receipt.matchupOver,prices,final,tip,observed,locked,recovered);
  return (Object.keys(rebuilt) as (keyof typeof rebuilt)[]).every(k=>rebuilt[k]===receipt[k]);
}
