"use client";
import type { ProjectionSpread } from "../lib/ncaamDec12Replay";
import type { GradeBadge } from "../lib/projectionGradeBadge";
import type { ReactNode } from "react";
import CompactMatchup, { type CompactMarket } from "./CompactMatchup";
import { ncaamProjectionAdjustments, type savedNcaamTeamScore } from "../lib/ncaamProjectionAdjustments";
import type { ncaamReversedTotalView } from "../lib/ncaamTotalDisplay";
import { projectionAdjustments } from "../lib/marketProjectionPolicy";
type Forecast = { away_score: number; home_score: number; spread_pick?: string; total_pick?: string; home_spread_edge: number | null; total_edge: number | null };
export default function NcaamMobileMatchup({ game, forecast, primary, teamScore, sport = "NCAAM", markets, badges, modelPlays = false, totalView, spreadProjection, historyLabel, children }: {
 teamScore?: ReturnType<typeof savedNcaamTeamScore>;
 primary?: ProjectionSpread; historyLabel?: string; game: Record<string,string>; forecast?: Forecast & {total?:number}; sport?: "NBA" | "NCAAM"; markets?: CompactMarket[]; badges?:Record<string,GradeBadge|undefined>; modelPlays?: boolean; spreadProjection?: {projection:string;adjustment?:number}; totalView?: ReturnType<typeof ncaamReversedTotalView>; children: ReactNode;
}) {
 const final = game.Completed === "TRUE" || game.Status === "STATUS_FINAL";
 const adjustments = sport === "NCAAM" ? totalView?.adjustments ?? ncaamProjectionAdjustments(forecast) : projectionAdjustments(forecast);
 const rows = markets || (forecast ? [{ name: "Spread", ...spreadProjection, selection: forecast.spread_pick || "No market line", detail: forecast.home_spread_edge == null ? "Edge unavailable" : `${Math.abs(forecast.home_spread_edge).toFixed(1)} pt edge` }, { name: "Total", selection: totalView?.pick ?? (forecast.total_pick || "No market line"), detail: totalView ? `${Math.abs(totalView.edge).toFixed(1)} pt edge` : forecast.total_edge == null ? "Edge unavailable" : `${Math.abs(forecast.total_edge).toFixed(1)} pt edge`, ...(totalView ? { projection: totalView.total.toFixed(1), adjustment: totalView.adjustments.total } : {}) }] : []);
 const score = primary?.evaluation?.score;
 const scoreAdjustments = primary ? teamScore?.adjustments : adjustments;
 const view = primary ? [primaryCompact(primary), ...rows.filter(m=>m.name!=="Spread").map(m=>primary.state==="Replay" ? m : ({
   ...m, projection:totalView?.total.toFixed(1) ?? forecast?.total?.toFixed(1), adjustment:final ? adjustments?.total : undefined
 }))] : rows;
 const stamp = Date.parse(game["Game Time"]);
 const inProgress = game.Status==="STATUS_IN_PROGRESS";
 const status = final ? "Final" : primary ? (primary.state==="Locked" ? "Saved pregame" : "Scheduled") : !forecast ? "Pending" : "Preview";
 const gameStatus = inProgress && !final && primary?.state==="Replay" ? "In progress" : status+(inProgress ? " · In progress" : "");
 const implied = teamScore && score ? ` · Astra implied (away / home) ${score.awayPoints.toFixed(1)} / ${score.homePoints.toFixed(1)}` : "";
 return <CompactMatchup historyLabel={historyLabel} id={game["Game ID"] || `${sport}-${game["Away Team"]}-${game["Home Team"]}`} sport={sport} away={game["Away Team"]} home={game["Home Team"]}
  scoreLabel={teamScore ? "Team model projection" : primary ? score ? "Implied score" : "Score unavailable" : undefined}
  awayScore={teamScore ? teamScore.away : primary ? score?.awayPoints : totalView?.awayScore ?? forecast?.away_score}
  homeScore={teamScore ? teamScore.home : primary ? score?.homePoints : totalView?.homeScore ?? forecast?.home_score}
  awayAdjustment={scoreAdjustments?.awayScore} homeAdjustment={scoreAdjustments?.homeScore}
  time={sport !== "NCAAM" || modelPlays ? Number.isFinite(stamp) ? new Date(stamp).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit"})+" ET" : "Time unavailable" : undefined}
  status={gameStatus+implied}
  markets={badges ? view.map(r=>({...r,badge:primary && r.name==="Spread" ? undefined : badges[r.name]})) : view} finalScore={final ? {away:game["Away Score"] || "—", home:game["Home Score"] || "—"} : undefined} returnLabel={modelPlays ? "Back to Model Plays" : "Back to slate"}>{children}</CompactMatchup>;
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
