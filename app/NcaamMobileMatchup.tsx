"use client";
import ConfidenceTierBadge from "./ConfidenceTierBadge";
import { ncaamTotalLabel, ncaamTotalMatches, type NcaamTotalCard } from "../lib/ncaamTotalsPublic";
import type { ncaamLineFallbackView } from "../lib/ncaamLineFallbackView";
import type { ProjectionSpread } from "../lib/ncaamDec12Replay";
import { primaryGradeWindow } from "../lib/ncaamGradeWindow";
import { validNcaamRecovery } from "../lib/ncaamPregameRecovery";
import type { GradeBadge } from "../lib/projectionGradeBadge";
import type { ReactNode } from "react";
import { NcaamSpreadLabel, TeamLogoName } from "./TeamLogoName";
import CompactMatchup, { savedNumber, type CompactMarket } from "./CompactMatchup";
import { ncaamProjectionAdjustments, type savedNcaamTeamScore } from "../lib/ncaamProjectionAdjustments";
import type { ncaamReversedTotalView } from "../lib/ncaamTotalDisplay";
import { projectionAdjustments } from "../lib/marketProjectionPolicy";
type Forecast = { away_score: number; home_score: number; spread_pick?: string; total_pick?: string; home_spread_edge: number | null; total_edge: number | null };
type Fallback = ReturnType<typeof ncaamLineFallbackView>;
export default function NcaamMobileMatchup({ fallback, game, forecast, primary, teamScore, sport = "NCAAM", markets, badges, modelPlays = false, totalView, totalGrade, spreadProjection, historyLabel, children }: {
 fallback?:Fallback; teamScore?: ReturnType<typeof savedNcaamTeamScore>;
 primary?: ProjectionSpread; historyLabel?: string; game: Record<string,string>; forecast?: Forecast & {total?:number}; sport?: "NBA" | "NCAAM"; markets?: CompactMarket[]; badges?:Record<string,GradeBadge|undefined>; modelPlays?: boolean; spreadProjection?: {projection:string;adjustment?:number}; totalView?: ReturnType<typeof ncaamReversedTotalView>; totalGrade?:NcaamTotalCard; children: ReactNode;
}) {
 const lockedTotal=sport==="NCAAM" && !modelPlays && totalGrade && ncaamTotalMatches(totalGrade,game) ? totalGrade : undefined;
 const final = game.Completed === "TRUE" || game.Status === "STATUS_FINAL";
 if (primary && sport === "NCAAM" && !modelPlays) {
   return <NcaamAstraCard fallback={fallback} game={game} view={primary} teamScore={teamScore} final={final}
     lockedTotal={lockedTotal} totalPick={totalView?.pick ?? forecast?.total_pick} totalEdge={totalView?.edge ?? forecast?.total_edge}>{children}</NcaamAstraCard>;
 }
 const adjustments = sport === "NCAAM"
   ? modelPlays ? ncaamProjectionAdjustments(forecast) : null
   : projectionAdjustments(forecast);
 const rows = markets || (forecast ? [{ name: "Spread", ...spreadProjection, selection: forecast.spread_pick || "No market line", detail: forecast.home_spread_edge == null ? "Edge unavailable" : `${Math.abs(forecast.home_spread_edge).toFixed(1)} pt edge` }, { name: "Total", selection: totalView?.pick ?? (forecast.total_pick || "No market line"), detail: totalView ? `${Math.abs(totalView.edge).toFixed(1)} pt edge` : forecast.total_edge == null ? "Edge unavailable" : `${Math.abs(forecast.total_edge).toFixed(1)} pt edge`, ...(totalView ? { projection: totalView.total.toFixed(1), adjustment: adjustments?.total } : {}) }] : []);
 const visibleRows = fallback && !modelPlays ? (rows.length ? rows.map(row => {
   const v = fallback[row.name as "Spread"|"Total"];
   return v && !badges?.[row.name] ? {...row, selection:v.selection,detail:v.detail} : row;
 }) : (["Spread","Total"] as const).flatMap(name => fallback[name]
   ? [{name,selection:fallback[name]!.selection,detail:fallback[name]!.detail}] : [])) : rows;
 const totalRow:CompactMarket|undefined=lockedTotal ? {name:"Total",selection:ncaamTotalLabel(lockedTotal),
   astraLetter:lockedTotal.grade,confidenceTier:lockedTotal.confidenceTier?.tier,detail:`${Math.abs(lockedTotal.edge).toFixed(1)} pt edge`,
   probabilityText:`Cover Probability: ${(100*lockedTotal.probability).toFixed(1)}%`} : undefined;
 const compactRows=totalRow ? [...visibleRows.filter(r=>r.name!=="Total"),totalRow] : visibleRows;
 const stamp = Date.parse(game["Game Time"]);
 const inProgress = game.Status==="STATUS_IN_PROGRESS";
 const astra = !modelPlays && game.Date >= "2026-12-13";
 const status = final ? "Final" : !forecast ? "Pending" : astra ? "Saved projection" : "Preview";
 return <CompactMatchup astra={astra} historyLabel={historyLabel} id={game["Game ID"] || `${sport}-${game["Away Team"]}-${game["Home Team"]}`} sport={sport} away={game["Away Team"]} home={game["Home Team"]}
  awayScore={totalView?.awayScore ?? forecast?.away_score}
  homeScore={totalView?.homeScore ?? forecast?.home_score}
  awayAdjustment={adjustments?.awayScore} homeAdjustment={adjustments?.homeScore}
  time={astra || sport !== "NCAAM" || modelPlays ? Number.isFinite(stamp) ? new Date(stamp).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit"})+" ET" : "Time unavailable" : undefined}
  status={status+(inProgress ? " · In progress" : "")}
  markets={badges ? compactRows.map(r=>({...r,badge:badges[r.name]})) : compactRows} finalScore={final ? {away:game["Away Score"] || "—", home:game["Home Score"] || "—"} : undefined} returnLabel={modelPlays ? "Back to Model Plays" : "Back to slate"}>{children}</CompactMatchup>;
}

/** Both widths use the NFL Astra layout. Scores and eligibility stay sport-specific. */
function NcaamAstraCard({ fallback, game, view, teamScore, final, totalPick, totalEdge, lockedTotal, children }: {
  fallback?:Fallback; game: Record<string,string>; view: ProjectionSpread; teamScore?: ReturnType<typeof savedNcaamTeamScore>;
  final: boolean; lockedTotal?:NcaamTotalCard; totalPick?: string; totalEdge?: number | null; children: ReactNode;
}) {
  const spread = primaryCompact(view);
  const implied = view.evaluation?.score;
  const spreadQuote = implied ? undefined : fallback?.Spread;
  const progressive = view.policy==="ncaam-progressive-v2" && implied?.totalLine != null;
  const retainedSpread = view.state==="Preview" && view.lastSavedPreview;
  const progressTotal = progressive && !retainedSpread;
  const totalQuote = progressTotal || lockedTotal ? undefined : fallback?.Total;
  if (progressTotal) {
    totalEdge=implied!.total-implied!.totalLine!;
    totalPick=(totalEdge>0 ? "Over " : totalEdge<0 ? "Under " : "Even ")+implied!.totalLine;
  }
  if (lockedTotal) { totalPick=ncaamTotalLabel(lockedTotal); totalEdge=lockedTotal.edge; }
  const live = !final && game.Status === "STATUS_IN_PROGRESS";
  const actual = [savedNumber(game["Away Score"]), savedNumber(game["Home Score"])];
  const showActual = (final || live) && actual.every(value => value !== null);
 const status = final ? "Final" : live ? "In progress" : view.state === "Locked" ? "Pregame lock"
    : view.state === "Preview" ? "Pending" : view.state === "Unavailable" ? (spreadQuote || totalQuote ? "Projection only" : "Awaiting inputs") : "Scheduled";
  const stamp = Date.parse(game["Game Time"]);
  const clock = Number.isFinite(stamp) ? new Date(stamp).toLocaleTimeString("en-US", {
    timeZone: "America/New_York", hour: "numeric", minute: "2-digit",
  }) + " ET" : "Time unavailable";
  // The headline score and spread must use the same Astra evaluation.
  const astraScore = implied && Number.isFinite(implied.awayPoints) && implied.awayPoints > 0
    && Number.isFinite(implied.homePoints) && implied.homePoints > 0 ? implied : undefined;
  const scores = astraScore ? [astraScore.awayPoints, astraScore.homePoints] : [teamScore?.away, teamScore?.home];
  const scoreLabel = astraScore ? (astraScore.combinedHome == null ? "Market implied" : "Astra implied")
    : teamScore ? "Team projection" : "Score unavailable";
  const side = implied?.side;
  const exact = implied && view.state !== "Unavailable" && (side === "Away" || side === "Home")
    && Number.isFinite(implied.homeLine) && implied.line === (side === "Home" ? implied.homeLine : -implied.homeLine);
  const modelPercent = (p: number | null | undefined) => {
    if (!exact || typeof p !== "number" || !(p > 0 && p < 1)) return null;
    return ((side === "Away" ? 1 - p : p) * 100).toFixed(1)+"%";
  };
  const market = modelPercent(implied?.marketHome), combined = modelPercent(implied?.combinedHome);
  const money = exact ? (side === "Home" ? implied.homeMoney : implied.awayMoney) : null;
  const pendingPrimary = !final && game.Status === "STATUS_SCHEDULED" && view.state === "Preview"
    && view.evaluation?.score.classification === "Primary" && implied?.combinedHome != null;
  const visibleSpreadTier = pendingPrimary && view.state==="Preview" ? view.pendingConfidenceTier?.tier
    : spread.astraPrimary && view.state==="Locked" ? view.confidenceTier?.tier : undefined;
  return <article className="ncaamAstra" data-game-id={game["Game ID"]} data-primary={!!spread.astraPrimary || pendingPrimary || !!lockedTotal}
    aria-label={view.away+" at "+view.home}>
    <div className="nflAstraMeta"><span>{clock}</span><span>{status}</span></div>
    <div className="nflAstraScore">
      <span>Matchup</span>
      <span title={astraScore ? primaryLabel(view) : scoreLabel}>{scoreLabel}</span>
      {showActual && <span aria-label={final ? "Final score" : "Current score"}>{final ? "Final" : "Live"}</span>}
    </div>
    {[view.away, view.home].map((team, i) => <div key={team} className="nflAstraScore">
      <TeamLogoName sport="NCAAM" team={team} compact />
      <strong className="ncaamAstraPoints">{scores[i]?.toFixed(1) ?? "—"}</strong>
      {showActual && <strong>{actual[i]}</strong>}
    </div>)}
    <div className="nflAstraMarkets">
      <section aria-label="Spread projection">
        <div className="nflAstraLabel">Spread{(spread.astraPrimary || pendingPrimary) && <span className="astraPrimaryBadge">{pendingPrimary ? "Pending" : "Graded Play"}{!visibleSpreadTier && implied?.letter ? " · "+implied.letter : ""}</span>}<ConfidenceTierBadge tier={visibleSpreadTier} provisional={pendingPrimary}/></div>
        <strong title={spreadQuote?.selection ?? spread.selection} aria-label={spreadQuote?.selection ?? spread.selection}>
          {side === "Away" || side === "Home"
            ? <NcaamSpreadLabel teamId={game[side+" Team ID"]} team={game[side+" Team"]} selection={spread.selection} />
            : spreadQuote?.selection ?? spread.selection}
        </strong>
        {spreadQuote?.detail && <div>{spreadQuote.detail}</div>}
        {view.state==="Preview" && view.lastSavedPreview && view.evaluation && <div className="nbaSmall">Last saved · {new Date(view.evaluation.quoteAt).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit"})} ET</div>}
        {implied && <div>{spread.detail}{market && <span style={{display:"block"}}>Model 1: {market}</span>}
          {combined && <span style={{display:"block"}}>Model 2: {combined}</span>}
          {progressive && implied?.money!=null && implied.tickets!=null
            ? <span style={{display:"block"}}>Spread money: {implied.money}% · Bets: {implied.tickets}%</span>
            : typeof money==="number" && money>=0 && money<=100 && <span style={{display:"block"}}>Spread money: {money}% (needs &lt;50%)</span>}</div>}
        {implied?.combinedHome === null && <div>{spread.grade}</div>}
      </section>
      <section aria-label="Total projection">
        <div className="nflAstraLabel">Total{lockedTotal && <span className="astraPrimaryBadge">Graded Play{!lockedTotal.confidenceTier && " · "+lockedTotal.grade}</span>}<ConfidenceTierBadge tier={lockedTotal?.confidenceTier?.tier}/></div>
        <strong>{totalQuote?.selection ?? (totalPick || "Unavailable")}</strong>
        {totalQuote ? (totalQuote.detail && <div>{totalQuote.detail}</div>)
          : totalEdge != null && <div>{Math.abs(totalEdge).toFixed(1)} pt edge</div>}
        {lockedTotal && <div>Cover Probability: {(100*lockedTotal.probability).toFixed(1)}%</div>}
      </section>
    </div>
    <details>
      <summary>Matchup details</summary>
      {astraScore ? <p>{scoreLabel} score uses the posted total of {astraScore.total}; the Total tile uses a separate forecast.</p>
        : !teamScore && <p>{primaryLabel(view)}</p>}
      {astraScore && teamScore && <p>Team model (away / home) · {teamScore.away.toFixed(1)} / {teamScore.home.toFixed(1)}</p>}
      {children}
    </details>
  </article>;
}

// Presentation only. Never infer eligibility from a rounded edge or probability.
function isPrimaryTile(v:ProjectionSpread) {
  if (v.evaluation?.score.combinedHome == null) return false;
  if (v.state==="Replay") return v.replayPrimary===true;
  if (v.state!=="Locked" || v.grade!=="Primary" || v.evaluation.score.classification!=="Primary" || !v.sealedAt)
    return false;
  const { earliestFinal, decision, sealBy } = primaryGradeWindow(v.date,v.tipoff);
  const quote=Date.parse(v.evaluation.quoteAt), lock=Date.parse(v.evaluation.lockedAt ?? ""), seal=Date.parse(v.sealedAt);
  return (v.policy==="ncaam-primary-spread-v1" || v.policy==="ncaam-progressive-v2")
    && (v.evaluation.recovery ? validNcaamRecovery(v.evaluation.recovery,v.date,v.tipoff,
      v.evaluation.quoteAt,v.evaluation.lockedAt??"",seal,Date.now())
      : earliestFinal <= quote && quote <= decision && quote <= lock && lock <= seal && seal <= sealBy);
}

const primaryStatus = (v:ProjectionSpread) => !v.evaluation || v.state==="Unavailable" ? "Unavailable"
  : v.state==="Preview" ? "Pending preview"
  : v.state==="Market only" || v.evaluation.score.combinedHome===null ? "Market only · Ineligible"
  : v.state==="Replay" ? undefined
  : v.evaluation.score.classification==="Watch" ? "Watch · Ungraded" : "No grade";
export const primaryLabel = (v:ProjectionSpread) => v.evaluation
  ? v.policy==="ncaam-progressive-v2" && v.evaluation.score.totalLine != null ? "Progressive projection with venue adjustments" : "Score implied by market total "+v.evaluation.score.total
  : "Spread and score unavailable";
export function primaryCompact(v:ProjectionSpread, graded=false):CompactMarket {
  const s=v.evaluation?.score;
  if (!s) return {name:"Spread",selection:"Unavailable",detail:v.state==="Replay" ? "No matching frozen pregame market." : v.reason};
  const away=s.side==="Away";
  const selection=s.side==="Even" ? "Even" : (away?v.away:v.home)+" "+(s.line>0?"+":"")+s.line;
  if (!graded) {
    const astraPrimary=isPrimaryTile(v);
    return {name:"Spread",selection,astraPrimary,grade:astraPrimary ? undefined : primaryStatus(v),
      detail:Math.abs(s.edge).toFixed(2)+(v.policy==="ncaam-progressive-v2" && s.edge<0 ? " pts against this side" : " pt edge")};
  }

  // Graded Plays keeps its existing evidence and pricing display.
  const projected=away ? -s.homeSpread : s.homeSpread;
  const odds=v.evaluation?.odds && v.evaluation.oddsBasis ? v.evaluation.odds : "-110";
  return {name:"Spread",selection,projection:(projected>0?"+":"")+projected.toFixed(2),
    detail:(s.combinedHome===null?"Market only":"Blended")+" home cover "+(100*s.homeCover).toFixed(2)+"% · Odds "+odds};
}
