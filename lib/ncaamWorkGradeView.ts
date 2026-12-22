import { NextRequest, NextResponse } from "next/server";
import { ncaamDate } from "./ncaamMarketCore";
import { ncaamDivisionOneSchedule } from "./ncaamDivisionOne";
import { primaryBoard, type SpreadView } from "./ncaamPrimaryStore";
import { identity, matches } from "./ncaamPrimaryEvidence";
import { NCAAM_PROGRESSIVE } from "./ncaamProgressive";
import { primaryGradeWindow } from "./ncaamPublicGrades";
import { readNcaamWorkTotals } from "./ncaamTotalsResearchStore";
import { readTursoDatasetByDateKeys, type TursoRow } from "./tursoStore";

type WorkSpread = {
  state:"qualified"|"not_qualified"|"awaiting_lock"|"unavailable";
  receipt:SpreadView|null; reason:string;
};
const unavailable=(reason:string):WorkSpread=>({state:"unavailable",receipt:null,reason});
function spreadState(row:SpreadView|undefined,g:TursoRow,now:number):WorkSpread {
  if (row?.policy===NCAAM_PROGRESSIVE && row.state==="Locked" && row.evaluation && row.sealedAt) {
    if (row.grade==="Primary" && row.evaluation.score.letter)
      return {state:"qualified",receipt:row,reason:""};
    if (row.grade===null && row.evaluation.score.classification==="Below threshold")
      return {state:"not_qualified",receipt:null,reason:"Locked below threshold"};
    return unavailable("Unrecognized saved spread state");
  }
  if (now<=primaryGradeWindow(g.Date,g["Game Time"]).sealBy &&
      (row?.state==="Preview" || row?.reason==="Awaiting final pregame lock"))
    return {state:"awaiting_lock",receipt:null,reason:"No final spread decision released yet"};
  return unavailable(row?.reason || "No current progressive spread receipt");
}

const pregame=(g:TursoRow,date:string,now:number)=>matches(g,identity(g,NCAAM_PROGRESSIVE)) &&
  g.Date===date && ncaamDate(Date.parse(g["Game Time"]))===date && g.Status==="STATUS_SCHEDULED" &&
  g.Completed==="FALSE" && Date.parse(g["Game Time"])>now;

/** Date- and game-scoped, canonical locks only. No model scoring, market
 * history/forecast assembler, legacy grades, live writes, or stale cache. */
export async function readNcaamWorkGradeView(date:string,gameIds:string[]) {
  const saved=await readTursoDatasetByDateKeys("NCAAM","schedule",[date]);
  const now=Date.now(), scheduled=ncaamDivisionOneSchedule(saved);
  const selected=gameIds.flatMap(id=>{
    const exact=scheduled.filter(g=>g["Game ID"]===id);
    return exact.length===1 && pregame(exact[0],date,now) ? exact : [];
  });
  const [spreadRead,totalRead]=await Promise.allSettled([
    primaryBoard(date,selected,[],[],[],null,now,Promise.resolve([]),true),
    readNcaamWorkTotals(date,selected,now),
  ]);
  if (spreadRead.status==="rejected" || totalRead.status==="rejected")
    console.warn("[ncaam-work-grade-market-unavailable]",{spread:spreadRead.status,total:totalRead.status});
  if (spreadRead.status==="rejected" && totalRead.status==="rejected") throw Error("Both saved market receipt reads failed");
  // One failed market cannot be interpreted as a pass or suppress a verified
  // grade from the independent market. Both failing makes the whole view 503.
  const spreads=spreadRead.status==="fulfilled"?spreadRead.value:[];
  const totals=totalRead.status==="fulfilled"?totalRead.value:[];
  const readAt=Date.now(), games=gameIds.map(gameId=>{
    const same=selected.filter(g=>g["Game ID"]===gameId), game=same[0];
    if (!game || same.length!==1 || !pregame(game,date,readAt)) {
      const reason="Requested game missing, ambiguous, unsupported, or no longer pregame";
      return {gameId,game:null,spread:unavailable(reason),total:unavailable(reason)};
    }
    const total=totals.find(g=>g.gameId===gameId);
    const spread=spreadRead.status==="fulfilled"
      ? spreadState(spreads.find(r=>r.gameId===gameId),game,readAt)
      : unavailable("Saved spread receipt read temporarily unavailable");
    return {gameId,game:identity(game,NCAAM_PROGRESSIVE),
      spread,total:total?{state:total.state,receipt:total.receipt,reason:total.reason}:unavailable(totalRead.status==="rejected"?"Saved totals receipt read temporarily unavailable":"No totals read status")};
  });
  const coverageComplete=games.every(g=>[g.spread,g.total].every(m=>["qualified","not_qualified"].includes(m.state)));
  return {ok:true,sport:"NCAAM",view:"work",date,readAt:new Date(readAt).toISOString(),coverageComplete,
    dataAvailability:{spread:spreadRead.status==="fulfilled",total:totalRead.status==="fulfilled"},games};
}

export async function ncaamWorkGradeResponse(request:NextRequest) {
  const query=request.nextUrl.searchParams,date=query.get("date")||"",raw=query.get("gameIds")||"";
  const gameIds=raw.split(",");
  // The 30-minute pregame review may cross Eastern midnight. Require an
  // exact nearby slate date; each game still must be strictly unstarted.
  const now=Date.now();
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date) || ![ncaamDate(now),ncaamDate(now+30*60_000)].includes(date) ||
      !gameIds.length || gameIds.length>100 || gameIds.some(id=>!/^\d{1,12}$/.test(id)) ||
      new Set(gameIds).size!==gameIds.length)
    return NextResponse.json({ok:false,sport:"NCAAM",view:"work",error:"Use the current Eastern date and exact unique ESPN game IDs."},
      {status:400,headers:{"Cache-Control":"no-store"}});
  try {
    return NextResponse.json(await readNcaamWorkGradeView(date,gameIds),{headers:{"Cache-Control":"no-store"}});
  } catch (error) {
    console.warn("[ncaam-work-grade-read-unavailable]",error instanceof Error?error.name:"UnknownError");
    return NextResponse.json({ok:false,sport:"NCAAM",view:"work",error:"Saved grade receipts temporarily unavailable."},
      {status:503,headers:{"Cache-Control":"no-store","Retry-After":"5"}});
  }
}
