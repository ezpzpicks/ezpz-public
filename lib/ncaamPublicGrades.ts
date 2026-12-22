import { isConferenceHybridDisplay, NCAAM_CONFERENCE_HYBRID_MODEL } from "./ncaamConferenceHybrid";
import { ncaamTrackingInputs, validNcaamTrackingForecast, ncaamTrackingDigest } from "./ncaamMarketTracking";
import { type NcaamTrackingActivation } from "./ncaamMarketTrackingPolicy";
import type { TursoRow } from "./tursoStore";

import { ncaamFlipGrade } from "./ncaamFlipGrade";
export const PUBLIC_GRADE_POLICY = "ncaam-public-same-line-flips-v2";
export type HybridMarketGrade = {market: "Spread" | "Total"; grade: "A" | "B"; pick: string; line: number; edge: number; baselineEdge:number; change:number};
export type HybridGradeCard = {
  policy: string; gameId: string; date: string; tipoff: string; away: string; home: string;
  awayId: string; homeId: string; recordId: string; baselineId: string; quoteAt: string; lockedAt: string;
  markets: HybridMarketGrade[];
};
export type PublishedHybridGrade = HybridGradeCard & {publishedAt: string};
type Forecast = Record<string, any>;
const minute = 60_000;
export function gradeWindow(tip: string) {
  const t = Date.parse(tip);
  return { earliestFinal: t - 20*minute, decision: t - 15*minute, deadline: t - 7*minute };
}
// Only the database seal gets more time. The exact market, baseline and
// ratings cutoff remains T−15, and older slates retain their original rules.
export function primaryGradeWindow(date: string, tip: string) {
  const { earliestFinal, decision, deadline } = gradeWindow(tip);
  const validDate = /^20\d{2}-\d{2}-\d{2}$/.test(date);
  const sealBy = !validDate || date < "2026-12-20" ? decision
    : date < "2026-12-22" ? decision + 3 * minute : deadline;
  return { earliestFinal, decision, sealBy };
}
export function hybridGradeCard(game: TursoRow, f: Forecast, base: Forecast | undefined, finals: TursoRow[],
  activation: NcaamTrackingActivation, now: number, effectiveAt: string): HybridGradeCard | null {
  const t = f.market_tracking, { deadline } = gradeWindow(game["Game Time"]);
  if (now > deadline || !base || !t || f.modelVersion !== NCAAM_CONFERENCE_HYBRID_MODEL || game.Status !== "STATUS_SCHEDULED"
    || game.Completed !== "FALSE" || game.Source !== "ESPN NCAAM schedule; ScoresAndOdds market lines"
    || !isConferenceHybridDisplay(f,game) || t.final_pregame !== true || t.status !== "applied"
    || t.source !== "ScoresAndOdds" || f.market?.source !== t.source || f.market.as_of !== t.decision_as_of
    || f.phase !== "pregame" || t.published_at !== f.lockedAt || f.inputDigest !== t.input_digest || !(Date.parse(f.lockedAt) >= Date.parse(effectiveAt))
    || !validNcaamTrackingForecast(f,base,activation,now)) return null;
  const key = game["Game Key"], url = `https://www.scoresandodds.com/ncaab/consensus-picks?date=${game.Date}`;
  if (key !== `${game.Date}|ncaam|${f.gameId}` || t.source_url !== url || f.market.source_url !== url
    || finals.length !== 4 || finals.some(r => Date.parse(r["Game Time"]) !== Date.parse(game["Game Time"])
      || ["Game ID","Game Key","Date","Away Team","Home Team","Away Team ID","Home Team ID"]
      .some(k => r[k] !== game[k]) || r["Frozen At"] !== t.decision_as_of || r["Snapshot Time ET"] !== t.decision_as_of
      || ["Current Bets %","Current Handle %"].some(k => !r[k]?.trim() || !(Number(r[k]) >= 0 && Number(r[k]) <= 100))
      || r["Updated At"] !== t.decision_as_of || r["Source URL"] !== url || r["Snapshot Status"] !== "FINAL_PREGAME")) return null;
  const sides = new Set(finals.map(r => r.Market + "|" + r.Selection));
  if (!["Spread|"+f.home_team,"Spread|"+f.away_team,"Total|Over","Total|Under"].every(k => sides.has(k))) return null;
  if (finals.some(r => {
    const spread = r.Market === "Spread";
    const line = spread ? (r.Selection === f.home_team ? f.market.home_spread : -f.market.home_spread) : f.market.total;
    return !r.Line?.trim() || Number(r.Line) !== line || (!spread && r.Side !== r.Selection);
  })) return null;
  try {
    const input = ncaamTrackingInputs(game,finals,now);
    if (!input?.finalPregame || Math.max(input.histories.Spread.length,input.histories.Total.length) < 2
      || ncaamTrackingDigest(input.histories) !== ncaamTrackingDigest(t.histories)
      || input.histories.Spread.at(-1)?.line !== f.market.home_spread || input.histories.Total.at(-1)?.line !== f.market.total) return null;
  } catch { return null; }
  const spread = -f.fair_home_spread + f.market.home_spread, total = f.total - f.market.total;
  if (spread !== f.home_spread_edge || total !== f.total_edge) return null;
  const markets: HybridMarketGrade[] = [];
  for (const market of ["Spread","Total"] as const) {
    const edge = market === "Spread" ? spread : total, baseline = market === "Spread" ? -base.fair_home_spread + f.market.home_spread : base.total - f.market.total;
    const grade = ncaamFlipGrade(market,baseline,edge,f.market.home_spread);
    if (grade) markets.push({market,...grade,edge, pick:market === "Spread" ? f.spread_pick : f.total_pick,
      line:market === "Spread" ? (edge > 0 ? f.market.home_spread : -f.market.home_spread) : f.market.total});
  }
  if (!markets.length) return null;
  return { policy:PUBLIC_GRADE_POLICY, gameId:f.gameId,date:game.Date,tipoff:game["Game Time"],away:f.away_team,home:f.home_team,
    awayId:game["Away Team ID"],homeId:game["Home Team ID"],recordId:f.recordId,baselineId:base.recordId,
    quoteAt:t.decision_as_of,lockedAt:f.lockedAt,markets };
}
