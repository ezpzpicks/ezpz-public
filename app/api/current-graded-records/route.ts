import {ncaafCurrentRecords,verifiedNcaafFinals} from "../../../lib/ncaafCurrentRecords";
import {readMarketProjectionBundle} from "../../../lib/marketProjectionStore";
import {MARKET_PROJECTION_UPDATES} from "../../../lib/marketProjectionPolicy";
import {readPublicNcaamTotals} from "../../../lib/ncaamTotalsResearchStore";
import {ncaamTotalLabel} from "../../../lib/ncaamTotalsPublic";
import {NCAAM_PROGRESSIVE} from "../../../lib/ncaamProgressive";
import {VERSION as NCAAM_TOTALS_VERSION} from "../../../lib/ncaamTotalsResearch.mjs";
import {NCAAM_CURRENT_RECORD_FROM} from "../../../lib/currentRecordEra";
import {NextRequest,NextResponse} from "next/server";
import {MCP_SPORTS,type McpSport} from "../../../lib/ezpzMcpPicks";
import {primaryRecords} from "../../../lib/ncaamPrimaryStore";
import {readNbaProgressiveRecords} from "../../../lib/nbaPaperGradeStore";
import {readPublishedAstraDate} from "../../../lib/nflAstraStore";
import {NFL_ASTRA,NFL_ASTRA_DAY} from "../../../lib/nflAstraPolicy";
import {etDate} from "../../../lib/nflPublicGrades";
import {verifiedNflDisplayFinals} from "../../../lib/slateDisplayFinals";
import {nflTrendTeamKey} from "../../../lib/nflTrendIdentity";
import {readTursoDatasetByDateKeys,runTursoSql} from "../../../lib/tursoStore";

export const dynamic="force-dynamic";
export const maxDuration=30;
const headers={"Cache-Control":"no-store"};

async function nflRecords(today:string,now:number) {
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(today))return [];
  const [days]=await runTursoSql([`SELECT DISTINCT date_key FROM dataset_rows
    WHERE sport='NFL' AND dataset='nfl_astra_full_game_v1' AND market='Published'
    AND date_key BETWEEN '${NFL_ASTRA_DAY}' AND '${today}' ORDER BY date_key`]);
  const dates=days.map(r=>r.date_key).filter(day=>/^20\d{2}-\d{2}-\d{2}$/.test(day));
  const [schedule,...issued]=await Promise.all([readTursoDatasetByDateKeys("NFL","schedule",dates),
    ...dates.map(readPublishedAstraDate)]);
  const cards=issued.flat().filter(c=>c.policy===NFL_ASTRA && c.date>=NFL_ASTRA_DAY && c.date<=today);
  const finals=new Map<string,[number,number]>();
  const missing=new Map<string,typeof cards>();
  for(const c of cards){
    const tip=Date.parse(c.tipoff), a=nflTrendTeamKey(c.away),h=nflTrendTeamKey(c.home);
    const game=schedule.filter(g=>(g["Game ID"]===c.gameId || g["Game ID"]===c.nativeId) && g.Date===c.date && a && h &&
      nflTrendTeamKey(g["Away Team"])===a && nflTrendTeamKey(g["Home Team"])===h &&
      Date.parse(g["Source Game Time"]||g["Game Time"])===tip);
    const row=game.length===1 ? game[0] : undefined;
    const stamp=Date.parse(row?.["Result Updated"]??"");
    const scores=[row?.["Away Score"]||"",row?.["Home Score"]||""];
    if(row?.Status==="STATUS_FINAL" && row.Completed==="TRUE" && stamp>tip && stamp<=now && scores.every(s=>/^\d+$/.test(s))){
      finals.set(c.gameId,[Number(scores[0]),Number(scores[1])]);
    } else if(game.length<=1 && !(row?.Completed==="TRUE" && scores.every(s=>/^\d+$/.test(s))) && now>=tip+7200000){
      // Saved NFL slate rows can preserve the native projection rather than a final.
      missing.set(c.date,[...(missing.get(c.date)??[]),c]);
    }
  }
  await Promise.all([...missing].map(async ([date,group])=>{
    try {
      const response=await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${date.replace(/-/g,"")}&limit=1000`,
        {headers:{Accept:"application/json"},next:{revalidate:1800},signal:AbortSignal.timeout(7000)});
      if(!response.ok)return;
      const body=await response.json();
      for(const c of group){
        const events=Array.isArray(body.events)?body.events.filter((e:any)=>String(e.id)===c.gameId):[];
        if(events.length!==1 || Date.parse(events[0].competitions?.[0]?.date)!==Date.parse(c.tipoff))continue;
        const identity={"Game ID":c.gameId,Date:c.date,"Away Team":c.away,"Home Team":c.home,"Game Time":c.tipoff};
        const [f]=verifiedNflDisplayFinals([identity],date,{events});
        if(f) finals.set(c.gameId,[f.awayScore,f.homeScore]);
      }
    }catch{ /* A missing final stays pending; never reconstruct it. */ }
  }));
  return cards.flatMap(c=>{
    const a=nflTrendTeamKey(c.away),h=nflTrendTeamKey(c.home),final=finals.get(c.gameId);
    const [away,home]=final??[0,0];
    return c.markets.flatMap(m=>{
      if(m.grade!=="Primary" || !Number.isFinite(m.line))return [];
      const spread=m.market==="Spread", team=nflTrendTeamKey(m.side);
      const isHome=team===h, over=m.side==="Over";
      if(spread ? !team || !(isHome || team===a) : m.market!=="Total" || (!over && m.side!=="Under"))return [];
      const net=spread ? (isHome?home-away:away-home)+m.line : (home+away-m.line)*(over?1:-1);
      return [{id:`${c.date}|${c.gameId}|${m.market}`,date:c.date,game:`${c.away} @ ${c.home}`,market:m.market,grade:m.grade,
        selection:`${m.side} ${spread&&m.line>0?"+":""}${m.line}`,result:!final?"Pending":net>0?"W":net<0?"L":"P"}];
    });
  });
}

async function collegeRecords(date:string,now:number) {
  const [spreads,totals]=await Promise.all([primaryRecords(date),readPublicNcaamTotals(date,false,now,true)]);
  return [
    ...spreads.filter(r=>r.policy===NCAAM_PROGRESSIVE && r.date>=NCAAM_CURRENT_RECORD_FROM)
      .map(r=>({id:`${r.date}|${r.gameId}|Spread`,date:r.date,market:"Spread",grade:r.grade,selection:`${r.selection} ${r.line>0?"+":""}${r.line}`,result:r.result, ...(r.confidenceTier ? {confidenceTier:r.confidenceTier} : {})})),
    ...totals.filter(r=>r.policy===NCAAM_TOTALS_VERSION && r.date>=NCAAM_CURRENT_RECORD_FROM).map(r=>({id:`${r.date}|${r.gameId}|Total`,date:r.date,game:`${r.away} @ ${r.home}`,market:"Total",grade:r.grade,
      selection:ncaamTotalLabel(r),result:r.result,...(r.confidenceTier ? {confidenceTier:r.confidenceTier} : {})})),
  ];
}

async function ncaafRecords(today:string,now:number) {
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(today))return [];
  const [days]=await runTursoSql([`SELECT DISTINCT date_key FROM dataset_rows WHERE sport='NCAAF'
    AND dataset='${MARKET_PROJECTION_UPDATES}' AND market='Final Forecast'
    AND date_key BETWEEN '2026-12-16' AND '${today}' ORDER BY date_key`]);
  const dates=days.map(r=>r.date_key).filter(day=>/^20\d{2}-\d{2}-\d{2}$/.test(day));
  const forecasts: Record<string,any>[]=[];
  for(let i=0;i<dates.length;i+=10)
    forecasts.push(...(await readMarketProjectionBundle("NCAAF",dates.slice(i,i+10),now)).forecasts);
  const schedule=await readTursoDatasetByDateKeys("NCAAF","schedule",dates);
  const initial=ncaafCurrentRecords(forecasts,schedule,now);
  const pending=initial.filter(r=>r.result==="Pending");
  const datesToCheck=[...new Set(pending.map(r=>r.date))];
  const finals=(await Promise.all(datesToCheck.map(async(date)=>{
    const group=forecasts.filter(f=>f.market_tracking?.baseline?.date===date &&
      pending.some(r=>r.id.startsWith(date+"|"+f.gameId+"|")) && now>=Date.parse(f.tipoff)+7200000);
    if(!group.length)return [];
    try {
      const response=await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?dates=${date.replace(/-/g,"")}&limit=1000`,
        {headers:{Accept:"application/json"},next:{revalidate:1800},signal:AbortSignal.timeout(7000)});
      return response.ok?verifiedNcaafFinals(group,await response.json(),now):[];
    } catch {return [];}
  }))).flat();
  return ncaafCurrentRecords(forecasts,schedule,now,finals);
}

export async function GET(req:NextRequest) {
  const sport=req.nextUrl.searchParams.get("sport") as McpSport;
  if(!MCP_SPORTS.includes(sport))return NextResponse.json({ok:false},{status:400,headers});
  const now=Date.now(),date=etDate(now);
  try {
    const rows=sport==="NBA" ? await readNbaProgressiveRecords(date,now) : sport==="NFL" ? await nflRecords(date,now)
      : sport==="NCAAM" ? await collegeRecords(date,now)
      : sport==="NCAAF" ? await ncaafRecords(date,now) : [];
    return NextResponse.json({ok:true,sport,rows},{headers});
  } catch {
    return NextResponse.json({ok:false,sport,error:"Current model records unavailable."},{status:503,headers});
  }
}
