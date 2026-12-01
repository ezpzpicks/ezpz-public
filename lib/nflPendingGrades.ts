import { loadFootballWeekSchedule } from "./footballScheduleSource";
import { readNflBoardForPending } from "./publicBoardSnapshot";
import { readMarketProjectionBundle } from "./marketProjectionStore";
import { readTursoDatasetByDateKeys } from "./tursoStore";
import { matchesAppliedNflQuote, matchesSchedule } from "./nflPublicGradeStore";
import { pendingNflPacket, etDate, gradeWindow, isPregame, type EvidenceRow } from "./nflPublicGrades";
import { nflKickoffIso } from "./footballWeeklyMarket";
import { nflTrendTeamKey as team } from "./nflTrendIdentity";
import { pendingGradeExpiry } from "./pendingGradeExpiry";

export function currentNflSlate(payload:EvidenceRow|null,date:string,finalIds:Set<string>,now:number):EvidenceRow[] {
  if (!payload?.ok || payload.sport!=="NFL" || payload.today!==date || date!==etDate(now) || payload.stale
    || payload.draftKings?.displayMode!=="LIVE" || payload.draftKings.stale || payload.publicBoard?.sourceStale!==false) return [];
  const slate:EvidenceRow[]=payload.slateToday || [];
  return slate.filter(b=>b.Date===date && b.Completed==="FALSE" && isPregame(b) && b["Market Tracking JSON"]
    && !finalIds.has(b["Game ID"]) && slate.filter(g=>g["Game ID"]===b["Game ID"]).length===1
    && now<gradeWindow(nflKickoffIso(date,b["Game Time"])).deadline);
}

export function pendingNflGrades(slate:EvidenceRow[],payload:EvidenceRow,date:string,forecasts:EvidenceRow[],
  natives:EvidenceRow[],latest:EvidenceRow[],scheduleRows:EvidenceRow[],now:number) {
  return slate.flatMap(b=>{
    try {
      const tip=nflKickoffIso(date,b["Game Time"]), a=team(b["Away Team"]), h=team(b["Home Team"]);
      const sameGame=(away:string,home:string)=>team(away)===a && team(home)===h;
      const fs=forecasts.filter(f=>f.tipoff===tip && sameGame(f.away_team,f.home_team));
      if (fs.length!==1) return [];
      const f=fs[0], t=f.market_tracking;
      const ns=natives.filter(n=>n["Game ID"]===f.gameId && Date.parse(n["Build At"])===Date.parse(t.baseline_captured_at));
      if (ns.length!==1) return [];
      const native=ns[0], raw=latest.filter(r=>r.Source==="ScoresAndOdds" && ["Spread","Total"].includes(r.Market)
        && r.Date===date && sameGame(r["Away Team"],r["Home Team"]));
      if (raw.length!==4 || !raw[0]["Game Key"] || !raw.every(r=>r["Game Key"]===raw[0]["Game Key"])
        || !matchesAppliedNflQuote(t,raw,native,date)) return [];
      const weekly=raw.map(r=>JSON.parse(r["Details JSON"]));
      const pub=(payload.trendPlays||[]).filter((p:EvidenceRow)=>p.date===date && sameGame(p.awayTeam,p.homeTeam)
        && ["Spread","Total"].includes(p.market));
      const c=pendingNflPacket(native,b,f,pub,weekly,now);
      if (!c?.markets.length) return [];
      const schedule=scheduleRows.filter((s:EvidenceRow)=>s["Game ID"]===c.gameId);
      if (schedule.length!==1 || !matchesSchedule(c,schedule[0])) return [];
      const expiresAt=pendingGradeExpiry(Date.parse(tip),Date.parse(c.confirmedAt));
      return [{gameId:c.gameId,away:c.away,home:c.home,date,tipoff:tip,confirmedAt:c.confirmedAt,expiresAt,markets:c.markets}];
    } catch { return []; }
  });
}

export async function readPendingNflGrades(date:string,published:{gameId:string}[],now:number) {
  if (date!==etDate(now) || process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED==="1") return [];
  const payload=await readNflBoardForPending(date,now);
  const slate=currentNflSlate(payload,date,new Set(published.map(c=>c.gameId)),now);
  if (!slate.length) return [];
  const [bundle,daily,previews,latest,schedule]=await Promise.all([readMarketProjectionBundle("NFL",[date],now),
    readTursoDatasetByDateKeys("NFL","daily_slate",[date]),readTursoDatasetByDateKeys("NFL","game_previews",[date]),
    readTursoDatasetByDateKeys("NFL","weekly_market_trends",[date]),loadFootballWeekSchedule("NFL",date,date,true)]);
  // The NFL producer writes both tables on its early pass. The daily copy suppresses
  // legacy grade labels, while both carry the original model. Prefer the daily build.
  const dailyIds=new Set(daily.filter(r=>r["Model Version"] && r["Build At"]).map(r=>r["Game ID"]));
  const natives=[...daily.filter(r=>dailyIds.has(r["Game ID"])),...previews.filter(r=>!dailyIds.has(r["Game ID"]))];
  return pendingNflGrades(slate,payload,date,bundle.forecasts,natives,latest,schedule,now);
}
