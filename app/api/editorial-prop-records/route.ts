import {NextRequest,NextResponse} from "next/server";
import nba from "../../../data/nba-prop-editorial.json";
import nbaOut from "../../../data/nba-prop-withdrawals.json";
import nfl from "../../../data/nfl-editorial-findings.json";
import nflOut from "../../../data/nfl-prop-withdrawals.json";
import observations from "../../../data/nfl-prop-observations.json";
import official from "../../../data/nfl-analyst-ledger.json";
import finals from "../../../data/editorial-prop-finals.json";
import {readBoard,type Quote} from "../../../lib/nbaPropEditorial";
import {readFindings,focusRows} from "../../../lib/nflEditorialFindings";
import {readObservations} from "../../../lib/nflPropObservations";
import {readLedger} from "../../../lib/nflAnalystLedger";
import {isNbaWorkSelection} from "../../../lib/nbaWorkSelections";
import {WORK_PROPS_ERA} from "../../../lib/currentRecordEra";
import {editorialRecords,type Final} from "../../../lib/editorialPropRecords";
export function GET(request:NextRequest){
  const sport=request.nextUrl.searchParams.get("sport");
  if(sport!=="NFL" && sport!=="NBA")return NextResponse.json({ok:false},{status:400});
  const picks=readLedger(official),fs=readFindings(nfl);
  const workOnly = request.nextUrl.searchParams.get("scope") === "work";
  // The existing scouting feed is unchanged. Only Records opts into signed selections.
  if (workOnly && sport === "NFL") {
    const rows = picks.filter(p=>p.date>=WORK_PROPS_ERA).map(p=>{
      const f=fs.find(f=>f.eventId===p.eventId && f.playerId===p.playerId && f.market===p.market);
      return {id:p.id,date:p.date,game:p.game,selection:`${p.player} ${p.side} ${p.line}`,market:p.market,
        grade:f?.grade,result:p.status};
    });
    return NextResponse.json({ok:true,sport,rows});
  }
  const rows=sport==="NBA"?editorialRecords(sport,readBoard(nba).findings.map(f=>({...f,start:f.tip})),
    nba.filter(q=>q.kind==="market") as Quote[],nbaOut,finals as Final[]):
    editorialRecords(sport,fs.map(f=>({...f,start:f.kickoff})),readObservations(observations,focusRows(fs,picks)).filter(q=>q.kind==="market"),nflOut,finals as Final[]);
  if (workOnly) return NextResponse.json({ok:true,sport,rows:rows.filter(r=>r.date>=WORK_PROPS_ERA && r.quote && isNbaWorkSelection(r))
    .map(r=>({id:[r.eventId,r.playerId,r.market].join("|"),date:r.date,
      selection:`${r.player} ${r.quote!.thesis} ${r.quote!.threshold}`,market:r.market,
      grade:r.grade,result:r.status,basis:r.basis}))});
  return NextResponse.json({ok:true,sport,rows:rows.map(({date,eventId,playerId,player,market,grade,start,basis,status,quote,final})=>
    ({date,eventId,playerId,player,market,grade,start,basis,status,quote:quote&&{receipt:quote.receipt,book:quote.book,source:quote.source,side:quote.thesis,line:quote.threshold,observedAt:quote.observedAt},final}))});
}
