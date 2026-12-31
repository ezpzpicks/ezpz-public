import { validNcaafRecovery } from "./ncaafPregameRecovery";
import { NCAAF_PROGRESSIVE, eligibleDay, spreadOutcome } from "./ncaafProgressive";
import { ncaafPaperOutcome } from "./ncaafStandalone";
import { footballTeamKey } from "./footballTeamTrends";

// Only call with validated saved market projection receipts from readMarketProjectionBundle.
// A schedule mismatch, missing final, or duplicate cannot become a settled grade.
type Final = {gameId:string;date:string;tipoff:string;away:string;home:string;awayScore:number;homeScore:number};
type Row=Record<string,any>;
export function verifiedNcaafFinals(forecasts:Row[],body:unknown,now:number):Final[] {
  const events=(body as {events?:unknown})?.events;
  if(!Array.isArray(events))return [];
  return forecasts.flatMap(f=>{
    const t=f.market_tracking, date=t?.baseline?.date, tip=Date.parse(f.tipoff);
    if(!t?.final_pregame || !Number.isFinite(tip) || now<tip+7200000)return [];
    const candidates=events.filter(e=>String(e.id)===f.gameId);
    if(candidates.length!==1)return [];
    const e=candidates[0],c=e.competitions?.length===1?e.competitions[0]:undefined;
    if(!c || String(c.id)!==f.gameId || Date.parse(c.date)!==tip ||
        c.status?.type?.name!=="STATUS_FINAL" || c.status?.type?.completed!==true ||
        !Array.isArray(c.competitors) || c.competitors.length!==2)return [];
    const a=c.competitors.filter((v:any)=>v.homeAway==="away"),h=c.competitors.filter((v:any)=>v.homeAway==="home");
    if(a.length!==1 || h.length!==1)return [];
    const key=(x:unknown)=>footballTeamKey(x,"NCAAF");
    const away=a[0].team?.displayName,home=h[0].team?.displayName;
    const [as,hs]=[a[0].score,h[0].score].map(v=>typeof v==="string"||typeof v==="number"?String(v):"");
    if(!key(away)||!key(home)||key(away)!==key(f.away_team)||key(home)!==key(f.home_team)||
        !/^\d+$/.test(as)||!/^\d+$/.test(hs)||Number(as)===Number(hs))return [];
    return [{gameId:f.gameId,date,tipoff:f.tipoff,away,home,awayScore:Number(as),homeScore:Number(hs)}];
  });
}
export function ncaafCurrentRecords(forecasts:Record<string,any>[],schedule:Record<string,string>[],now:number,espn:Final[] = []) {
  return forecasts.flatMap(f=>{
    const t=f.market_tracking, p=t?.progressive, base=t?.baseline;
    const date=base?.date, tip=Date.parse(f.tipoff);
    if(f.modelVersion!==NCAAF_PROGRESSIVE || !t?.final_pregame || !p || !base ||
      typeof date!=="string" || !eligibleDay(date) || p.gameId!==f.gameId || !Number.isFinite(tip) ||
      (Date.parse(t.published_at)>=tip && !validNcaafRecovery(t.pregame_recovery,f.gameId,date,tip,Date.parse(t.decision_as_of),Date.parse(t.published_at))) || Date.parse(t.published_at)>now ||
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
    // A completed native row may be missing its final-only timestamp. Accept
    // an independently read exact ESPN final only if no native score conflicts.
    const savedScores=matches.filter(g=>g.Completed==="TRUE" && g.Status==="STATUS_FINAL" &&
      [g["Away Score"],g["Home Score"]].every(s=>/^\d+$/.test(s)));
    const external=espn.filter(g=>g.gameId===f.gameId && g.date===date && Date.parse(g.tipoff)===tip &&
      key(g.away)===key(f.away_team)&&key(g.home)===key(f.home_team));
    const fallback=matches.length<=1 && external.length===1 &&
      savedScores.every(g=>Number(g["Away Score"])===external[0].awayScore && Number(g["Home Score"])===external[0].homeScore)
      ? external[0] : undefined;
    const scores=final ? [row!["Away Score"],row!["Home Score"]] : fallback ? [fallback.awayScore,fallback.homeScore]:null;
    const results=[];
    const common={date,game:f.away_team+" @ "+f.home_team,grade:"Primary",...(t.pregame_recovery?{recovered:true,recoveredAt:t.published_at,quoteAt:t.decision_as_of}:{})};
    if(p.status==="locked" && Number.isFinite(p.line) && ["away","home"].includes(p.side)) results.push({
      ...common,id:date+"|"+f.gameId+"|Spread",market:"Spread",selection:f.spread_pick,
      result:scores?spreadOutcome(p.side,p.line,scores[0],scores[1])??"Pending":"Pending",
    });
    const total=p.totalGrade;
    if(total?.status==="locked" && Number.isFinite(total.line) && ["Over","Under"].includes(total.side)) results.push({
      ...common,id:date+"|"+f.gameId+"|Total",market:"Total",selection:total.side+" "+total.line,
      result:scores?ncaafPaperOutcome("Total",{tier:"B",status:"locked",side:total.side==="Over"?"over":"under",
        line:total.line,odds:total.odds??-110,edge:0},scores[0],scores[1])??"Pending":"Pending",
    });
    return results;
  });
}
