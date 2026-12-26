import { NCAAF_PROGRESSIVE, eligibleDay, spreadOutcome } from "./ncaafProgressive";
import { ncaafPaperOutcome } from "./ncaafStandalone";
import { footballTeamKey } from "./footballTeamTrends";

// Only call with validated saved market projection receipts from readMarketProjectionBundle.
// A schedule mismatch, missing final, or duplicate cannot become a settled grade.
export function ncaafCurrentRecords(forecasts:Record<string,any>[],schedule:Record<string,string>[],now:number) {
  return forecasts.flatMap(f=>{
    const t=f.market_tracking, p=t?.progressive, base=t?.baseline;
    const date=base?.date, tip=Date.parse(f.tipoff);
    if(f.modelVersion!==NCAAF_PROGRESSIVE || !t?.final_pregame || !p || !base ||
      typeof date!=="string" || !eligibleDay(date) || p.gameId!==f.gameId || !Number.isFinite(tip) ||
      Date.parse(t.published_at)>=tip || Date.parse(t.published_at)>now ||
      forecasts.filter(other=>other.gameId===f.gameId&&other.market_tracking?.baseline?.date===date).length!==1) return [];
    const key=(n:string)=>footballTeamKey(n,"NCAAF");
    const matches=schedule.filter(g=>g["Game ID"]===f.gameId && g.Date===date &&
      Date.parse(g["Source Game Time"]||g["Game Time"])===tip &&
      !!key(f.away_team) && !!key(f.home_team) &&
      key(g["Away Team"])===key(f.away_team) && key(g["Home Team"])===key(f.home_team));
    const row=matches.length===1?matches[0]:undefined;
    const stamp=Date.parse(row?.["Result Updated"]??"");
    const final=row?.Completed==="TRUE" && row.Status==="STATUS_FINAL" && now>=tip &&
      stamp>tip && stamp<=now && [row["Away Score"],row["Home Score"]].every(s=>/^\d+$/.test(s));
    const results=[];
    const common={date,game:f.away_team+" @ "+f.home_team,grade:"Primary"};
    if(p.status==="locked" && Number.isFinite(p.line) && ["away","home"].includes(p.side)) results.push({
      ...common,id:date+"|"+f.gameId+"|Spread",market:"Spread",selection:f.spread_pick,
      result:final?spreadOutcome(p.side,p.line,row!["Away Score"],row!["Home Score"])??"Pending":"Pending",
    });
    const total=p.totalGrade;
    if(total?.status==="locked" && Number.isFinite(total.line) && ["Over","Under"].includes(total.side)) results.push({
      ...common,id:date+"|"+f.gameId+"|Total",market:"Total",selection:total.side+" "+total.line,
      result:final?ncaafPaperOutcome("Total",{tier:"B",status:"locked",side:total.side==="Over"?"over":"under",
        line:total.line,odds:total.odds??-110,edge:0},row!["Away Score"],row!["Home Score"])??"Pending":"Pending",
    });
    return results;
  });
}
