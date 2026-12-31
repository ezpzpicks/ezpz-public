"use client";

import ConfidenceTierBadge from "./ConfidenceTierBadge";
import {compareConfidenceRank, type ConfidenceRank} from "../lib/confidenceTiers";
import CoverProbability from "./CoverProbability";
import { completedBasketballProjection, missingPregameAdjustment, pregameAdjustmentLabel } from "../lib/completedProjectionDisplay";
import { formatFullSlateDate } from "../lib/fullSlateDate";
import { MatchupWithLogos, TeamLogoName } from "./TeamLogoName";
import dynamic from "next/dynamic";
import type { FootballSignalsBoard } from "../lib/footballSignals";
import type { NcaafEzpzSubtype } from "../lib/ncaafEzpzWilson";
import { Fragment, useEffect, useState } from "react";
import { latestNbaForecasts, type NbaModelPlay, type NbaModelRecords, type NbaRecordTotals } from "../lib/nbaRecords";
import type { FootballSignalSide } from "../lib/footballSignals";
import type { NbaSignalTest } from "../lib/nbaAnalysisCore";
import NbaEzpzPicks from "./NbaEzpzPicks";
import NbaGameLineups, { NbaLineupProvider } from "./NbaGameLineups";
import NcaamModelDetails, { type NcaamModelContext } from "./NcaamModelDetails";
import type { NbaGameLineup } from "../lib/nbaLineupsCore";
import { ncaamMatchupGrade } from "../lib/ncaamMatchupGrades";
import NcaamMatchupGrade from "./NcaamMatchupGrade";
import { ncaamSpreadGrade } from "../lib/ncaamSpreadGrades";
import NcaamSpreadGrade from "./NcaamSpreadGrade";
import { ncaamPointProjection, isNcaamPointModel } from "../lib/ncaamPointEdges";
import { ncaamTrackingGradesPending } from "../lib/ncaamMarketTrackingPolicy";
import { nbaNormalDisplay } from "../lib/normalMarketDisplay";
import { ncaamNormalDisplay, ncaamReversedTotalView } from "../lib/ncaamTotalDisplay";
import { ncaamProjectionAdjustments, savedNcaamNeutralTeamScore, savedNcaamTeamScore } from "../lib/ncaamProjectionAdjustments";
import ProjectionAdjustment from "./ProjectionAdjustment";
import { ncaamTotalLabel, ncaamTotalMatches, type NcaamTotalCard } from "../lib/ncaamTotalsPublic";
import type { SpreadView } from "../lib/ncaamPrimaryStore";
import { dec12Replay, REPLAY_DATE, REPLAY_LABEL, type ProjectionSpread } from "../lib/ncaamDec12Replay";
import NcaamMobileMatchup, { primaryCompact } from "./NcaamMobileMatchup";
import ProjectionGradeBadge from "./ProjectionGradeBadge";
import { workloadExpiry, workloadStillCurrent } from "../lib/nbaConditionalWorkload";
import { ncaamLineFallbackView } from "../lib/ncaamLineFallbackView";
import { usePendingGradeClock } from "./usePendingGradeClock";
import { projectionGradeDecision, projectionMarketBadge, type GradeSources } from "../lib/projectionGradeBadge";
import type { PendingBasketballGrade } from "../lib/pendingBasketballGrades";
import type { PublishedNbaGrade } from "../lib/nbaPublicGrades";
import type { NbaLineScore } from "../lib/nbaLineModel";
import { NBA_ROLLING_VERSION, type NbaPaperGrade, type PublishedNbaPaperGrade } from "../lib/nbaPaperGrades";
import type { PublishedHybridGrade } from "../lib/ncaamPublicGrades";
import type { RestoredHybridGrade } from "../lib/ncaamRestoredHybridGrades";
import { marketProjectionPending, projectionAdjustments, trackingModelVersion } from "../lib/marketProjectionPolicy";
import { selectedSpreadSide } from "../lib/selectionSide";

const PublicSplits = dynamic(() => import("./NbaPublicSplits"), { loading: () => <div className="fs-empty">Loading NBA markets…</div> });
const Signals = dynamic(() => import("./FootballSignalsBoard"), { loading: () => <div className="fs-empty">Loading signals…</div> });
const Records = dynamic(() => import("./NbaRecords"), { loading: () => <div className="fs-empty">Loading NBA records…</div> });

type Row = Record<string, string>;
type Forecast = NcaamModelContext & {
  scenario?:string; recordId?:string; gameId: string; modelVersion: string; lockedAt: string; tipoff: string; phase: string;
  away_team: string; home_team: string; away_score: number; home_score: number;
  total: number; fair_home_spread: number; home_spread_edge: number | null; total_edge: number | null;
  spread_pick?: string; total_pick?: string; spread_grade?: string; total_grade?: string;
  spreadResult?: string; totalResult?: string;
  availability_mode?: "injury_feed" | "expected_rotation" | "rotowire_html";
  availability_source?: string; availability_as_of?: string; starters_confirmed?: boolean;
  market?: { home_spread: number; total: number; source: string; as_of: string } | null;
  grading_status?: string; market_tracking_effective_at?: string;
  lineModelExpiresAt?: number; lineModel?: NbaLineScore; combinedSpread?: import("../lib/nbaPaperGrades").CombinedSpreadView; independent?: { margin: number; total: number };
  spreadPreview?: import("../lib/nbaCombinedSpreadGrade").CombinedMarginPreview;
  rollingAdjustment?: {margin:number;total:number}; rollingFinal?: boolean;
};
export type NbaMarketPayload = {
  progressiveActive?: boolean;
  sport?: "NBA" | "NCAAM";
  source: string; games: Row[]; splits: Row[]; forecasts: Forecast[]; stale: boolean;
  refreshPolicy: string; finalWindow: string;
  date?: string; availableDates?: string[]; trendPlays?: Record<string, any>[]; leaderboard?: NcaafEzpzSubtype[]; signals?: FootballSignalsBoard;
  pendingAdjustedGrades?: Array<PendingBasketballGrade | (NbaPaperGrade & {expiresAt: number; displayUntil?: never; workloadNote?: never})>;
  lastCheckedPendingGrades?: PendingBasketballGrade[];
  pendingRefreshFailed?: boolean;
  primarySpreads?: SpreadView[];
  totalGrades?: NcaamTotalCard[];
  totalsProgressiveActive?: boolean;
  scoreboardLines?: Row[];
  primarySpreadRecords?: {date:string;gameId:string;policy:string;result:string}[];
  flipRecords?: {date:string;market:string;grade:string;result:string}[];
  publicHybridGrades?: PublishedHybridGrade[];
  restoredHybridGrades?: RestoredHybridGrade[];
  publicTrialGrades?: Array<PublishedNbaGrade | PublishedNbaPaperGrade>;
  modelRecords?: NbaModelRecords; modelPlays?: NbaModelPlay[]; ezpzSelections?: FootballSignalSide[];
  lineups?: NbaGameLineup[];
  ezpzRecords?: { overall: NbaRecordTotals; last7Days: NbaRecordTotals; history: NbaSignalTest[] };
};
const time = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleTimeString("en-US", {
  timeZone: "America/New_York", hour: "numeric", minute: "2-digit",
}) + " ET" : "Time unavailable";
const signed = (value: number) => `${value > 0 ? "+" : ""}${Number(value.toFixed(1))}`;
const byTipoff = (a: Forecast, b: Forecast) => Date.parse(a.tipoff) - Date.parse(b.tipoff);
const gameStatus = (game?: Row) => game?.Completed === "TRUE" || game?.Status === "STATUS_FINAL" ? "Final"
  : game?.Status === "STATUS_IN_PROGRESS" ? "In progress" : game?.Status === "STATUS_SCHEDULED" ? "Scheduled" : "";
function Score({ away, home, awayScore, homeScore, label, adjustments }: { away: string; home: string; awayScore: string; homeScore: string; label: string;
  adjustments?: ReturnType<typeof ncaamProjectionAdjustments> }) {
  return <div className={`nbaScoreBlock ${label === "Final score" ? "actualFinalScore" : ""}`}><p className="nbaSmall">{label}</p><div className="nbaScore">
    <div><span>{away}</span><strong>{awayScore}<ProjectionAdjustment points={adjustments?.awayScore} label={`${away} score`} /></strong></div>
    <div><span>{home}</span><strong>{homeScore}<ProjectionAdjustment points={adjustments?.homeScore} label={`${home} score`} /></strong></div>
  </div></div>;
}
function GameScore({ game }: { game?: Row }) {
  return game?.["Away Score"] && game?.["Home Score"] ? <Score away={game["Away Team"]} home={game["Home Team"]}
    awayScore={game["Away Score"]} homeScore={game["Home Score"]} label={gameStatus(game) === "Final" ? "Final score" : "Current score"} /> : null;
}
function PrimarySpread({view:v, graded=false}:{view:ProjectionSpread;graded?:boolean}) {
  const item=primaryCompact(v,graded), e=v.evaluation, s=e?.score;
  const pending=graded && v.state==="Preview" && Boolean(v.pendingConfidenceTier);
  const visibleTier=graded ? (pending ? v.pendingConfidenceTier?.tier : v.state==="Locked" ? v.confidenceTier?.tier : undefined) : undefined;
  const status=pending ? "Pending" : graded && v.grade==="Primary" ? (!visibleTier && s?.letter ? "Graded Play · "+s.letter : "Graded Play") : s?.combinedHome === null ? undefined : item.grade;
  const side=(p:number)=> (p>.5?v.home:p<.5?v.away:"Even")+" "+(100*Math.max(p,1-p)).toFixed(2)+"%";
  return <section className="nbaMarketCard" aria-label={graded?"Spread grade":"Spread forecast"}>
    <div className="nbaMarketHeading">
      <h4>Spread</h4>
      {status && <span className="nbaGrade" data-grade={graded ? v.grade : undefined}>{status}</span>}
      <ConfidenceTierBadge tier={visibleTier} provisional={pending}/>
    </div>
    {graded && <strong className="nbaSelection">{item.selection}</strong>}
    {pending && v.lastSavedPreview && e && <p className="nbaSmall">Last saved · {time(e.quoteAt)}</p>}
    {e && s && <>
      {graded && <p className="nbaSmall">{item.detail} · Projected spread {item.projection} · {Math.abs(s.edge).toFixed(2)} pt edge</p>}
      <p className="nbaSmall">Model 1 · {side(s.marketHome)}<br/>Model 2 · {s.combinedHome===null?"Unavailable":side(s.combinedHome)}</p>
      <p className="nbaSmall">{s.letter && s.money!=null && s.tickets!=null ? `Selected side: ${s.money}% money · ${s.tickets}% bets` : `Spread dollars · Away ${s.awayMoney}% · Home ${s.homeMoney}%`}</p>
      <p className="nbaSmall">Spread line from ScoresAndOdds · {v.state==="Replay"
        ? <><time dateTime={e.quoteAt}>{time(e.quoteAt)}</time>{s.combinedHome!==null && " · Forecast matched at this time"}</>
        : time(e.quoteAt)}</p>
    </>}
    {v.reason && <p className="nbaSmall">{e ? v.reason : item.detail}</p>}
  </section>;
}

function ForecastCard({ forecast: saved, neutralTeamScore, primary, totalGrade, game, historyLabel, gradeSources, restored, splits, scoreboardLines, now, qualifiedOnly = false, sport = "NBA" }: { neutralTeamScore?: ReturnType<typeof savedNcaamNeutralTeamScore>; primary?: ProjectionSpread; totalGrade?:NcaamTotalCard; gradeSources?:GradeSources; restored?:RestoredHybridGrade; splits?:Row[]; scoreboardLines?:Row[]; now?:number; historyLabel?:string; forecast: Forecast; game?: Row; qualifiedOnly?: boolean; sport?: "NBA" | "NCAAM" }) {
  const display = sport === "NCAAM" && !qualifiedOnly ? ncaamNormalDisplay(saved, game) : null;
  const forecast = display?.forecast ?? (sport === "NBA" && !qualifiedOnly ? nbaNormalDisplay(saved, game) : saved);
  const rolling = sport === "NBA" && forecast.modelVersion === NBA_ROLLING_VERSION;
  const gradingPending = marketProjectionPending(forecast) || (sport === "NCAAM" && ncaamTrackingGradesPending(forecast));
  const ncaamProjections = sport === "NCAAM" && !qualifiedOnly;
  const totalView = ncaamProjections ? ncaamReversedTotalView(forecast) : null;
  const fallback = ncaamProjections && game && primary?.state !== "Replay"
    ? ncaamLineFallbackView(game, scoreboardLines || [], splits || [], now ?? Date.now(),
      forecast, !!primary && !primary.evaluation) : undefined;
  const liveAstra = ncaamProjections && primary && primary.state !== "Replay"
    && game && gameStatus(game) !== "Final";
  const teamScore = (liveAstra && game ? savedNcaamTeamScore(saved, game) : null) ?? neutralTeamScore;
  const injury = rolling ? forecast.rollingAdjustment : undefined;
  const adjustments = ncaamProjections ? null : injury ? {homeSpread:injury.margin,awaySpread:-injury.margin,total:injury.total,
    homeScore:(injury.total+injury.margin)/2,awayScore:(injury.total-injury.margin)/2}
    : sport === "NCAAM" ? totalView?.adjustments ?? ncaamProjectionAdjustments(forecast) : projectionAdjustments(forecast);
  const matchupGrade = sport === "NCAAM" && !gradingPending ? ncaamMatchupGrade(forecast) : null;
  const spreadGrade = sport === "NCAAM" && !gradingPending ? ncaamSpreadGrade(forecast) : null;
  const newPointModel = sport === "NCAAM" && isNcaamPointModel(forecast.modelVersion);
  const point = newPointModel ? ncaamPointProjection(forecast) : null;
  // A model pass can leave its selection empty even when a valid pregame spread exists.
  // Show that quote as market reference only; it is never supplied to the badge or probability checks.
  const quote = forecast.market, tip = Date.parse(forecast.tipoff);
  const spreadQuoteAt = Date.parse(quote?.as_of ?? "");
  const rawPreview=forecast.spreadPreview;
  const spreadQuoteOnly = rolling && !qualifiedOnly && !forecast.spread_pick && quote?.source === "ScoresAndOdds"
    && Number.isFinite(quote.home_spread) && spreadQuoteAt < tip && spreadQuoteAt <= (now ?? Date.now())
    && game?.["Game ID"] === forecast.gameId && game["Away Team"] === forecast.away_team
    && game["Home Team"] === forecast.home_team && Date.parse(game["Game Time"]) === tip
    ? forecast.home_team + " " + (quote.home_spread === 0 ? "PK" : signed(quote.home_spread)) : undefined;
  const spreadPreview=spreadQuoteOnly&&forecast.combinedSpread?.state==="Pass"&&rawPreview&&quote&&
    rawPreview.quoteAt===quote.as_of&&(rawPreview.direction===1||rawPreview.direction===-1)&&
    rawPreview.line===rawPreview.direction*quote.home_spread&&Number.isFinite(rawPreview.edge)&&rawPreview.edge>=0&&
    Number.isFinite(rawPreview.qualificationScore)&&rawPreview.probability>=.5&&rawPreview.probability<1&&
    (forecast.lineModelExpiresAt===undefined||(now??Date.now())<forecast.lineModelExpiresAt) ? rawPreview : undefined;
  const previewPick=spreadPreview ? (spreadPreview.direction===1?forecast.home_team:forecast.away_team)+" "+signed(spreadPreview.line) : undefined;
  const awaySpread = spreadPreview ? spreadPreview.direction===-1 : !spreadQuoteOnly && selectedSpreadSide(sport, forecast.spread_pick, forecast.away_team, forecast.home_team,
    -forecast.fair_home_spread, forecast.market?.home_spread ?? null) === "away";
  const spreadSign = awaySpread ? -1 : 1;
  const spreadTeam = awaySpread ? forecast.away_team : forecast.home_team;
  const ordinaryReceipt=game && gradeSources && game["Game ID"]===forecast.gameId && game["Away Team"]===forecast.away_team
    && game["Home Team"]===forecast.home_team && Date.parse(game["Game Time"])===Date.parse(forecast.tipoff)
    ? projectionGradeDecision({sport,id:forecast.gameId,date:game.Date,away:forecast.away_team,home:forecast.home_team,
      tip:Date.parse(forecast.tipoff),scheduled:game.Status==="STATUS_SCHEDULED" && game.Completed==="FALSE",
      lockedAt:saved.lockedAt,recordId:saved.recordId},gradeSources,now??Date.now()) : undefined;
  const restoredReceipt = sport === "NCAAM" && restored && restored.recordId === saved.recordId && restored.lockedAt === saved.lockedAt
    ? {markets:restored.markets, pending:false, quoteAt:restored.quoteAt} : undefined;
  const receipt = ordinaryReceipt ?? restoredReceipt;
  const marketBadge = (market: "Spread" | "Total", pick?: string, line?: number | null) => {
    const badge = projectionMarketBadge(receipt,market,pick,line,sport);
    if (badge && !ordinaryReceipt && restoredReceipt) return {...badge, restoredAfterTip:true as const};
    if (sport !== "NCAAM" || !badge?.pending) return badge;
    // A newer market quote can invalidate the receipt while the saved forecast
    // still displays its previous line.
    const updated = (splits || []).filter(row => row["Game ID"] === forecast.gameId && row.Market === market
      && Date.parse(row["Updated At"]) > Date.parse(receipt?.quoteAt || ""));
    if (!updated.length) return badge;
    const latest = Math.max(...updated.map(row => Date.parse(row["Updated At"])));
    const side = market === "Spread" ? spreadTeam : pick?.split(" ")[0];
    const quotes = updated.filter(row => Date.parse(row["Updated At"]) === latest && row.Selection === side);
    if (quotes.length === 1 && quotes[0].Line?.trim() && Number(quotes[0].Line) === line) return badge;
  };
  const badges={
    Spread:marketBadge("Spread",forecast.spread_pick,forecast.market && spreadSign*forecast.market.home_spread),
    Total:marketBadge("Total",totalView?.pick??forecast.total_pick,forecast.market?.total),
  };
  // Only the pre-December NCAAM Model Plays view uses these saved native grades.
  // Reuse its eligible, originally published decisions on the identical forecast.
  if (gradeSources && sport==="NCAAM" && game && game.Date<"2026-12-01" && newPointModel && !gradingPending
    && !saved.market_tracking && saved.gameId===game["Game ID"] && saved.away_team===game["Away Team"]
    && saved.home_team===game["Home Team"] && Date.parse(game["Game Time"])===Date.parse(saved.tipoff)) {
    for (const [name,g] of [["Spread",spreadGrade],["Total",matchupGrade]] as const) {
      if (!g || !g.eligible || g.record_mode!=="live" || !["A","B"].includes(g.grade)
        || g.forecast_record_id!==saved.recordId || g.game_id!==saved.gameId || Date.parse(g.tipoff)!==Date.parse(saved.tipoff)
        || !(Date.parse(g.published_at)<Date.parse(saved.tipoff))) continue;
      const line=name==="Spread" && forecast.market ? spreadSign*forecast.market.home_spread : forecast.market?.total;
      const side=name==="Spread" && "selection_team" in g ? g.selection_team : g.side;
      const pick=side+" "+(name==="Spread" && g.line>0?"+":"")+g.line;
      badges[name]=projectionMarketBadge({pending:false,markets:[{market:name,grade:g.grade as "A"|"B",line:g.line,pick}]},
        name,name==="Spread"?forecast.spread_pick:forecast.total_pick,line,sport);
    }
  }
  // Keep the total receipt for change/edge evidence. Only omit its grade on NCAAM Projections.
  const markets = [
    { name: "Spread", pick: forecast.spread_pick, quoteOnly:previewPick??spreadQuoteOnly, badge:badges.Spread, grade: forecast.spread_grade, model: signed(spreadSign * forecast.fair_home_spread),
      line: forecast.market ? signed(spreadSign * forecast.market.home_spread) : "—", edge: spreadQuoteOnly ? null : forecast.home_spread_edge, result: forecast.spreadResult },
    { name: "Total", hideGrade: ncaamProjections, pick: totalView?.pick ?? forecast.total_pick, badge:badges.Total, grade: forecast.total_grade, model: (totalView?.total ?? forecast.total).toFixed(1),
      line: forecast.market ? String(forecast.market.total) : "—", edge: totalView?.edge ?? forecast.total_edge, result: totalView ? undefined : forecast.totalResult },
  ];
  if (newPointModel) for (const market of markets) {
    const captured = market.name === "Spread" ? spreadGrade : matchupGrade;
    market.grade = point && captured ? qualifiedOnly ? captured.grade : captured.edge_grade : "Research";
  }
  if (gradingPending) for (const market of markets) market.grade = "Ungraded";
  const workloadNote = sport === "NBA" && workloadExpiry(saved) !== undefined
    ? saved.scenario || "Conditional early forecast. Returning starter minutes unconfirmed." : undefined;
  const details = <>
    {historyLabel && <p className="nbaSmall">{historyLabel}</p>}
    <div className="nbaMarkets">
      {primary && <PrimarySpread view={primary}/>}
      {markets.filter(market => (!primary || market.name!=="Spread") && (!qualifiedOnly || ["A", "B"].includes(market.grade || ""))).map(market => <section className="nbaMarketCard" key={market.name} aria-label={`${market.name} forecast`}>
      <div className="nbaMarketHeading"><h4>{primary && primary.state!=="Replay" && market.name==="Total" ? "Independent total" : market.name}</h4>{!market.hideGrade && !market.badge && (sport !== "NCAAM" || qualifiedOnly || !["A","B"].includes(market.grade || "")) && <span className="nbaGrade" data-grade={market.grade}>{gradingPending ? "Ungraded" : `Grade ${market.grade || "—"}`}</span>}</div>
      {sport === "NCAAM" && qualifiedOnly && market.badge && !market.badge.awaitingUpdate && receipt?.markets.map(m => m.market === market.name && "change" in m && typeof m.change === "number" ? <small key={m.market}>{m.change.toFixed(2)} pt change · Final edge {Math.abs(market.edge ?? 0)} pts</small> : null)}
      <strong className="nbaSelection">{market.pick || market.quoteOnly || "No market line"}{!market.hideGrade && <ProjectionGradeBadge badge={market.badge} />}</strong>
      <dl className="nbaMetrics">
        <div><dt>{market.name === "Spread" ? "Model spread" : "Model total"}</dt><dd title={market.name === "Spread" ? spreadTeam : undefined}>{market.model}
          <ProjectionAdjustment points={market.name === "Spread" ? awaySpread ? adjustments?.awaySpread : adjustments?.homeSpread : adjustments?.total}
            label={market.name === "Spread" ? `${spreadTeam} strength` : "total"} /></dd></div>
        <div><dt>{market.name === "Spread" ? "Market spread" : "Market total"}</dt><dd>{market.line}</dd></div>
        <div><dt>{market.quoteOnly ? "Model decision" : market.name === "Total" && matchupGrade && !point ? "Point-model lean" : "Edge"}</dt><dd>{market.name === "Total" && matchupGrade && !point
          ? forecast.numeric_total_pick || "—" : market.quoteOnly ? (market.name==="Spread"&&spreadPreview ? "No qualifying spread" : "No model side") : market.edge == null ? "—" : `${Math.abs(market.edge).toFixed(forecast.lineModel ? 2 : 1)} pts`}</dd></div>
      </dl>
      {rolling && !market.quoteOnly && forecast.lineModel && (market.name!=="Spread" || !forecast.combinedSpread || forecast.combinedSpread.probability!==null) &&
        <p className="nbaSmall">Estimated win probability {((market.name === "Total"
          ? forecast.lineModel.total.probability : forecast.combinedSpread?.probability ?? forecast.lineModel.spread.probability) * 100).toFixed(1)}% excluding pushes</p>}
      {market.name==="Spread" && spreadPreview && <p className="nbaSmall">Team margin preview · {spreadPreview.edge.toFixed(2)} pt edge · Estimated cover probability {(100*spreadPreview.probability).toFixed(1)}% · Margin score {spreadPreview.qualificationScore.toFixed(2)}/6 · No qualifying spread. Estimate extrapolates the grading formula; not a calibrated selection.</p>}
      {market.name==="Spread" && forecast.combinedSpread?.branch && <p className="nbaSmall">{forecast.combinedSpread.branch==="Availability"?"Player availability":"Team margin"}{forecast.combinedSpread.state==="Ungraded"?" · Ungraded":""}</p>}
      {market.name === "Total" && matchupGrade && <NcaamMatchupGrade grade={matchupGrade} away={forecast.away_team} home={forecast.home_team} />}
      {market.name === "Spread" && spreadGrade && <NcaamSpreadGrade grade={spreadGrade} away={forecast.away_team} home={forecast.home_team} />}
      {!market.hideGrade && newPointModel && (market.name === "Spread" ? spreadGrade : matchupGrade)?.eligible === false
        && ["A", "B"].includes(market.grade || "") ? <p className="nbaSmall">Projection only · Saved eligibility or price check did not qualify.</p> : null}
      {!gradingPending && market.result && <p className="nbaSmall">Result: <strong>{market.result}</strong></p>}
    </section>)}</div>
    {rolling && forecast.lineModel && forecast.independent && <p className="nbaSmall">
      Independent team forecast · {forecast.home_team} {signed(-forecast.independent.margin)} · Total {forecast.independent.total.toFixed(1)}
      {forecast.availability_as_of ? ` · Injury report ${time(forecast.availability_as_of)}` : " · No verified injury adjustment"}
    </p>}
    {!primary && <GameScore game={game} />}
    <NbaGameLineups gameId={forecast.gameId} sport={sport} notice={forecast.availability_mode === "expected_rotation"
      ? "Expected rotation · Injury availability unchecked · Starters unconfirmed"
      : forecast.availability_mode === "rotowire_html" ? `RotoWire availability checked · ${forecast.starters_confirmed ? "Starting fives confirmed" : "Projected starting fives"} · Unresolved statuses remain conditional` : undefined} />
    {sport === "NCAAM" && <NcaamModelDetails hideTotalGrade={ncaamProjections} primaryInputs={!!primary}
      forecast={ncaamProjections ? {...forecast, market_tracking: undefined} : forecast}
      normalTotal={display?.normalTotal} displayedTotalAdjustment={totalView?.adjustments.total} />}
    <p className="nbaSmall forecastTimestamp">{primary?.state==="Replay" ? "Independent total saved" : gradingPending ? "Updated" : "Locked"} {time(forecast.lockedAt)}{forecast.market ? ` · ${forecast.market.source || "ScoresAndOdds"} ${time(forecast.market.as_of)}${rolling || primary ? "" : " · assumed -110"}` : ""}</p>
  </>;
  if (sport === "NBA" && forecast.lineModel && !qualifiedOnly) {
    const teams = [forecast.away_team, forecast.home_team];
    const projected = [forecast.away_score, forecast.home_score];
    const actual = [game?.["Away Score"], game?.["Home Score"]];
    const status = gameStatus(game);
    const showActual = (status === "Final" || status === "In progress") &&
      actual.every(score => score?.trim() && Number.isFinite(Number(score)));
    const probabilityFor = (market: typeof markets[number]) => {
      const quote = forecast.market, model = forecast.lineModel;
      if ((forecast.lineModelExpiresAt !== undefined && !((now ?? Date.now()) < forecast.lineModelExpiresAt)) ||
        !quote || !model || !market.pick || !game || game["Game ID"] !== forecast.gameId ||
        game["Away Team"] !== teams[0] || game["Home Team"] !== teams[1] ||
        Date.parse(game["Game Time"]) !== Date.parse(forecast.tipoff) ||
        !(Date.parse(quote.as_of) < Date.parse(forecast.tipoff))) return;
      const spread = market.name === "Spread";
      const scored = spread ? model.spread : model.total;
      if (!scored?.edge || !Number.isFinite(scored.edge)) return;
      const positive = scored.edge > 0;
      const line = spread ? (positive ? quote.home_spread : -quote.home_spread) : quote.total;
      const side = spread ? teams[positive ? 1 : 0] : positive ? "Over" : "Under";
      if (market.pick === side + " " + (spread && line > 0 ? "+" : "") + line) return scored.probability;
    };
    return <article className="ncaamAstra astraSlateTile" data-primary={markets.some(m => m.badge && !m.badge.awaitingUpdate)} data-game-id={forecast.gameId} aria-label={teams.join(" at ")}>
      <div className="nflAstraMeta"><time dateTime={forecast.tipoff}>{new Date(forecast.tipoff).toLocaleDateString("en-US",{timeZone:"America/New_York",month:"short",day:"numeric"})} · {time(forecast.tipoff)}</time>
        <span>{status || "Scheduled"}</span></div>
      <div className="nflAstraScore"><span>Matchup</span><span>Projected</span>{showActual && <span>{status === "Final" ? "Final" : "Live"}</span>}</div>
      {teams.map((team,i) => <div key={team} className="nflAstraScore"><TeamLogoName sport="NBA" team={team} compact />
        <strong className="ncaamAstraPoints">{projected[i].toFixed(1)}</strong>{showActual && <strong>{actual[i]}</strong>}</div>)}
      <div className="nflAstraMarkets">{markets.map(m => <section key={m.name} aria-label={m.name+" projection"}>
        <div className="nflAstraLabel">{m.name}<ProjectionGradeBadge badge={m.badge}/></div>
        <strong>{m.pick || m.quoteOnly || "No market line"}</strong><div>{m.name==="Spread"&&spreadPreview ? <>{spreadPreview.edge.toFixed(2)} pt edge<span style={{display:"block"}}>Cover Probability: {(100*spreadPreview.probability).toFixed(1)}% (est.)</span><span style={{display:"block"}}>Margin score: {spreadPreview.qualificationScore.toFixed(2)}/6 · No grade</span></> : m.quoteOnly ? "Market line only" : m.edge == null ? "Edge unavailable" : Math.abs(m.edge).toFixed(2)+(m.name==="Spread"&&forecast.combinedSpread?" pt equivalent":" pt edge")}<CoverProbability value={probabilityFor(m)}/></div>
      </section>)}</div>
      <details><summary>Matchup details</summary>{details}</details>
    </article>;
  }
  const card = primary ? details : <article className="nbaCard" data-game-id={forecast.gameId}>
    <h3><MatchupWithLogos sport={sport} game={`${forecast.away_team} @ ${forecast.home_team}`} /></h3>
    <p className="nbaMeta"><time dateTime={forecast.tipoff}>{time(forecast.tipoff)}</time>
      {gameStatus(game) && <span className="gameStatus" data-status={gameStatus(game)}>{gameStatus(game)}</span>}</p>
    {workloadNote && <p className="nbaNotice">{workloadNote}</p>}
    <Score away={forecast.away_team} home={forecast.home_team} awayScore={(totalView?.awayScore ?? forecast.away_score).toFixed(1)} homeScore={(totalView?.homeScore ?? forecast.home_score).toFixed(1)} label="Projected score" adjustments={adjustments} />
    {details}
  </article>;
  return <NcaamMobileMatchup fallback={fallback} teamScore={teamScore} primary={primary} totalGrade={totalGrade} historyLabel={workloadNote || historyLabel} badges={ncaamProjections ? { Spread: badges.Spread } : badges} sport={sport} forecast={forecast} totalView={totalView}
    spreadProjection={totalView && Number.isFinite(forecast.market_tracking?.baseline_margin) ? { projection: markets[0].model, adjustment: awaySpread ? adjustments?.awaySpread : adjustments?.homeSpread } : undefined} game={game || {"Game ID": forecast.gameId, "Away Team":forecast.away_team, "Home Team":forecast.home_team, "Game Time":forecast.tipoff}} modelPlays={qualifiedOnly}
    markets={qualifiedOnly ? markets.filter(market => ["A", "B"].includes(market.grade || "")).map(market => ({name:market.name, selection:market.pick || "No market line", detail:market.edge == null ? "Edge unavailable" : `${Math.abs(market.edge).toFixed(forecast.lineModel ? 2 : 1)} pt edge`, grade:`Grade ${market.grade}`, result:gradingPending ? undefined : market.result})) : sport==="NBA" && (rolling || forecast.modelVersion===trackingModelVersion("NBA",true))
      ? markets.map(market=>({name:market.name,selection:market.pick || market.quoteOnly || "No market line",projection:market.model,
        adjustment:market.name==="Total" ? adjustments?.total : awaySpread ? adjustments?.awaySpread : adjustments?.homeSpread,
        detail:market.quoteOnly ? "Market line only" : market.edge==null ? "Edge unavailable" : `${Math.abs(market.edge).toFixed(forecast.lineModel ? 2 : 1)} pt edge`})) : undefined}>{card}</NcaamMobileMatchup>;
}

function MissingForecastCard({ game, splits, primary, sport = "NBA" }: { primary?:ProjectionSpread; game: Row; splits: Row[]; sport?: "NBA" | "NCAAM" }) {
  const homeSpread = splits.find(row => row["Game ID"] === game["Game ID"] && row.Market === "Spread" && row.Selection === game["Home Team"]);
  const total = splits.find(row => row["Game ID"] === game["Game ID"] && row.Market === "Total");
  const line = (row: Row | undefined, spread = false) => row?.Line?.trim() && Number.isFinite(Number(row.Line))
    ? spread ? signed(Number(row.Line)) : row.Line : "Not captured";
  const details = <>
    {primary && <PrimarySpread view={primary}/>}
    <p className="nbaNotice">{primary ? "Independent total unavailable." : "No saved model forecast for this matchup."}</p>
    <dl className="nbaMarketQuotes">
      <div><dt>Market home spread · {game["Home Team"]}</dt><dd>{line(homeSpread, true)}</dd></div>
      <div><dt>Market total</dt><dd>{line(total)}</dd></div>
    </dl>
    <NbaGameLineups gameId={game["Game ID"]} sport={sport} />
  </>;
  if (primary) return details;
  return <article className="nbaCard" data-game-id={game["Game ID"]}>
    <h3><MatchupWithLogos sport={sport} game={`${game["Away Team"]} @ ${game["Home Team"]}`} /></h3>
    <p className="nbaMeta"><time dateTime={game["Game Time"]}>{time(game["Game Time"])}</time>{gameStatus(game) && <span>{gameStatus(game)}</span>}</p>
    <GameScore game={game} />
    {details}
  </article>;
}

function visibleNcaamRestorations(data: NbaMarketPayload, now: number) {
  if (data.sport !== "NCAAM") return [];
  return (data.restoredHybridGrades || []).filter(card =>
    card.restoredAfterTip && card.date === data.date && Date.parse(card.tipoff) <= now
    && !data.publicHybridGrades?.some(final => final.gameId === card.gameId && final.date === card.date
      && Date.parse(final.tipoff) === Date.parse(card.tipoff)));
}

function BasketballGrades({data,sport}:{data:NbaMarketPayload;sport:"NBA"|"NCAAM"}) {
  const finals = sport === "NBA" ? data.publicTrialGrades || [] : (data.publicHybridGrades || []).filter(c=>c.policy==="ncaam-public-same-line-flips-v2");
  const pending = [...(data.pendingAdjustedGrades || []), ...(sport === "NCAAM" ? data.lastCheckedPendingGrades || [] : [])];
  const enrolled=sport==="NCAAM" ? data.primarySpreads||[] : [];
  const now=usePendingGradeClock([...pending.flatMap(card => [card, {expiresAt:card.displayUntil}]),
    ...enrolled.filter(v=>v.state==="Preview").flatMap(v=>[v,{expiresAt:Date.parse(v.tipoff)}])]);
  const visible = pending.filter(c => (sport !== "NCAAM" || c.policy==="ncaam-public-same-line-flips-v2") && now < (c.displayUntil ?? c.expiresAt) && !finals.some(f => f.gameId === c.gameId));
  const primary=enrolled.filter(v=>(v.policy==="ncaam-primary-spread-v1" || v.policy==="ncaam-progressive-v2") && v.date===data.date && v.grade==="Primary"
    && v.state==="Locked" && v.sealedAt && v.evaluation?.score.classification==="Primary"
    && data.games.some(g=>g["Game ID"]===v.gameId && g["Away Team ID"]===v.awayId && g["Home Team ID"]===v.homeId
      && g["Away Team"]===v.away && g["Home Team"]===v.home && Date.parse(g["Game Time"])===Date.parse(v.tipoff)));
  // These are display-only previews with a server-supplied pending rank, never
  // locked grades. Exact identity, tip expiry and final supersession are kept
  // separate from the official receipt and records paths.
  const primaryPending=enrolled.flatMap(v=>{
    if (v.date!==data.date || v.policy!=="ncaam-progressive-v2" || v.state!=="Preview" ||
        v.grade!==null || v.sealedAt || enrolled.filter(r=>r.gameId===v.gameId).length!==1 ||
        primary.some(r=>r.gameId===v.gameId)) return [];
    const fixtures=data.games.filter(g=>g["Game ID"]===v.gameId);
    const game=fixtures[0], e=v.evaluation, s=e?.score, rank=v.pendingConfidenceTier, tip=Date.parse(v.tipoff);
    if (fixtures.length!==1 || game.Date!==v.date || game.Status!=="STATUS_SCHEDULED" ||
        game.Completed!=="FALSE" || !(now<tip) || Date.parse(game["Game Time"])!==tip ||
        game["Away Team ID"]!==v.awayId || game["Home Team ID"]!==v.homeId ||
        game["Away Team"]!==v.away || game["Home Team"]!==v.home ||
        !e?.recordId || !e.baselineId || !e.historyDigest || e.policy!==v.policy ||
        e.gameId!==v.gameId || e.date!==v.date || Date.parse(e.tipoff)!==tip ||
        e.awayId!==v.awayId || e.homeId!==v.homeId || e.away!==v.away || e.home!==v.home ||
        !(Date.parse(e.quoteAt)<=Date.parse(e.lockedAt!) && Date.parse(e.lockedAt!)<=now) ||
        !s || s.classification!=="Primary" || s.combinedHome==null || !rank ||
        !["Home","Away"].includes(s.side) || !Number.isFinite(s.line) ||
        s.line!==(s.side==="Home"?s.homeLine:-s.homeLine) ||
        rank.id!==v.gameId || rank.market!=="S" || rank.side!==s.side ||
        rank.line!==s.line || rank.letter!==s.letter ||
        rank.probability!==(s.side==="Home"?s.marketHome:1-s.marketHome) ||
        !(rank.probability>11/21 && rank.probability<1 && Number.isFinite(rank.pointScore)) ||
        !Number.isFinite(s.money) || !Number.isFinite(s.tickets) || !(s.money!>s.tickets!)) return [];
    // Exact existing retained-preview behavior used by Projections while a
    // refresh fails or expires, valid only until the actual scheduled tip.
    return [v.expiresAt && (v.expiresAt<=now || data.pendingRefreshFailed)
      ? {...v,lastSavedPreview:true,expiresAt:tip,reason:"Last saved model calculation"} : v];
  });
  // Resolve final/pending precedence before filtering for display. A total-only
  // final must still retire an earlier provisional spread for the same game.
  const showMarket = (m: { market: string }) => sport !== "NCAAM" || m.market === "Spread";
  const listed = [...finals, ...visible, ...visibleNcaamRestorations(data, now)]
    .filter(card => sport !== "NCAAM" || card.markets.some(showMarket));
  const lineModel = sport === "NBA" && (data.progressiveActive || data.forecasts.some(f => f.lineModel));
  const totals = sport==="NCAAM" ? (data.totalGrades || []).filter(c=>c.date===data.date &&
    data.games.filter(g=>ncaamTotalMatches(c,g)).length===1) : [];
  const [sort,setSort]=useState<"time"|"tier">("time");
  const rank=(card:typeof primary[number] | typeof totals[number] | typeof listed[number]):ConfidenceRank|undefined =>
    "state" in card && card.state==="Preview" ? card.pendingConfidenceTier :
    "confidenceTier" in card ? card.confidenceTier : undefined;
  const cards = [...primary, ...primaryPending, ...totals, ...listed].sort((a,b)=>
    (sport==="NCAAM" && sort==="tier" ? compareConfidenceRank(rank(a),rank(b)) : 0) ||
    Date.parse(a.tipoff)-Date.parse(b.tipoff) || a.gameId.localeCompare(b.gameId));
  return <section className="nbaBoard" aria-label={sport+" Graded Plays"}>
    <div className="nbaIntro">
      <h2>{sport} Graded Plays</h2>
      {sport === "NCAAM" && <div className="nbaControls confidenceSort" role="group" aria-label="Sort graded plays">
        <button type="button" aria-pressed={sort==="time"} onClick={()=>setSort("time")}>Sort by time</button>
        <button type="button" aria-pressed={sort==="tier"} onClick={()=>setSort("tier")}>Sort by tier</button>
      </div>}
      {sport === "NCAAM"
        ? <p>{data.totalsProgressiveActive ? "Totals qualify at B or higher with market confirmation. " : "Current NCAAM grades cover spreads only. "}{enrolled.some(v=>v.policy==="ncaam-progressive-v2") ? " Spread grades require Model 1 above the −110 break-even probability and more money than bets on that side." : enrolled.length > 0 ? " A spread earns the Graded Play label when both models favor the same side at 55% or higher and that side has less than 50% of spread dollars." : ""}</p>
        : lineModel ? <p>Progressive NBA model · Spreads and totals qualify at 55% or higher when the estimate also beats the price. Pending plays can change before lock.</p>
        : <p>Paper model grades · Full-game spreads and totals</p>}
    </div>
    {cards.map(card => {
      if ("probability" in card) return <article className="nbaCard astraGradeTile" data-primary="true" key={"totals-"+card.gameId} data-game-id={card.gameId}>
        <h3><MatchupWithLogos sport="NCAAM" game={card.away+" @ "+card.home} /></h3>
        <p className="nbaMeta">Tip {time(card.tipoff)} · Locked {time(card.sealedAt)}</p>
        <section className="nbaMarketCard" aria-label="Total grade">
          <div className="nbaMarketHeading"><h4>Total</h4><span className="astraPrimaryBadge" data-grade={card.grade}>Graded Play{!card.confidenceTier && " · "+card.grade}</span><ConfidenceTierBadge tier={card.confidenceTier?.tier}/></div>
          <strong className="nbaSelection">{ncaamTotalLabel(card)}</strong>
          <p className="nbaSmall">{Math.abs(card.edge).toFixed(1)} pt edge · Cover Probability: {(100*card.probability).toFixed(1)}%</p>
          <p className="nbaSmall">{card.result==="Pending" ? "Awaiting final" : {W:"Win",L:"Loss",P:"Push"}[card.result]}</p>
        </section>
      </article>;
      if ("state" in card) return <article className="nbaCard astraGradeTile" data-primary="true" key={"primary-"+card.gameId} data-game-id={card.gameId}>
        <h3><MatchupWithLogos sport="NCAAM" game={card.away+" @ "+card.home} /></h3>
        <p className="nbaMeta">Tip {time(card.tipoff)} · {card.state==="Preview" ? "Line checked "+time(card.evaluation!.quoteAt) : "Locked "+time(card.sealedAt!)}</p>
        <PrimarySpread view={card} graded/>
      </article>;
      const pending = "expiresAt" in card;
      const restored = "restoredAfterTip" in card;
      const awaitingUpdate = pending && sport === "NCAAM" && (data.pendingRefreshFailed || now >= card.expiresAt);
      return <article className="nbaCard astraGradeTile" data-primary={!pending} key={card.gameId} data-game-id={card.gameId}>
        <h3><MatchupWithLogos sport={sport} game={`${card.away} @ ${card.home}`} /></h3>
        {pending && card.workloadNote && <p className="nbaNotice">{card.workloadNote}</p>}
        <p className="nbaMeta">Tip {time(card.tipoff)} · {restored ? `Restored after tip · Line checked ${time(card.quoteAt)}`
          : pending ? `${awaitingUpdate ? "Awaiting update · Last line check" : "Line checked"} ${time(card.quoteAt)}` : `Graded ${time(card.publishedAt)}`}</p>
        {card.markets.map(m => !showMarket(m) ? null : <section key={m.market} className="nbaMarketCard" aria-label={m.market+" grade"}>
          <div className="nbaMarketHeading"><h4>{m.market}</h4>
            {pending && <strong className="basketballGradePending">Pending</strong>}
            {m.grade === "Primary" ? !pending && <span className="projectionGradeBadge astraPrimaryBadge">Graded Play</span>
              : <span className="nbaGrade" data-grade={m.grade}>{pending ? "Provisional" : "Model grade"} {m.grade}</span>}</div>
          <strong className="nbaSelection">{m.pick}</strong>
          {sport === "NBA" && "policy" in card && (card.policy === "nba-progressive-lines-v1" || card.policy === "nba-combined-spread-grade-v2") && !pending && <p className="nbaSmall">{card.policy==="nba-combined-spread-grade-v2"&&m.market==="Spread"?"Combined spread":"Progressive v1"} · {("outcomes" in card && card.outcomes?.[m.market]) || "Awaiting final"}</p>}
          {m.grade === "Primary" && m.probability != null && <p className="nbaSmall">{(100 * m.probability).toFixed(1)}% estimated win probability excluding pushes</p>}
          {"rules" in m && <p className="nbaSmall">{m.rules.join(" · ")} · {m.book ? `${m.book} ${signed(m.odds)}` : "Assumed −110"}</p>}
          <p className="nbaSmall">{sport === "NCAAM" && "change" in m && typeof m.change === "number" ? `${m.change.toFixed(2)} pt change · Final edge ` : ""}{(pending && m.grade !== "Primary") || sport === "NCAAM" ? Math.abs(m.edge) : Math.abs(m.edge).toFixed(2)} pt edge</p>
        </section>)}
      </article>;
    })}
    {!cards.length && <p className="nbaCard">{sport === "NBA" ? lineModel ? "No progressive NBA Graded Plays have been published for this slate." : "No NBA trial model grades have been published for this slate." : data.totalsProgressiveActive ? "No NCAAM Graded Plays have been published for this slate." : "No NCAAM spread grades have been published for this slate."} No qualifying pending plays.</p>}
  </section>;
}

function ModelSlate({ tab, data, slateDate }: { tab: string; data: NbaMarketPayload; slateDate?: string }) {
  const sport = data.sport || "NBA";
  const expiryClocks = sport === "NBA" ? data.forecasts.flatMap(f => {
    const expiresAt = workloadExpiry(f);
    return [expiresAt, f.lineModelExpiresAt].flatMap(value => value === undefined ? [] : [{expiresAt:value}]);
  }) : [];
  const pending = (data.pendingAdjustedGrades || []).filter(c => sport !== "NCAAM" || c.policy === "ncaam-public-same-line-flips-v2");
  const lastChecked = sport === "NCAAM" ? (data.lastCheckedPendingGrades || []).filter(c => c.policy === "ncaam-public-same-line-flips-v2") : [];
  const displayDeadlines = [...pending, ...lastChecked].map(c => ({expiresAt:c.displayUntil}));
  const now=usePendingGradeClock([...pending, ...displayDeadlines, ...expiryClocks, ...(data.primarySpreads||[]),
    ...(data.scoreboardLines||[]).map(r=>({expiresAt:Date.parse(r["Game Time"])}))]);
  const restorations = visibleNcaamRestorations(data, now);
  const gradeSources:GradeSources={
    finals:(sport === "NBA" ? data.publicTrialGrades : data.publicHybridGrades?.filter(c => c.policy === "ncaam-public-same-line-flips-v2")) || [],
    pending, lastChecked, pendingRefreshFailed:data.pendingRefreshFailed,
  };
  if (tab === "Today’s Model Plays" && (sport === "NBA" || !data.date || data.date >= "2026-12-01")) {
    return <BasketballGrades data={data} sport={sport} />;
  }
  const latest = (latestNbaForecasts(data.forecasts.filter(f => workloadStillCurrent(f,now))) as Forecast[]).sort(byTipoff);
  const latestByGame = new Map(latest.map(forecast => [forecast.gameId, forecast]));
  const qualified = latest.filter(forecast => !marketProjectionPending(forecast) && !(sport === "NCAAM" && ncaamTrackingGradesPending(forecast))).filter(forecast => sport === "NCAAM" && isNcaamPointModel(forecast.modelVersion)
    ? ncaamSpreadGrade(forecast)?.eligible || ncaamMatchupGrade(forecast)?.eligible
    : [forecast.spread_grade, forecast.total_grade].some(grade => grade === "A" || grade === "B"));
  const games = [...data.games].sort((a, b) => Date.parse(a["Game Time"]) - Date.parse(b["Game Time"]));
  const fullSlate = tab === "Full Slate";
  const replay = fullSlate && sport === "NCAAM" && slateDate === REPLAY_DATE && data.date === REPLAY_DATE;
  const completed = games.filter(game => gameStatus(game) === "Final");
  const activeGames = games.filter(game => gameStatus(game) !== "Final")
    .sort((a, b) => Number(gameStatus(b) === "In progress") - Number(gameStatus(a) === "In progress"));
  const gameCard = (game: Row) => {
    const historical = fullSlate && gameStatus(game)==="Final";
    const selection = historical ? completedBasketballProjection(data.forecasts,game,sport) : undefined;
    const latestSaved = latestByGame.get(game["Game ID"]);
    const native = latestSaved && !latestSaved.market_tracking && latestSaved.away_team===game["Away Team"]
      && latestSaved.home_team===game["Home Team"] && Date.parse(latestSaved.tipoff)===Date.parse(game["Game Time"]) ? latestSaved : undefined;
    const forecast = historical ? selection?.saved ?? native : latestSaved;
    const historyLabel = historical && !replay ? forecast?.modelVersion === NBA_ROLLING_VERSION
      ? pregameAdjustmentLabel(Boolean(forecast.rollingFinal),forecast.market?.as_of ?? forecast.lockedAt)
      : selection?.label ?? missingPregameAdjustment : undefined;
    const datedGame = fullSlate && data.date === game.Date && games.filter(g => g["Game ID"] === game["Game ID"]).length === 1;
    const v=sport==="NCAAM" && datedGame ? data.primarySpreads?.find(r=>(r.policy==="ncaam-primary-spread-v1" || r.policy==="ncaam-progressive-v2") && r.gameId===game["Game ID"] && r.date===game.Date
      && r.homeId===game["Home Team ID"] && r.awayId===game["Away Team ID"] && r.away===game["Away Team"] && r.home===game["Home Team"]
      && Date.parse(r.tipoff)===Date.parse(game["Game Time"])) : undefined;
    const primary:ProjectionSpread|undefined = replay
      ? dec12Replay(game,datedGame)
      : v?.expiresAt && (v.expiresAt<=now || data.pendingRefreshFailed)
        ? v.policy==="ncaam-progressive-v2" && v.state==="Preview" && v.evaluation?.recordId
          && game.Status==="STATUS_SCHEDULED" && now<Date.parse(v.tipoff)
          ? {...v,lastSavedPreview:true,expiresAt:Date.parse(v.tipoff),reason:"Last saved model calculation"}
          : {...v, state:"Unavailable",grade:null,evaluation:undefined,reason:"Awaiting verified spread update"} : v;
    const totalGrade=sport==="NCAAM" && datedGame && !replay ? data.totalGrades?.find(r=>ncaamTotalMatches(r,game)) : undefined;
    // Recover saved team points and the order-independent pregame total for
    // neutral feed reversals without admitting the forecast as grade evidence.
    const neutralTeamScore = datedGame && sport === "NCAAM" && !replay && primary && !primary.evaluation?.score
      && (!historical || !forecast) ? savedNcaamNeutralTeamScore(data.forecasts,game) : null;
    const scoreHistoryLabel = historical && neutralTeamScore
      ? pregameAdjustmentLabel(false,neutralTeamScore.lockedAt) : historyLabel;
    const card = forecast ? <ForecastCard neutralTeamScore={neutralTeamScore} primary={primary} totalGrade={totalGrade} key={game["Game ID"]} forecast={forecast} game={game} sport={sport} historyLabel={scoreHistoryLabel} now={now} splits={data.splits}
      scoreboardLines={datedGame && !replay ? data.scoreboardLines : undefined}
      gradeSources={datedGame ? gradeSources : undefined}
      restored={datedGame ? restorations.find(c => c.gameId === game["Game ID"] && Date.parse(c.tipoff) === Date.parse(game["Game Time"])
        && c.awayId === game["Away Team ID"] && c.homeId === game["Home Team ID"]) : undefined} />
      : <MissingForecastCard primary={primary} key={game["Game ID"]} game={game} splits={data.splits} sport={sport} />;
    const fallback = sport==="NCAAM" && datedGame && !replay
      ? ncaamLineFallbackView(game,data.scoreboardLines || [],data.splits,now,undefined,
        !!primary && !primary.evaluation) : undefined;
    const displayFallback = neutralTeamScore?.totalDisplay ? {...fallback,Total:neutralTeamScore.totalDisplay} : fallback;
    return !forecast ? <NcaamMobileMatchup fallback={displayFallback} teamScore={neutralTeamScore} primary={primary} totalGrade={totalGrade} historyLabel={scoreHistoryLabel} key={game["Game ID"]} sport={sport} game={game}>{scoreHistoryLabel && <p className="nbaSmall">{scoreHistoryLabel}</p>}{card}</NcaamMobileMatchup> : card;
  };
  const timedCards = (items: Row[]) => items.map((game, index) => <Fragment key={game["Game ID"]}>
    {sport === "NCAAM" && (index === 0 || time(items[index - 1]["Game Time"]) !== time(game["Game Time"])) && <h3 className="ncaamStartTime"><time dateTime={game["Game Time"]}>{time(game["Game Time"])}</time></h3>}
    {gameCard(game)}
  </Fragment>);
  return <section className={`nbaBoard${fullSlate && sport === "NCAAM" ? " ncaamSlateTrial" : ""}`}>
    <div className="nbaIntro"><h2>{fullSlate ? <><span className="ncaamTitleSport">{sport} </span>Projections</> : `${sport} Model Plays`}</h2></div>
    {replay && <p className="nbaSmall astraHistory">{REPLAY_LABEL} · Spread labels show what would have qualified. They were never issued as pregame grades.</p>}
    {fullSlate ? <>{timedCards(activeGames)}
      {completed.length ? <details className="completedGames" open={!activeGames.length}>
        <summary>Completed games <span>{completed.length}</span></summary>
        <div className="completedGamesList">{timedCards(completed)}</div>
      </details> : null}
    </> : qualified.map(forecast => <ForecastCard key={`${forecast.gameId}-${forecast.modelVersion}-${forecast.lockedAt}`}
      forecast={forecast} sport={sport} qualifiedOnly game={games.find(game => game["Game ID"] === forecast.gameId)} />)}
    {!fullSlate && !qualified.length && <div className="nbaCard">{latest.some(f => marketProjectionPending(f) || (sport === "NCAAM" && ncaamTrackingGradesPending(f)))
      ? `New ${sport} grades are pending. Updated projections are available in Projections.`
      : `No ${sport} model plays for this slate.`}</div>}
    {fullSlate && !games.length && <div className="nbaCard">No {sport} games have been collected for this date.</div>}
  </section>;
}

function ArchivedSlate({ data, picks = false }: { data: NbaMarketPayload; picks?: boolean }) {
  const sport = data.sport || "NBA", field = sport === "NCAAM" ? "ncaamMarket" : "nbaMarket";
  const current = data.date || data.games[0]?.Date || "", [date, setDate] = useState(current);
  const [archive, setArchive] = useState<{ date: string; data?: NbaMarketPayload; error?: boolean } | null>(null);
  const [retry, setRetry] = useState(0), dates = [...new Set([current, ...(data.availableDates || [])])].filter(Boolean).sort();
  const selected = dates.includes(date) ? date : current;
  useEffect(() => {
    if (selected === current) return;
    const controller = new AbortController(); setArchive({ date: selected });
    void fetch(`/api/sport-public-data?sport=${sport}&date=${selected}`, { signal: controller.signal }).then(async response => {
      const value = await response.json();
      if (!response.ok || !value.ok || value.today !== selected || !value[field]) throw new Error("Saved slate unavailable");
      if (!controller.signal.aborted) setArchive({ date: selected, data: value[field] });
    }).catch(() => { if (!controller.signal.aborted) setArchive({ date: selected, error: true }); });
    return () => controller.abort();
  }, [selected, current, retry, sport, field]);
  const view = selected === current ? data : archive?.date === selected ? archive.data : undefined;
  return <div className={sport === "NCAAM" && !picks ? "ncaamArchive" : undefined}><div className={picks ? "nbaControls" : "fullSlateDateControl"}><label><span className="nbaDateLabel">{picks ? `View ${sport} picks slate` : "Slate date"}</span> <select aria-label={picks ? `View ${sport} picks slate` : `View ${sport} projections`} value={selected} onChange={event => setDate(event.target.value)} disabled={!dates.length}>
    {dates.map(day => <option key={day} value={day}>{picks ? day : formatFullSlateDate(day)}</option>)}</select></label></div>
    {view ? <NbaLineupProvider lineups={view.lineups}>{picks ? <NbaEzpzPicks data={view} /> : <ModelSlate tab="Full Slate" data={view} slateDate={selected} />}</NbaLineupProvider> : <div className="nbaBoard"><p className="nbaCard" role={archive?.error ? "alert" : "status"}>
      {archive?.error ? <>The saved slate could not be loaded. <button type="button" onClick={() => setRetry(n => n + 1)}>Try again</button></> : `Loading saved ${sport} slate…`}</p></div>}</div>;
}

export default function NbaBoard({ tab, data }: { tab: string; data: NbaMarketPayload }) {
  const view = tab === "Public Betting Splits" ? <PublicSplits data={data} />
    : tab === "Signals" ? <Signals board={data.signals} />
    : tab === "Records" ? <Records data={data} />
    : tab === "EZPZ Picks" ? <NbaEzpzPicks data={data} />
    : tab === "Full Slate" ? <ArchivedSlate data={data} /> : <ModelSlate tab={tab} data={data} />;
  return <NbaLineupProvider lineups={data.lineups}>{view}</NbaLineupProvider>;
}
