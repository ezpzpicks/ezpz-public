import { getApprovedManualPicks, type ManualApprovedPick } from "./manualEzpzPicks";
import { readJournal, type PublicationSport, type JournalRow } from "./publishingJournal";
import type { McpSport } from "./ezpzMcpPicks";
import { readNcaamWorkGradeView } from "./ncaamWorkGradeView";
import { readNbaPaperSlate } from "./nbaPaperGradeStore";
import { readPublishedAstraDate } from "./nflAstraStore";
import { eventMatches, same as sameNflTeams } from "./nflAstraEvidence";
import { etDate } from "./nflPublicGrades";
import { loadFootballWeekSchedule } from "./footballScheduleSource";
import { readTursoDatasetByDateKeys } from "./tursoStore";
import { NBA_COMBINED_SPREAD_POLICY } from "./nbaCombinedSpreadGrade";
import { NFL_ASTRA } from "./nflAstraPolicy";
import { NCAAF_PROGRESSIVE } from "./ncaafProgressive";
import { footballProjectionDisplay } from "./footballProjectionDisplay";
import { manualTeamKey } from "./manualEzpzSettlement";

type Grade={away:string;home:string;start:string;side:string;line:number;quoteAt:string;sealedAt:string;policy:string;price?:number|null};
const fail=(message:string):never=>{throw Error(message);};
function one<T>(rows:T[]):T{if(rows.length!==1)fail("Exact unique grade required");return rows[0];}
const scheduled=(g:Record<string,string>,start:string)=>g.Status==="STATUS_SCHEDULED"&&g.Completed==="FALSE"&&Date.parse(g["Game Time"])===Date.parse(start)&&Date.now()<Date.parse(start);
export async function exactGrade(sport:PublicationSport,date:string,id:string,market:"Spread"|"Total"):Promise<Grade>{
  if(sport==="NCAAM"){
    const view=await readNcaamWorkGradeView(date,[id]),game=one(view.games);
    if(!game.game)fail("Game unavailable");
    if(market==="Spread"){
      const m=game.spread;
      if(m.state!=="qualified"||!m.receipt?.evaluation||!m.receipt.sealedAt)throw Error("Spread not qualified");
      const r=m.receipt,e=r.evaluation!;
      return {away:r.away,home:r.home,start:r.tipoff,side:e.score.side==="Home"?r.home:r.away,line:e.score.line,
        quoteAt:e.quoteAt,sealedAt:r.sealedAt!,policy:r.policy,price:e.odds==null?null:Number(e.odds)};
    }
    const m=game.total;
    if(m.state!=="qualified"||!m.receipt)throw Error("Total not qualified");
    const r=m.receipt;if(!("side" in r))throw Error("Invalid totals receipt");return {away:r.away,home:r.home,start:r.tipoff,side:r.side,line:r.line,quoteAt:r.quoteAt,sealedAt:r.sealedAt,policy:r.policy};
  }
  if(sport==="NBA"){
    if(process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED==="0"||!process.env.EZPZ_NBA_COMBINED_SPREAD_FROM||date<process.env.EZPZ_NBA_COMBINED_SPREAD_FROM)fail("Active NBA grades unavailable");
    const [games,splits]=await Promise.all([readTursoDatasetByDateKeys("NBA","schedule",[date]),readTursoDatasetByDateKeys("NBA","weekly_market_trends",[date])]);
    const g=one(games.filter(g=>g["Game ID"]===id));
    const board=await readNbaPaperSlate(date,[g],splits.filter(r=>r["Game ID"]===id));
    const r=one(board.finals.filter(r=>r.gameId===id&&r.policy===NBA_COMBINED_SPREAD_POLICY));
    if(!scheduled(g,r.tipoff))fail("Game not pregame");
    const m=one(r.markets.filter(m=>m.market===market&&m.grade==="Primary"));
    return {away:r.away,home:r.home,start:r.tipoff,side:m.pick.replace(/\s+[+-]?\d+(?:\.\d+)?$/,""),line:m.line,
      quoteAt:r.quoteAt,sealedAt:r.publishedAt,policy:r.policy,price:m.odds};
  }
  if(sport==="NFL"){
    if(process.env.EZPZ_NFL_ASTRA_MODE!=="live"||process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED==="1")fail("NFL grades disabled");
    const r=one((await readPublishedAstraDate(date)).filter(r=>r.gameId===id&&r.policy===NFL_ASTRA));
    const m=one(r.markets.filter(m=>m.market===market&&m.grade==="Primary"));
    // The native NFL schedule is a time-only builder input, not current game
    // status evidence. Reuse the same strict ESPN schedule and identity check
    // as the verified Astra lock, then separately require actual pregame time.
    const frozen=r.evidence.event, neutral=frozen?.["Neutral Site"];
    if(!frozen||!["TRUE","FALSE"].includes(neutral)||r.date!==date||etDate(Date.now())!==date||
      !Number.isFinite(Date.parse(r.tipoff))||Date.now()>=Date.parse(r.tipoff))
      fail("NFL game identity or pregame status unavailable");
    const fixture={id:r.gameId,away:r.away,home:r.home,tip:r.tipoff,neutral:neutral==="TRUE"?1:0};
    if(!eventMatches(fixture,frozen,{date}))fail("NFL frozen game identity unavailable");
    const games=await loadFootballWeekSchedule("NFL",date,date,true);
    const g=one(games.filter(g=>g["Game ID"]===id||sameNflTeams(fixture,g["Away Team"],g["Home Team"])));
    if(!eventMatches(fixture,g,{date})||Date.now()>=Date.parse(r.tipoff))
      fail("NFL game identity or pregame status unavailable");
    return {away:r.away,home:r.home,start:r.tipoff,side:m.side,line:m.line,quoteAt:r.confirmedAt,sealedAt:r.publishedAt,policy:r.policy};
  }
  // Read the same saved, verified stand-alone receipt used by the public NCAAF tile.
  const url="https://www.ezpzpicks.com/api/sport-public-data?sport=NCAAF&date="+date;
  const response=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)});
  const body=await response.json();
  if(!response.ok||!body.ok||body.today!==date||body.stale||body.publicBoard?.sourceStale||!Array.isArray(body.slateToday))fail("NCAAF board unavailable");
  const r=one<Record<string,string>>(body.slateToday.filter((r:Record<string,string>)=>r["Game ID"]===id));
  if(r.Date!==date||r.Completed!=="FALSE"||!/scheduled|pre/i.test(r.Status)||r["Model Version"]!==NCAAF_PROGRESSIVE||
    footballProjectionDisplay(r,"NCAAF")===r)fail("NCAAF receipt unavailable");
  const t=JSON.parse(r["Market Tracking JSON"]),start=new Date(Number(t.baseline_forecast_record_id.split("|")[4])).toISOString();
  const m=market==="Spread"?t.progressive:t.progressive.totalGrade;
  if(!m||m.status!=="locked"||Date.now()>=Date.parse(start))fail("NCAAF market not qualified");
  const side=market==="Total"?m.side:m.side==="home"?r["Home Team"]:r["Away Team"];
  return {away:r["Away Team"],home:r["Home Team"],start,side,line:m.line,quoteAt:t.decision_as_of,sealedAt:t.published_at,policy:r["Model Version"],price:m.odds};
}

export function validateManualAgainstGrade(sport:PublicationSport,p:Record<string,unknown>,journal:JournalRow[],g:Grade,now:number) {
  const pick=p.pick as ManualApprovedPick, id=p.eventId;
  if(!pick||typeof id!=="string"||!/^\d{9}$/.test(id)||pick.sport!==sport||!["Spread","Total"].includes(pick.market)||
     !/^https:\/\/chatgpt\.com\/c\/[a-zA-Z0-9-]+\?messageId=[a-zA-Z0-9-]+$/.test(String(p.workMessage))||
     !pick.id.includes("_"+id+"_")||pick.result!=="PENDING"||!Number.isFinite(pick.line)||pick.line!==g.line||
     pick.gameTime!==g.start&&Date.parse(pick.gameTime)!==Date.parse(g.start)||Date.parse(g.start)<=now||
     !Number.isFinite(Date.parse(g.quoteAt))||!Number.isFinite(Date.parse(g.sealedAt))||
     Date.parse(g.quoteAt)>Date.parse(g.sealedAt)||Date.parse(g.sealedAt)>Date.parse(pick.approvedAt)||
     Date.parse(pick.approvedAt)>now||p.policy!==g.policy||
     pick.selectedBy!=="ChatGPT"||pick.approvedBy!=="Ryan")fail("Missing exact current grade or Work selection");
  const price=pick.odds===null?null:Number(pick.odds);
  if(price!==null&&(!Number.isInteger(price)||Math.abs(price)<100||price< -140)||g.price!=null&&g.price< -140)fail("Price exceeds cap");
  if(g.price!=null&&!Number.isFinite(g.price))fail("Invalid grade price");
  if(price===null&&g.price!=null)fail("Known price cannot be omitted");
  const pair=pick.game.split(/\s+(?:@|at|vs\.?)\s+/i);
  const normalize=(n:string)=>manualTeamKey(n,sport);
  const side=pick.selection.trim().replace(/\s+[+-]?\d+(?:\.\d+)?$/,"");
  if(pair.length!==2||normalize(pair[0])!==normalize(g.away)||normalize(pair[1])!==normalize(g.home)||
     normalize(side)!==normalize(g.side)||Number(pick.selection.match(/([+-]?\d+(?:\.\d+)?)$/)?.[1])!==g.line)fail("Exact side or matchup mismatch");
  const existing=getApprovedManualPicks(sport,undefined,now,journal.filter(r=>r.payload.kind==="manual-publish").map(r=>r.payload.pick));
  if(existing.some(r=>r.id===pick.id||r.date===pick.date&&r.market===pick.market&&r.id.includes("_"+id+"_")))fail("Selection already exists");
  const verified=getApprovedManualPicks(sport,pick.date,now,[pick]).filter(r=>r.id===pick.id);
  if(verified.length!==1)fail("Manual approval did not validate");
  return g.start;
}
