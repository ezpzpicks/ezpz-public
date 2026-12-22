/**
 * EZPZ NBA combined spread grading, fixed after 2026-12-20 ET.
 * Call only on the one side returned by the existing selection step. Pass null
 * for no selection. Status capture, pricing, quote timing, selector priority,
 * totals and settlement remain with the caller. No I/O and no auto-refit.
 */
export const NBA_COMBINED_SPREAD_POLICY = "nba-combined-spread-grade-v2" as const;
export const NBA_COMBINED_SPREAD_MIN = 0.55;
const B = { base: 0.5787965091, role: 0.2590996082, availability: 0.0572965210, margin: 0.1287089663 } as const;
type SelectedSide = Readonly<{
  verified: boolean; // upstream validation for this branch, selection and frozen quote
  direction: 1 | -1; // home +1, away -1
  homeHandicap: number; // signed, e.g. -7.5 for the home favorite
  odds: number; // selected side only, after the existing two-sided quote check
  priceSource: "DraftKings" | "assumed"; // assumed means the explicit -110 fallback
}>;
export type CombinedSpreadSelection = SelectedSide & (
  | Readonly<{branch:"Availability"; pendingAdjNet:number; clearedAdjNet:number}> // home minus away
  | Readonly<{branch:"Margin"; projectedHomeMargin:number}> // home minus away
);
const clamp = (x:number, lo:number, hi:number) => Math.max(lo, Math.min(hi,x));
const validOdds = (odds:number) => Number.isInteger(odds) && Math.abs(odds)>=100 && Math.abs(odds)<=200;
const breakEven = (odds:number) => (odds < 0 ? -odds : 100) / (100 + Math.abs(odds));

/** Use full precision. A tie at break-even never earns a grade. */
export function passesCombinedGrade(probability:number, odds:number):boolean {
  return Number.isFinite(probability) && probability>=NBA_COMBINED_SPREAD_MIN && probability<=1
    && validOdds(odds) && probability>breakEven(odds);
}
const empty = (status:"Pass"|"Invalid", reason:string) => ({
  policy:NBA_COMBINED_SPREAD_POLICY, status, reason, grade:null, probability:null,
  logit:null, breakEven:null, direction:null, line:null
} as const);

/** Shared margin logit, also usable as a display-only extrapolation below the selection gate. */
function marginLogit(gap: number, line: number) {
  const strength=Math.min(2,gap/6), role=clamp(line/3,-1,1);
  const logit=(B.base+B.role*role)*Math.min(strength,1)+B.margin*Math.max(0,strength-1);
  return {strength,role,logit};
}

export type CombinedMarginPreview = {
  direction: 1 | -1; line: number; edge: number; probability: number;
  qualificationScore: number; quoteAt: string;
};

/** Not a selection or a grade. The fitted margin formula is extrapolated to
 * an otherwise valid full-line lean that failed the 75%-line selection gate. */
export function combinedMarginPreview(margin: number, homeHandicap: number, quoteAt: string): CombinedMarginPreview | null {
  if (![margin,homeHandicap].every(Number.isFinite) || Math.abs(margin)>60 || !homeHandicap || Math.abs(homeHandicap)>38
      || !Number.isFinite(Date.parse(quoteAt))) return null;
  const signedGap=margin+homeHandicap;
  const direction:1|-1=signedGap>=0?1:-1;
  const qualificationScore=direction*(margin+0.75*homeHandicap);
  // Called only for genuine Pass; independently preserve the selection gate.
  if (signedGap!==0 && qualificationScore>=6) return null;
  const line=direction*homeHandicap, edge=Math.abs(signedGap);
  const {logit}=marginLogit(edge,line);
  return {direction,line,edge,probability:1/(1+Math.exp(-logit)),qualificationScore,quoteAt};
}

export function gradeCombinedSpread(s: CombinedSpreadSelection | null) {
  if (s===null) return empty("Pass","No spread selected");
  if (!s || s.verified!==true) return empty("Invalid","Unverified selection or quote");
  const d=s.direction, h=s.homeHandicap, odds=s.odds;
  if ((d!==1 && d!==-1) || !Number.isFinite(h) || h===0 || Math.abs(h)>38)
    return empty("Invalid","Bad side or handicap");
  if (!validOdds(odds) || (s.priceSource!=="assumed" && s.priceSource!=="DraftKings")
      || (s.priceSource==="assumed" && odds!==-110)) return empty("Invalid","Invalid price or basis");
  const line=d*h;
  let logit:number, strength:number, role:number;
  if (s.branch==="Availability") {
    if (!Number.isFinite(s.pendingAdjNet) || !Number.isFinite(s.clearedAdjNet))
      return empty("Invalid","Missing adjusted net minutes");
    const minutes=Math.min(d*s.pendingAdjNet,d*s.clearedAdjNet);
    if (minutes<20) return empty("Invalid","Inconsistent availability selection");
    strength=Math.min(2,minutes/20);
    role=0;
    logit=B.base+B.availability*(strength-1);
  } else if (s.branch==="Margin") {
    if (!Number.isFinite(s.projectedHomeMargin)) return empty("Invalid","Missing team forecast");
    const gap=d*(s.projectedHomeMargin+h);
    if (gap<=0 || d*(s.projectedHomeMargin+0.75*h)<6)
      return empty("Invalid","Inconsistent margin selection");
    ({strength,role,logit}=marginLogit(gap,line));
  } else return empty("Invalid","Unknown branch");
  const probability=1/(1+Math.exp(-logit));
  const primary=passesCombinedGrade(probability,odds);
  return {
    policy:NBA_COMBINED_SPREAD_POLICY, status:primary?"Graded Play":"Ungraded",
    grade:primary?"Primary":null, branch:s.branch, direction:d, line, odds, priceSource:s.priceSource,
    logit, probability, breakEven:breakEven(odds), strength, role,
    reason:primary?"Qualified":probability<NBA_COMBINED_SPREAD_MIN?"Below 55%":"Price fails break-even"
  } as const;
}
