"use client";

import type { ProjectionSpread } from "../lib/ncaamDec12Replay";
import type { GradeBadge } from "../lib/projectionGradeBadge";
import type { ReactNode } from "react";
import { NcaamSpreadLabel, TeamLogoName } from "./TeamLogoName";
import CompactMatchup, { savedNumber, type CompactMarket } from "./CompactMatchup";
import { ncaamProjectionAdjustments, type savedNcaamTeamScore } from "../lib/ncaamProjectionAdjustments";
import type { ncaamReversedTotalView } from "../lib/ncaamTotalDisplay";
import { projectionAdjustments } from "../lib/marketProjectionPolicy";
type Forecast = { away_score: number; home_score: number; spread_pick?: string; total_pick?: string; home_spread_edge: number | null; total_edge: number | null };
export default function NcaamMobileMatchup({ game, forecast, primary, teamScore, sport = "NCAAM", markets, badges, modelPlays = false, totalView, spreadProjection, historyLabel, children }: {
 teamScore?: ReturnType<typeof savedNcaamTeamScore>;
 primary?: ProjectionSpread; historyLabel?: string; game: Record<string,string>; forecast?: Forecast & {total?:number}; sport?: "NBA" | "NCAAM"; markets?: CompactMarket[]; badges?:Record<string,GradeBadge|undefined>; modelPlays?: boolean; spreadProjection?: {projection:string;adjustment?:number}; totalView?: ReturnType<typeof ncaamReversedTotalView>; children: ReactNode;
}) {
 const final = game.Completed === "TRUE" || game.Status === "STATUS_FINAL";
 if (primary && sport === "NCAAM" && !modelPlays) {
   return <NcaamAstraCard game={game} view={primary} teamScore={teamScore} final={final}
     totalPick={totalView?.pick ?? forecast?.total_pick} totalEdge={totalView?.edge ?? forecast?.total_edge}>{children}</NcaamAstraCard>;
 }
 const adjustments = sport === "NCAAM"
   ? modelPlays ? ncaamProjectionAdjustments(forecast) : null
   : projectionAdjustments(forecast);
 const rows = markets || (forecast ? [{ name: "Spread", ...spreadProjection, selection: forecast.spread_pick || "No market line", detail: forecast.home_spread_edge == null ? "Edge unavailable" : `${Math.abs(forecast.home_spread_edge).toFixed(1)} pt edge` }, { name: "Total", selection: totalView?.pick ?? (forecast.total_pick || "No market line"), detail: totalView ? `${Math.abs(totalView.edge).toFixed(1)} pt edge` : forecast.total_edge == null ? "Edge unavailable" : `${Math.abs(forecast.total_edge).toFixed(1)} pt edge`, ...(totalView ? { projection: totalView.total.toFixed(1), adjustment: adjustments?.total } : {}) }] : []);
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
  markets={badges ? rows.map(r=>({...r,badge:badges[r.name]})) : rows} finalScore={final ? {away:game["Away Score"] || "—", home:game["Home Score"] || "—"} : undefined} returnLabel={modelPlays ? "Back to Model Plays" : "Back to slate"}>{children}</CompactMatchup>;
}

/** Both widths use the NFL Astra layout. Scores and eligibility stay sport-specific. */
function NcaamAstraCard({ game, view, teamScore, final, totalPick, totalEdge, children }: {
  game: Record<string,string>; view: ProjectionSpread; teamScore?: ReturnType<typeof savedNcaamTeamScore>;
  final: boolean; totalPick?: string; totalEdge?: number | null; children: ReactNode;
}) {
  const spread = primaryCompact(view);
  const implied = view.evaluation?.score;
  const live = !final && game.Status === "STATUS_IN_PROGRESS";
  const actual = [savedNumber(game["Away Score"]), savedNumber(game["Home Score"])];
  const showActual = (final || live) && actual.every(value => value !== null);
 const status = final ? "Final" : live ? "In progress" : view.state === "Locked" ? "Pregame lock"
    : view.state === "Preview" ? "Pending" : view.state === "Unavailable" ? "Awaiting inputs" : "Scheduled";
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
  // PrimarySpread already reports the favored side of each individual model.
  // Only the Home probability is directly saved when that model favors the opposite side.
  const modelPercent = (p: number | null | undefined) => {
    if (!exact || typeof p !== "number" || !(p > 0 && p < 1)) return null;
    if (side === "Away" && p >= .5) return null;
    return ((side === "Home" ? p : Math.max(p, 1-p))*100).toFixed(1)+"%";
  };
  const market = modelPercent(implied?.marketHome), combined = modelPercent(implied?.combinedHome);
  const money = exact ? (side === "Home" ? implied.homeMoney : implied.awayMoney) : null;
  const pendingPrimary = !final && game.Status === "STATUS_SCHEDULED" && view.state === "Preview"
    && view.evaluation?.score.classification === "Primary" && implied?.combinedHome != null;
  return <article className="ncaamAstra" data-game-id={game["Game ID"]} data-primary={!!spread.astraPrimary || pendingPrimary}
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
        <div className="nflAstraLabel">Spread{(spread.astraPrimary || pendingPrimary) && <span className="astraPrimaryBadge">{pendingPrimary ? "Pending" : "Graded Play"}</span>}</div>
        <strong title={spread.selection} aria-label={spread.selection}>
          {side === "Away" || side === "Home"
            ? <NcaamSpreadLabel teamId={game[side+" Team ID"]} team={game[side+" Team"]} selection={spread.selection} />
            : spread.selection}
        </strong>
        {implied && <div>{spread.detail}{market && <span style={{display:"block"}}>Market model cover: {market}</span>}
          {combined && <span style={{display:"block"}}>Combined model cover: {combined}</span>}
          {typeof money==="number" && money>=0 && money<=100 && <span style={{display:"block"}}>Spread money: {money}% (needs &lt;50%)</span>}</div>}
        {implied?.combinedHome === null && <div>{spread.grade}</div>}
      </section>
      <section aria-label="Total projection">
        <div className="nflAstraLabel">Total</div>
        <strong>{totalPick || "Unavailable"}</strong>
        {totalEdge != null && <div>{Math.abs(totalEdge).toFixed(1)} pt edge</div>}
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
  const seal=Date.parse(v.sealedAt), tip=Date.parse(v.tipoff);
  return v.policy==="ncaam-primary-spread-v1" && seal>=tip-20*60_000 && seal<=tip-15*60_000;
}

const primaryStatus = (v:ProjectionSpread) => !v.evaluation || v.state==="Unavailable" ? "Unavailable"
  : v.state==="Preview" ? "Pending preview"
  : v.state==="Market only" || v.evaluation.score.combinedHome===null ? "Market only · Ineligible"
  : v.state==="Replay" ? undefined
  : v.evaluation.score.classification==="Watch" ? "Watch · Ungraded" : "No grade";
export const primaryLabel = (v:ProjectionSpread) => v.evaluation
  ? "Score implied by market total "+v.evaluation.score.total
  : "Spread and score unavailable";
export function primaryCompact(v:ProjectionSpread, graded=false):CompactMarket {
  const s=v.evaluation?.score;
  if (!s) return {name:"Spread",selection:"Unavailable",detail:v.state==="Replay" ? "No matching frozen pregame market." : v.reason};
  const away=s.side==="Away";
  const selection=s.side==="Even" ? "Even" : (away?v.away:v.home)+" "+(s.line>0?"+":"")+s.line;
  if (!graded) {
    const astraPrimary=isPrimaryTile(v);
    return {name:"Spread",selection,astraPrimary,grade:astraPrimary ? undefined : primaryStatus(v),
      detail:Math.abs(s.edge).toFixed(2)+" pt edge"};
  }

  // Graded Plays keeps its existing evidence and pricing display.
  const projected=away ? -s.homeSpread : s.homeSpread;
  const odds=v.evaluation?.odds && v.evaluation.oddsBasis ? v.evaluation.odds : "-110";
  return {name:"Spread",selection,projection:(projected>0?"+":"")+projected.toFixed(2),
    detail:(s.combinedHome===null?"Market only":"Blended")+" home cover "+(100*s.homeCover).toFixed(2)+"% · Odds "+odds};
}
