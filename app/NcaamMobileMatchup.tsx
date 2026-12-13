"use client";
import { REPLAY_LABEL, type ProjectionSpread } from "../lib/ncaamDec12Replay";
import type { GradeBadge } from "../lib/projectionGradeBadge";
import type { ReactNode } from "react";
import CompactMatchup, { type CompactMarket } from "./CompactMatchup";
import { ncaamProjectionAdjustments } from "../lib/ncaamProjectionAdjustments";
import type { ncaamReversedTotalView } from "../lib/ncaamTotalDisplay";
import { projectionAdjustments } from "../lib/marketProjectionPolicy";
type Forecast = { away_score: number; home_score: number; spread_pick?: string; total_pick?: string; home_spread_edge: number | null; total_edge: number | null };
export default function NcaamMobileMatchup({ game, forecast, primary, sport = "NCAAM", markets, badges, modelPlays = false, totalView, spreadProjection, historyLabel, children }: {
 primary?: ProjectionSpread; historyLabel?: string; game: Record<string,string>; forecast?: Forecast & {total?:number}; sport?: "NBA" | "NCAAM"; markets?: CompactMarket[]; badges?:Record<string,GradeBadge|undefined>; modelPlays?: boolean; spreadProjection?: {projection:string;adjustment?:number}; totalView?: ReturnType<typeof ncaamReversedTotalView>; children: ReactNode;
}) {
 const final = game.Completed === "TRUE" || game.Status === "STATUS_FINAL";
 const adjustments = sport === "NCAAM" ? totalView?.adjustments ?? ncaamProjectionAdjustments(forecast) : projectionAdjustments(forecast);
 const rows = markets || (forecast ? [{ name: "Spread", ...spreadProjection, selection: forecast.spread_pick || "No market line", detail: forecast.home_spread_edge == null ? "Edge unavailable" : `${Math.abs(forecast.home_spread_edge).toFixed(1)} pt edge` }, { name: "Total", selection: totalView?.pick ?? (forecast.total_pick || "No market line"), detail: totalView ? `${Math.abs(totalView.edge).toFixed(1)} pt edge` : forecast.total_edge == null ? "Edge unavailable" : `${Math.abs(forecast.total_edge).toFixed(1)} pt edge`, ...(totalView ? { projection: totalView.total.toFixed(1), adjustment: totalView.adjustments.total } : {}) }] : []);
 const score = primary?.evaluation?.score;
 const view = primary ? [primaryCompact(primary), ...rows.filter(m=>m.name!=="Spread").map(m=>primary.state==="Replay" ? m : ({
   ...m, projection:totalView?.total.toFixed(1) ?? forecast?.total?.toFixed(1), adjustment:adjustments?.total
 }))] : rows;
 const stamp = Date.parse(game["Game Time"]);
 return <CompactMatchup historyLabel={primary ? [primaryLabel(primary),historyLabel].filter(Boolean).join(" · ") : historyLabel} id={game["Game ID"] || `${sport}-${game["Away Team"]}-${game["Home Team"]}`} sport={sport} away={game["Away Team"]} home={game["Home Team"]}
  scoreLabel={primary?.state==="Replay" ? score ? "Implied score" : "Score unavailable" : undefined}
  awayScore={primary ? score?.awayPoints : totalView?.awayScore ?? forecast?.away_score}
  homeScore={primary ? score?.homePoints : totalView?.homeScore ?? forecast?.home_score}
  awayAdjustment={primary ? undefined : adjustments?.awayScore} homeAdjustment={primary ? undefined : adjustments?.homeScore}
  time={sport !== "NCAAM" || modelPlays ? Number.isFinite(stamp) ? new Date(stamp).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit"})+" ET" : "Time unavailable" : undefined}
  status={`${final ? "Final" : primary?.state==="Replay" ? "Replay" : primary ? (primary.state==="Locked" ? "Saved pregame" : "Scheduled") : !forecast ? "Pending" : "Preview"}${game.Status === "STATUS_IN_PROGRESS" ? " · In progress" : ""}`}
  markets={badges ? view.map(r=>({...r,badge:primary && r.name==="Spread" ? undefined : badges[r.name]})) : view} finalScore={final ? {away:game["Away Score"] || "—", home:game["Home Score"] || "—"} : undefined} returnLabel={modelPlays ? "Back to Model Plays" : "Back to slate"}>{children}</CompactMatchup>;
}

export const primaryStatus = (v:ProjectionSpread) => v.state==="Replay"
  ? !v.evaluation ? "Unavailable" : v.evaluation.score.combinedHome===null ? "Market only · Ineligible"
    : v.replayPrimary ? "Replay Primary" : "Replay only"
  : v.grade ?? (v.state==="Preview" ? "Pending preview"
  : v.state==="Market only" ? "Market only · Ineligible"
  : v.state==="Unavailable" ? "Unavailable"
  : v.evaluation?.score.classification==="Watch" ? "Watch · Ungraded" : "No grade");
export const primaryLabel = (v:ProjectionSpread) => v.state==="Replay"
  ? REPLAY_LABEL + (v.evaluation ? " · Implied by posted total "+v.evaluation.score.total : " · Spread and score unavailable")
  : v.evaluation
  ? "Score implied by market total "+v.evaluation.score.total
  : "Spread projection unavailable";
export function primaryCompact(v:ProjectionSpread):CompactMarket {
  const s=v.evaluation?.score;
  if (!s) return {name:"Spread",selection:"Unavailable",detail:v.reason};
  const away=s.side==="Away", projected=away ? -s.homeSpread : s.homeSpread;
  const selection=s.side==="Even" ? "Even" : (away?v.away:v.home)+" "+(s.line>0?"+":"")+s.line;
  const odds=v.evaluation?.odds && v.evaluation.oddsBasis ? v.evaluation.odds : "-110";
  return {name:"Spread",selection,projection:(projected>0?"+":"")+projected.toFixed(2),
    detail:(s.combinedHome===null?"Market only":"Blended")+" home cover "+(100*s.homeCover).toFixed(2)+"% · Odds "+odds,
    grade:primaryStatus(v)};
}
