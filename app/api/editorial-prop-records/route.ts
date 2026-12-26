import {pinnedPropPrice} from "../../../lib/recordPerformance";
import {readPropState,propRecords} from "../../../lib/propPublishingState";
import {NextRequest,NextResponse} from "next/server";
import {readFindings} from "../../../lib/nflEditorialFindings";
import {readLedger} from "../../../lib/nflAnalystLedger";
import {isNbaWorkSelection} from "../../../lib/nbaWorkSelections";
import {WORK_PROPS_ERA} from "../../../lib/currentRecordEra";
export async function GET(request:NextRequest){
  const sport=request.nextUrl.searchParams.get("sport");
  if(sport!=="NFL" && sport!=="NBA")return NextResponse.json({ok:false},{status:400});
  try {
  const state=await readPropState(sport);
  const picks=readLedger(state.analyst),fs=readFindings(state.nfl);
  const workOnly = request.nextUrl.searchParams.get("scope") === "work";
  // The existing scouting feed is unchanged. Only Records opts into signed selections.
  if (workOnly && sport === "NFL") {
    const rows = picks.filter(p=>p.date>=WORK_PROPS_ERA).map(p=>{
      const f=fs.find(f=>f.eventId===p.eventId && f.playerId===p.playerId && f.market===p.market);
      return {id:p.id,date:p.date,game:p.game,selection:`${p.player} ${p.side} ${p.line}`,market:p.market,
        grade:f?.grade,result:p.status,odds:p.odds??null};
    });
    return NextResponse.json({ok:true,sport,rows});
  }
  const rows=propRecords(sport,state);
  if (workOnly) return NextResponse.json({ok:true,sport,rows:rows.filter(r=>r.date>=WORK_PROPS_ERA && r.quote && isNbaWorkSelection(r,state.pins))
    .map(r=>({id:[r.eventId,r.playerId,r.market].join("|"),date:r.date,
      selection:`${r.player} ${r.quote!.thesis} ${r.quote!.threshold}`,market:r.market,
      grade:r.grade,result:r.status,basis:r.basis,odds:pinnedPropPrice(r.quote)}))});
  return NextResponse.json({ok:true,sport,rows:rows.map(({date,eventId,playerId,player,market,grade,start,basis,status,quote,final})=>
    ({date,eventId,playerId,player,market,grade,start,basis,status,quote:quote&&{receipt:quote.receipt,book:quote.book,source:quote.source,side:quote.thesis,line:quote.threshold,observedAt:quote.observedAt},final}))});
  } catch {return NextResponse.json({ok:false,error:"Saved player prop records unavailable"},{status:503});}
}
