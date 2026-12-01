import { normalMarketDisplay } from "./normalMarketDisplay";
import { verifiedMarketProjections, projectionDigest } from "./marketProjectionStore";
import { projectionTrackingInputs, projectionTime } from "./marketProjectionTracking";
import { trackingModelVersion, type MarketProjectionActivation } from "./marketProjectionPolicy";
import { lineupFromRotoWireReport } from "./nbaLineupsCore";
import type { TursoRow } from "./tursoStore";

export const NBA_PUBLIC_GRADE_POLICY = "nba-public-normal-2x-grades-v1";
export const NBA_PUBLIC_GRADE_DATASET = "nba_public_normal_grades_v1";
export type NbaGradeMarket = { market: "Spread" | "Total"; grade: "A" | "B"; pick: string; line: number; edge: number };
export type NbaGradeCard = { policy: string; activatedAt: string; gameId: string; date: string; tipoff: string;
  away: string; home: string; awayId: string; homeId: string; recordId: string; baselineId: string;
  quoteAt: string; lockedAt: string; evidenceDigest: string; markets: NbaGradeMarket[] };
export type PublishedNbaGrade = NbaGradeCard & { publishedAt: string };
export const nbaGradeWindow = (tip: string) => ({ seal: Date.parse(tip)-20*60000, decision: Date.parse(tip)-15*60000, deadline: Date.parse(tip)-12*60000 });
export function nbaGradeTier(market: "Spread" | "Total", edge: number): "A" | "B" | null {
  const n = Math.abs(edge), [a,b] = market === "Spread" ? [6,4] : [7,5];
  return !Number.isFinite(n) ? null : n >= a ? "A" : n >= b ? "B" : null;
}
type Forecast = Record<string, any>;
export type NbaGradeEvidence = { forecast: Forecast; native: Forecast; nativeJson: string; quartet: TursoRow[]; trackingActivation: MarketProjectionActivation };
const close = (a: number,b: number) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= 1e-7;
export function nbaGradeIdentity(game: TursoRow, card: NbaGradeCard) {
  return game.Date === card.date && game["Game ID"] === card.gameId && game["Game Key"] === `${card.date}|nba|${card.gameId}`
    && projectionTime(game["Game Time"]) === projectionTime(card.tipoff) && game["Away Team"] === card.away && game["Home Team"] === card.home
    && game["Away Team ID"] === card.awayId && game["Home Team ID"] === card.homeId;
}
/** Only exact, committed inputs are accepted. No live fetch, recomputation from a newer lineup, or native grade gate. */
export function nbaGradeCard(game: TursoRow, evidence: NbaGradeEvidence, activatedAt: string, now: number): NbaGradeCard | null {
  try {
    if (projectionDigest(JSON.parse(evidence.nativeJson)) !== projectionDigest(evidence.native)) return null;
    const {forecast:f,native:n,quartet,trackingActivation} = evidence, t = f.market_tracking, base = t.baseline, s = n.selected;
    const clock = projectionTime, tip = clock(game["Game Time"]), w = nbaGradeWindow(game["Game Time"]), quote = clock(t.decision_as_of);
    if (trackingActivation.sport !== "NBA" || !verifiedMarketProjections([f],trackingActivation,now).length
      || f.modelVersion !== trackingModelVersion("NBA",true) || t.status !== "applied" || f.phase !== "pregame"
      || game.Source !== "ESPN NBA schedule; ScoresAndOdds market lines" || game.Status !== "STATUS_SCHEDULED" || game.Completed !== "FALSE"
      || !(now >= w.seal && now <= w.decision && clock(activatedAt) <= clock(f.lockedAt) && clock(f.lockedAt) <= now
        && quote >= w.seal && quote <= clock(f.lockedAt) && now-quote <= 5*60000 && clock(base.lockedAt) <= quote)
      || n.schema !== "nba-prospective-lock-v1" || !/^[a-f0-9]{64}$/.test(n.record_sha256 || "")
      || !/^nba-v0\.5-market-grades-2026-10-22\+nba-auto-rotowire-html-v1-(early|pregame)$/.test(n.model_version || "")
      || n.record_id !== base.recordId || n.game_id !== f.gameId || n.model_version !== base.modelVersion
      || clock(n.locked_at) !== clock(base.lockedAt) || clock(n.tipoff) !== tip || n.research_only !== true || n.eligible_for_posting !== false) return null;
    const context = n.inputs?.context, provenance = n.inputs?.availability_provenance, verified = n.verification;
    const lineup = lineupFromRotoWireReport({gameId:f.gameId,date:game.Date,tipoff:f.tipoff,away:f.away_team,home:f.home_team},provenance?.report);
    if (!lineup || provenance.mode !== "rotowire_html" || provenance.injury_verified !== true || n.inputs?.is_demo
      || !n.inputs?.live_provenance || n.inputs.live_provenance.conflicts?.length
      || context?.game_id !== f.gameId || clock(context.tipoff) !== tip || clock(context.as_of) !== clock(n.cutoff)
      || !(clock(lineup.observedAt) <= clock(n.cutoff) && clock(n.locked_at)-clock(lineup.observedAt) <= 3600000 && clock(n.cutoff) <= clock(n.locked_at) && clock(n.locked_at)-clock(n.cutoff) <= 3600000)
      || verified?.game_id !== f.gameId || verified.status !== "STATUS_SCHEDULED" || verified.state !== "pre" || verified.completed !== false
      || verified.time_valid !== true || verified.period !== 0 || clock(verified.tipoff) !== tip || !(clock(verified.source?.observed_at) <= clock(n.locked_at)
        && clock(n.locked_at)-clock(verified.source?.observed_at) <= 120000)
      || !close(s.total,base.total) || !close(s.fair_home_spread,base.fair_home_spread)
      || !close(s.baseline_home_margin+s.lineup_margin_change,-base.fair_home_spread) || !close(s.baseline_total+s.lineup_total_change,base.total)
      || s.availability_mode !== "rotowire_html" || clock(s.availability_as_of) !== clock(lineup.observedAt) || clock(s.as_of) !== clock(n.cutoff)) return null;
    for (const [side,team,id] of [["away",f.away_team,game["Away Team ID"]],["home",f.home_team,game["Home Team ID"]]]) {
      if (!id || verified[side]?.name !== team || String(verified[side]?.espn_team_id) !== id || s[`${side}_team`] !== team) return null;
    }
    const live = n.inputs.live_provenance;
    if (live.game?.game_id !== f.gameId || clock(live.game.tipoff) !== tip || !Array.isArray(n.inputs.scenarios)) return null;
    const known = new Set<string>();
    for (const side of ["away","home"]) {
      const roster=live.rosters?.[side], identity=live.identity?.[side], recent=live.recent?.[side];
      if (!roster?.source || !identity || !Array.isArray(recent?.games)
        || !(clock(roster.source.observed_at) <= clock(n.cutoff) && clock(roster.source.feed_as_of || roster.source.observed_at) <= clock(n.cutoff) && clock(n.locked_at)-clock(roster.source.feed_as_of || roster.source.observed_at) <= 86400000)) return null;
      const ids = Object.values(identity) as string[];
      if (!ids.length || ids.some(id=>known.has(id))) return null;
      ids.forEach(id=>known.add(id));
      if (n.inputs.scenarios.some((scenario: any)=>!Array.isArray(scenario[side]?.players)
        || scenario[side].players.some((player: any)=>player.minutes>0 && !ids.includes(player.player_id)))
        || recent.games.some((r: any)=>!(clock(r.game?.tipoff)<clock(n.cutoff) && clock(r.game?.source?.observed_at)<=clock(n.cutoff)))) return null;
    }
    // Reconcile every saved native field used by the overlay, not today's fallback projection.
    for (const [key,value] of Object.entries(s)) {
      if (!["away_rotation","home_rotation","flags"].includes(key) && JSON.stringify(base.original[key]) !== JSON.stringify(value)) return null;
    }
    const url = `https://www.scoresandodds.com/nba/consensus-picks?date=${game.Date}`;
    if (quartet.length !== 4 || new Set(quartet.map(r=>r["Snapshot Status"])).size !== 1 || quartet.some(r => ["Date","Game ID","Game Key","Away Team","Home Team","Away Team ID","Home Team ID"].some(k => r[k] !== game[k])
      || clock(r["Game Time"]) !== tip || r["Source URL"] !== url || clock(r["Updated At"]) !== quote
      || !["LIVE","LIVE_PREGAME","FINAL_PREGAME"].includes(r["Snapshot Status"])
      || (r["Snapshot Status"] === "FINAL_PREGAME" && clock(r["Frozen At"]) !== quote)
      || (["0","100"].includes(r["Current Bets %"]) && r["Current Bets %"] === r["Current Handle %"])
      || ["Line","Current Bets %","Current Handle %"].some(k => !r[k]?.trim() || !Number.isFinite(Number(r[k])))
      || ["Current Bets %","Current Handle %"].some(k => Number(r[k]) < 0 || Number(r[k]) > 100))) return null;
    const input = projectionTrackingInputs(base,quartet,now);
    if (input.observedAt !== t.decision_as_of || input.finalPregame !== t.final_pregame
      || projectionDigest(input.histories) !== projectionDigest(t.histories)) return null;
    const v = normalMarketDisplay(t,"NBA",tip,clock(f.lockedAt),f.away_team,f.home_team,f.market.home_spread,f.market.total,-f.fair_home_spread,f.total,f.home_score,f.away_score);
    if (!v) return null;
    const markets: NbaGradeMarket[] = [];
    for (const market of ["Spread","Total"] as const) {
      const edge = market === "Spread" ? v.edge : v.totalEdge, grade = nbaGradeTier(market,edge);
      if (grade) markets.push({market,grade,edge,pick:market === "Spread" ? v.spreadPick : v.totalPick,
        line:market === "Spread" ? (edge > 0 ? f.market.home_spread : -f.market.home_spread) : f.market.total});
    }
    if (!markets.length) return null;
    const card = {policy:NBA_PUBLIC_GRADE_POLICY,activatedAt,gameId:f.gameId,date:game.Date,tipoff:f.tipoff,away:f.away_team,home:f.home_team,
      awayId:game["Away Team ID"],homeId:game["Home Team ID"],recordId:f.recordId,baselineId:base.recordId,quoteAt:t.decision_as_of,
      lockedAt:f.lockedAt,evidenceDigest:projectionDigest(evidence),markets};
    return nbaGradeIdentity(game,card) ? card : null;
  } catch { return null; }
}
