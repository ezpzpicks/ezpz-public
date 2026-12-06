import { ncaamFlipGrade } from "./ncaamFlipGrade";
import { workloadExpiry } from "./nbaConditionalWorkload";
import { pendingGradeExpiry } from "./pendingGradeExpiry";
import { NCAAM_CONFERENCE_HYBRID_MODEL, isConferenceHybridDisplay } from "./ncaamConferenceHybrid";
import { ncaamTrackingInputs, materialNcaamHistory } from "./ncaamMarketTracking";
import { gradeWindow, PUBLIC_GRADE_POLICY } from "./ncaamPublicGrades";
import { nbaGradeTier, type NbaGradeMarket } from "./nbaPublicGrades";
import { projectionTrackingInputs, projectionTime } from "./marketProjectionTracking";
import { trackingModelVersion } from "./marketProjectionPolicy";
import { normalMarketDisplay } from "./normalMarketDisplay";
import { nbaDate, NBA_MARKET_POLICY } from "./nbaMarketCore";
import { NCAAM_MARKET_POLICY } from "./ncaamMarketCore";
import type { MarketPoint } from "./ncaamMarketFlow";
import type { TursoRow } from "./tursoStore";

type Sport = "NBA" | "NCAAM";
type Forecast = Record<string, any>;
export type PendingBasketballGrade = { policy?:string; gameId:string; away:string; home:string; tipoff:string;
  quoteAt:string; lockedAt:string; expiresAt:number; displayUntil?:number; workloadNote?:string; markets:(NbaGradeMarket & {change?:number; baselineEdge?:number})[] };
const material = (points:MarketPoint[]) => JSON.stringify(materialNcaamHistory(points).map(p => [p.snapshotTime,p.line,p.betsPct,p.moneyPct]));
function pendingCard(sport:Sport, date:string, game:TursoRow, quartet:TursoRow[], f:Forecast, native:Forecast, now:number): PendingBasketballGrade | null {
  const t = f.market_tracking, market = f.market, gid = game["Game ID"], tip = projectionTime(game["Game Time"]);
  const url = `https://www.scoresandodds.com/${sport === "NBA" ? "nba" : "ncaab"}/consensus-picks?date=${date}`;
  if (!t || !market || !native || game.Date !== date || game["Game Key"] !== `${date}|${sport.toLowerCase()}|${gid}`
    || game.Source !== `ESPN ${sport} schedule; ScoresAndOdds market lines` || game.Status !== "STATUS_SCHEDULED" || game.Completed !== "FALSE"
    || !game["Home Team ID"] || !game["Away Team ID"] || game["Home Team ID"] === game["Away Team ID"]
    || f.home_team !== game["Home Team"] || f.away_team !== game["Away Team"] || projectionTime(f.tipoff) !== tip || nbaDate(tip) !== date
    || t.status !== "applied" || t.source !== "ScoresAndOdds" || market.source !== t.source
    || projectionTime(market.as_of) !== projectionTime(t.decision_as_of) || projectionTime(f.lockedAt) !== projectionTime(t.published_at)
    || !(projectionTime(t.decision_as_of) <= projectionTime(f.lockedAt) && projectionTime(f.lockedAt) <= now)
    || native.gameId !== gid || native.home_team !== f.home_team || native.away_team !== f.away_team || projectionTime(native.tipoff) !== tip
    || native.modelVersion !== t.baseline_model_version || projectionTime(native.lockedAt) !== projectionTime(t.baseline_captured_at)
    || ![native.total,native.fair_home_spread,t.baseline_total,t.baseline_margin].every(Number.isFinite)
    || Math.abs(native.total-t.baseline_total)>1e-7 || Math.abs(native.fair_home_spread+t.baseline_margin)>1e-7) return null;
  const current = quartet[0], observed = projectionTime(current?.["Updated At"]);
  const expiresAt = Math.min(pendingGradeExpiry(tip,observed), workloadExpiry(native) ?? Infinity);
  // A delayed receipt can be displayed as the last check. The fresh grade feed
  // still expires on its original clock, and the final decision deadline is hard.
  const displayUntil = sport === "NCAAM" ? gradeWindow(game["Game Time"]).deadline : expiresAt;
  const frozen = current?.["Snapshot Status"] === "FINAL_PREGAME";
  if (!(observed >= projectionTime(t.decision_as_of) && observed <= now && now < displayUntil && projectionTime(f.lockedAt) < expiresAt)
    || frozen !== t.final_pregame || quartet.length !== 4
    || !["LIVE","LIVE_PREGAME","FINAL_PREGAME"].includes(current["Snapshot Status"])
    || quartet.some(r => ["Game Key","Date","Away Team","Home Team","Away Team ID","Home Team ID"].some(k => r[k] !== game[k])
      || projectionTime(r["Game Time"]) !== tip || r.Source !== t.source || r["Source URL"] !== url
      || r["Market Policy"] !== (sport === "NBA" ? NBA_MARKET_POLICY : NCAAM_MARKET_POLICY)
      || r["Snapshot Status"] !== current["Snapshot Status"] || projectionTime(r["Updated At"]) !== observed
      || (frozen ? projectionTime(r["Frozen At"]) !== observed : Boolean(r["Frozen At"]))
      || ["Line","Current Bets %","Current Handle %"].some(k => !r[k]?.trim() || !Number.isFinite(Number(r[k])))
      || ["Current Bets %","Current Handle %"].some(k => Number(r[k]) < 0 || Number(r[k]) > 100)
      || (sport === "NBA" && ["0","100"].includes(r["Current Bets %"]) && r["Current Bets %"] === r["Current Handle %"]))) return null;
  const lines = new Map([["Spread|"+f.home_team,market.home_spread],["Spread|"+f.away_team,-market.home_spread],
    ["Total|Over",market.total],["Total|Under",market.total]]);
  for (const r of quartet) {
    const key = r.Market+"|"+r.Selection;
    if (lines.get(key) !== Number(r.Line) || (r.Market === "Total" && r.Side !== r.Selection)) return null;
    lines.delete(key);
  }
  const inputs = sport === "NBA" ? projectionTrackingInputs(t.baseline,quartet,now) : ncaamTrackingInputs(game,quartet,Math.max(observed,projectionTime(f.lockedAt)));
  if (!inputs || (["Spread","Total"] as const).some(m =>
    material(inputs.histories[m]) !== material(t.histories[m]))) return null;
  let spread = f.home_spread_edge, total = f.total_edge, spreadPick = f.spread_pick, totalPick = f.total_pick;
  if (sport === "NBA") {
    if (f.modelVersion !== trackingModelVersion("NBA",true)) return null;
    const v = normalMarketDisplay(t,sport,tip,projectionTime(f.lockedAt),f.away_team,f.home_team,market.home_spread,market.total,
      -f.fair_home_spread,f.total,f.home_score,f.away_score);
    if (!v) return null;
    spread=v.edge; total=v.totalEdge; spreadPick=v.spreadPick; totalPick=v.totalPick;
  } else if (f.modelVersion !== NCAAM_CONFERENCE_HYBRID_MODEL || !isConferenceHybridDisplay(f,game)
    || t.source_url !== url || market.source_url !== url || spread !== -f.fair_home_spread+market.home_spread || total !== f.total-market.total) return null;
  const markets:(NbaGradeMarket & {change?:number; baselineEdge?:number})[] = [];
  for (const name of ["Spread","Total"] as const) {
    const edge = name === "Spread" ? spread : total, flip = sport === "NCAAM" ? ncaamFlipGrade(name,name === "Spread" ? -native.fair_home_spread + market.home_spread : native.total - market.total,edge,market.home_spread) : null;
    const grade = sport === "NBA" ? nbaGradeTier(name,edge) : flip?.grade;
    if (grade) markets.push({market:name,...flip,grade,edge,pick:name === "Spread" ? spreadPick : totalPick,
      line:name === "Spread" ? (edge>0 ? market.home_spread : -market.home_spread) : market.total});
  }
  return markets.length ? {gameId:gid,away:f.away_team,home:f.home_team,tipoff:f.tipoff,quoteAt:current["Updated At"],lockedAt:f.lockedAt,expiresAt,markets,
    ...(sport === "NCAAM" ? {displayUntil,policy:PUBLIC_GRADE_POLICY} : {}),
    ...(workloadExpiry(native) !== undefined ? {workloadNote:native.scenario} : {})} : null;
}

// Call only with the existing validated, full server-side forecast bundle, before
// the public projection serializer strips its frozen histories and baseline.
export function pendingBasketballGrades(sport:Sport,date:string,games:TursoRow[],splits:TursoRow[],forecasts:Forecast[],
  baselines:Forecast[],published:{gameId:string}[],now=Date.now(),effectiveAt?:string):PendingBasketballGrade[] {
  if (date !== nbaDate(now)) return [];
  const cards:PendingBasketballGrade[] = [];
  for (const game of games) {
    const id=game["Game ID"];
    if (published.some(p=>p.gameId===id) || games.filter(g=>g["Game ID"]===id).length!==1) continue;
    const same=forecasts.filter(f=>f.gameId===id).sort((a,b)=>projectionTime(b.lockedAt)-projectionTime(a.lockedAt));
    const f=same[0];
    if (sport === "NCAAM" && !(projectionTime(f?.lockedAt) >= Date.parse(effectiveAt || ""))) continue;
    if (!f?.market_tracking || (same[1] && projectionTime(same[1].lockedAt)===projectionTime(f.lockedAt))) continue;
    const bases=baselines.filter(b=>b.recordId===f.market_tracking.baseline_forecast_record_id);
    if (bases.length!==1) continue;
    try {
      const card=pendingCard(sport,date,game,splits.filter(r=>r["Game ID"]===id),f,bases[0],now);
      if (card) cards.push(card);
    } catch { /* Partial or conflicting evidence has no provisional grade. */ }
  }
  return cards.sort((a,b)=>projectionTime(a.tipoff)-projectionTime(b.tipoff)||a.gameId.localeCompare(b.gameId));
}
