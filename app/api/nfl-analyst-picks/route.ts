import reviews from "../../../data/nfl-editorial-line-reviews.json";
import {heldContracts,contractKey} from "../../../lib/editorialLineReview";
import { NextRequest, NextResponse } from "next/server";
import observationsLedger from "../../../data/nfl-prop-observations.json";
import {readObservations,type Observation} from "../../../lib/nflPropObservations";
import {contractsWithMainLines} from "../../../lib/publicPropLines";
import withdrawals from "../../../data/nfl-prop-withdrawals.json";
import {activeEditorial,withdrawnSubjects} from "../../../lib/nflScoutingAvailability";
import practice from "../../../data/nfl-practice-replays.json";
import {readReplay} from "../../../lib/nflPracticeReplay";
import findings from "../../../data/nfl-editorial-findings.json";
import {focusRows,readFindings} from "../../../lib/nflEditorialFindings";
import {editorialHeadshot} from "../../../lib/footballPublicDataLegacy";
import ledger from "../../../data/nfl-analyst-ledger.json";
import { readLedger } from "../../../lib/nflAnalystLedger";
import { validNflPropsDate } from "../../../lib/nflPlayerProps";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest) {
  const date=request.nextUrl.searchParams.get("date") || "";
  const headers={"Cache-Control":"no-store"};
  if(!validNflPropsDate(date)) return NextResponse.json({ok:false},{status:400,headers});
  try {
    const picks=readLedger(ledger).filter(p=>p.date===date);
    const history=readFindings(findings);
    const dated=history.filter(f=>f.date===date);
    const historicalRows=focusRows(dated,picks);
    const eventIds=new Set(historicalRows.map(r=>r.eventId));
    const historicalObservations=readObservations((observationsLedger as Observation[]).filter(o=>eventIds.has(o.eventId)),historicalRows);
    const active=activeEditorial(dated,historicalObservations,withdrawnSubjects(withdrawals,history));
    const held=heldContracts(reviews.filter(r=>(r as {date:string}).date===date),dated,historicalObservations.filter(o=>o.kind==="market"));
    const observations=active.observations.filter(o=>o.kind==="weather" || !held.has(contractKey(o)));
    const lined=contractsWithMainLines(observations);
    // Signed analyst picks already carry their own validated, pinned quote.
    const rows=focusRows(active.findings.filter(f=>!held.has(contractKey(f))),picks)
      .filter(row=>row.pick || lined.has(contractKey(row.finding!)));
    const visibleContracts=new Set(rows.map(row=>contractKey(row.finding??row.pick!)));
    const visibleEvents=new Set(rows.map(row=>row.eventId));
    const visibleObservations=observations.filter(o=>o.kind==="weather"?visibleEvents.has(o.eventId):visibleContracts.has(contractKey(o)));
    await Promise.all(rows.map(async row=>{row.image=await editorialHeadshot(row.team,row.player);}));
    const replay=date==="2026-11-29"?readReplay(practice):null;
    const replayImages:Record<string,string>={};
    if(replay) await Promise.all(replay.games.flatMap(g=>g.findings.map(async f=>{
      const image=await editorialHeadshot(f.team,f.player);
      if(image) replayImages[g.eventId+"|"+f.playerId]=image;
    })));
    return NextResponse.json({ok:true,date,picks,rows,observations:visibleObservations,replay,replayImages},{headers});
  } catch {
    return NextResponse.json({ok:false},{status:503,headers});
  }
}
