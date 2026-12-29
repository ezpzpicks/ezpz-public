import { earlyFinalEnabled } from "./pregameFinalWindow";
import { pendingGradeExpiry } from "./pendingGradeExpiry";
import spreadParameters from "../data/nfl_independent_spread_v1.json";
import totalParameters from "../data/nfl_independent_total_v1.json";
import { nflTrendTeamKey as team } from "./nflTrendIdentity";
import { nflKickoffIso } from "./footballWeeklyMarket";
import { projectionGameKey, projectionTime as clock, publicTrackedProjection } from "./marketProjectionTracking";
import { REVERSED_MARKET_FROM, REVERSED_MARKET_POLICY } from "./marketProjectionPolicy";

export const NFL_GRADE_POLICY = "nfl-full-game-original-plus-2x-v1";
export const NFL_GRADE_FROM = "2026-12-01T15:00:00.000Z";
const minute = 60000;
export function gradeWindow(tip: string) {
  const t = clock(tip);
  return { earliest: t - 21 * minute, decision: t - 15 * minute, deadline: t - 12 * minute };
}
// Astra's original decision and last publication deadline remain in force.
export function astraGradeWindow(tip: string) {
  const w = gradeWindow(tip), t = clock(tip);
  const prospective = earlyFinalEnabled(t - 30 * minute);
  return { ...w, earliest: prospective ? t - 30 * minute : w.earliest,
    publishEarliest: prospective ? t - 30 * minute : w.decision };
}
export type EvidenceRow = Record<string, any>;
const exact = (x: unknown): number => {
  if ((typeof x !== "number" && typeof x !== "string") || String(x).trim() === "" || !Number.isFinite(Number(x))) throw Error("Missing numeric evidence");
  return Number(x);
};
const close = (a: unknown,b: unknown,tolerance = 1e-8) => Math.abs(exact(a)-exact(b)) <= tolerance;
const clamp = (n: number,a: number,b: number) => Math.max(a,Math.min(n,b));
export function regression(p: typeof totalParameters.regression, features: EvidenceRow) {
  return p.intercept + p.names.reduce((sum,k,i) => sum + (exact(features[k])-p.mean[i])/p.scale[i]*p.coefficient[i],0);
}
export function treeTotal(features: EvidenceRow, line: number) {
  const p = totalParameters.tree, x=p.names.map(k=>exact(features[k]));
  let prediction = p.baseline;
  for (const tree of p.trees) {
    let i=0;
    while (!tree[i].leaf) {
      const n=tree[i];
      i=x[n.feature]<=n.threshold ? n.left : n.right;
    }
    prediction+=tree[i].value;
  }
  return clamp(line+prediction,25,75);
}

export type NflGradeMarket = {market:"Spread"|"Total"; grade:"A"|"B"; side:string; line:number; edge:number};
export function adjustedMarkets(margin:number,tree:number,reg:number,ds:number,dt:number,H:number,T:number,away:string,home:string) {
  const adjustedMargin=margin+2*ds, adjustedTree=tree+2*dt, adjustedRegression=reg+2*dt;
  if (![adjustedMargin,adjustedTree,adjustedRegression,H,T].every(Number.isFinite) || adjustedTree<=Math.abs(adjustedMargin)) throw Error("Invalid adjusted score");
  const markets:NflGradeMarket[]=[];
  const spread=adjustedMargin+H, total=adjustedTree-T;
  if (Math.abs(spread)>=3.5) markets.push({market:"Spread",grade:Math.abs(spread)>=7?"A":"B",side:spread>0?home:away,line:spread>0?H:-H,edge:spread});
  if (Math.abs(total)>=4 && Math.sign(total)===Math.sign(adjustedRegression-T)) markets.push({market:"Total",grade:Math.abs(total)>=7?"A":"B",side:total>0?"Over":"Under",line:T,edge:total});
  return {adjustedMargin,adjustedTree,adjustedRegression,markets};
}

export const etDate = (ms:number) => new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(ms);
const material=(r:EvidenceRow) => JSON.stringify([exact(r.line),exact(r.betsPct),exact(r.moneyPct),String(r.odds??"")]);
const sideKey=(r:EvidenceRow) => r.market+"|"+(r.market==="Spread"?team(r.selectionTeam||r.selection):r.side);
export function isPregame(r:EvidenceRow) {
  return !/final|progress|live|cancel|postpon|suspend|delay|half/i.test(String(r.Status||r["Game Status"]||""))
    && !/^(true|yes|1)$/i.test(String(r.Completed||"")) && ["Away Score","Home Score","Actual Away","Actual Home"].every(k=>String(r[k]??"").trim()==="");
}
function evaluatePacket(mode:"pending"|"final", native:EvidenceRow, board:EvidenceRow, forecast:EvidenceRow, publicSides:EvidenceRow[], weekly:EvidenceRow[], now:number) {
  // The store independently rebuilds the saved market forecast and its digest.
  try {
    const t=forecast.market_tracking, tip=forecast.tipoff, w=gradeWindow(tip), date=native.Date, a=native["Away Team"],h=native["Home Team"];
    const quote=clock(t.decision_as_of), published=clock(t.published_at), built=clock(native["Build At"]);
    const fbase=t.baseline, event=board["Game ID"];
    const pending=mode==="pending";
    const lastPublication=pending ? now : Math.min(w.decision,now);
    const inWindow=pending ? date===etDate(now) && now<w.deadline : now>=w.earliest && now<=w.deadline;
    if (!inWindow || !(w.decision>=Date.parse(NFL_GRADE_FROM)) || !/^\d+$/.test(event)
      || !isPregame(board) || !isPregame(native) || board.Completed!=="FALSE" || !a || !h || team(a)===team(h)
      || date!==board.Date || date!==etDate(clock(tip)) || clock(native["Game Time"])!==clock(tip)
      || nflKickoffIso(date,board["Game Time"])!==tip || team(board["Away Team"])!==team(a) || team(board["Home Team"])!==team(h)
      || native["Game ID"]!==[native.Season,native.Week,a,h].join("_") || native["Game ID"]!==forecast.gameId
      || native.Game.replace(" at "," @ ")!==a+" @ "+h || (native["Build Phase"]!=="pregame" && !(pending && native["Build Phase"]==="early"))
      || native["Build At"]!==board["Build At"] || fbase.original["Build At"]!==native["Build At"]
      || fbase.recordId!==projectionGameKey("NFL",date,a,h,tip)+"|"+built+"|"+native["Model Version"]
      || t.baseline_forecast_record_id!==fbase.recordId || t.baseline_model_version!==native["Model Version"]
      || forecast.spreadResult!=="PENDING" || forecast.totalResult!=="PENDING" || forecast.sport!=="NFL" || (forecast.phase!=="pregame" && !(pending && forecast.phase==="early")) || t.status!=="applied" || t.source!=="ScoresAndOdds"
      || t.adjustment_policy!==REVERSED_MARKET_POLICY || t.adjustment_policy_effective_at!==REVERSED_MARKET_FROM
      || !(built===clock(t.baseline_captured_at) && built<=quote && quote<=published && published<=lastPublication)
      || JSON.stringify(publicTrackedProjection(forecast).market_tracking)!==JSON.stringify(JSON.parse(board["Market Tracking JSON"]))) return null;
    const models=["Spread Model JSON","Total Model JSON"];
    if (models.some(k=>native[k]!==board[k] || native[k]!==fbase.original[k])) return null;
    const [s,v]=models.map(k=>JSON.parse(native[k]));
    const H=exact(native["Market Home Spread"]),T=exact(native["Market Total"]);
    if (s.ready!==true || v.ready!==true || s.version!==spreadParameters.version || v.version!==totalParameters.version
      || native["Model Version"]!==["nfl-v4.28-directional-variable-tiers-2026-10-08",s.version,v.version,"nfl-auto-rotowire-v1"].join("|")
      || s.parameter_hash!=="55318ee1f7f7129f0dfa1f20554f7d92992517710a722276cb1dd971e698aac7"
      || v.parameter_hash!=="6ed186d300b8927dfda227102f1d1c864fc23b89a02b29e5c356e043718e614e"
      || [s,v].some(c=>c.season!==Number(native.Season) || c.week!==Number(native.Week)
        || !/^\d{4}-\d{2}-\d{2}$/.test(c.input_cutoff) || c.input_cutoff>=date || c.features.market_margin!==-H
        || c.features.absolute_line!==Math.abs(H) || c.features.market_total_centered!==T-45)
      || !close(s.margin,clamp(-H+regression(spreadParameters,s.features),-31,31))
      || !close(v.tree_total,treeTotal(v.features,T)) || !close(v.regression_total,clamp(T+regression(totalParameters.regression,v.features),25,75))
      || !close(s.edge,s.margin+H) || !close(v.edge,v.tree_total-T) || !close(v.regression_edge,v.regression_total-T)
      || !close(native["Projected Margin"],s.margin,.051) || !close(native["Projected Total"],v.tree_total,.051)
      || exact(board["Market Home Spread"])!==H || exact(board["Market Total"])!==T) return null;
    const ds=t.original_spread_shadow,dt=t.original_total_shadow;
    for (const [k,sh,base,field] of [["spread",ds,s.margin,"Projected Margin"],["total",dt,v.tree_total,"Projected Total"]] as const) {
      if (base!==sh.baseline || !close(sh.projection,base+exact(sh.adjustment)) || t[k+"_adjustment"]!==-2*sh.adjustment
        || !close(board[field],base-2*sh.adjustment) || !close(t.market_models[k].projection,base-2*sh.adjustment)) return null;
    }
    if (s.margin!==t.baseline_margin || v.tree_total!==t.baseline_total || ds.home_line!==H || dt.line!==T) return null;
    const expected=new Map([["Spread|"+team(a),-H],["Spread|"+team(h),H],["Total|Over",T],["Total|Under",T]]);
    if (weekly.length!==4 || publicSides.length!==4 || new Set(weekly.map(sideKey)).size!==4 || new Set(publicSides.map(sideKey)).size!==4) return null;
    const fresh=clock(weekly[0].updatedAt), status=t.final_pregame?"FINAL_PREGAME":"LIVE";
    if (!(quote<=fresh && fresh<=lastPublication)) return null;
    if (pending ? now>=pendingGradeExpiry(clock(tip),fresh) : fresh<w.earliest) return null;
    const sides=[];
    for (const r of weekly) {
      const pub=publicSides.find(p=>sideKey(p)===sideKey(r));
      if (!pub || !expected.has(sideKey(r)) || pub.publicSplitSource!=="ScoresAndOdds" || material(pub)!==material(r)) return null;
      for (const x of [r,pub]) if (x.date!==date || team(x.awayTeam)!==team(a) || team(x.homeTeam)!==team(h) || clock(x.gameTime)!==clock(tip)
        || x.snapshotStatus!==status || clock(x.updatedAt)!==fresh || expected.get(sideKey(x))!==exact(x.line)
        || (x.market==="Spread"?team(x.selection)!==team(x.selectionTeam):x.selection!==x.side)
        || (t.final_pregame && (quote!==fresh || clock(x.frozenAt)!==quote))
        || (!t.final_pregame && x.frozenAt) || [x.moneyPct,x.betsPct].some(n=>exact(n)<0 || exact(n)>100)) return null;
      const history=(r.movementHistory||[]).filter((p:EvidenceRow)=>clock(p.snapshotTime)>=quote && clock(p.snapshotTime)<=fresh);
      if (fresh>quote && (!history.some((p:EvidenceRow)=>clock(p.snapshotTime)===quote) || !history.some((p:EvidenceRow)=>clock(p.snapshotTime)===fresh)
        || history.some((p:EvidenceRow)=>material(p)!==material(r)))) return null;
      sides.push({key:sideKey(r),material:material(r),observedAt:r.updatedAt,history});
    }
    const grade=adjustedMarkets(s.margin,v.tree_total,v.regression_total,ds.adjustment,dt.adjustment,H,T,a,h);
    return {policy:NFL_GRADE_POLICY,date,gameId:event,nativeId:native["Game ID"],tipoff:tip,away:a,home:h,kind:t.final_pregame?"Final pregame lock":"Pregame snapshot",
      recordId:forecast.recordId,baselineId:fbase.recordId,inputDigest:t.input_digest,quoteAt:t.decision_as_of,confirmedAt:new Date(fresh).toISOString(),
      forecastAt:t.published_at,builtAt:native["Build At"],spreadAdjustment:ds.adjustment,totalAdjustment:dt.adjustment,
      margin:s.margin,tree:v.tree_total,regression:v.regression_total,homeLine:H,totalLine:T,sides,...grade};
  } catch { return null; }
}
type PacketInputs = [native:EvidenceRow, board:EvidenceRow, forecast:EvidenceRow, publicSides:EvidenceRow[], weekly:EvidenceRow[], now:number];
export const gradePacket = (...inputs:PacketInputs) => evaluatePacket("final",...inputs);
export const pendingNflPacket = (...inputs:PacketInputs) => evaluatePacket("pending",...inputs);
export type NflGradePacket = NonNullable<ReturnType<typeof gradePacket>>;
