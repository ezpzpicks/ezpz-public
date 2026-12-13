import {isNbaWorkSelection,supersededNbaFinding} from "../../../lib/nbaWorkSelections";
import reviews from "../../../data/nba-editorial-line-reviews.json";
import {heldContracts,contractKey} from "../../../lib/editorialLineReview";
import {NextRequest,NextResponse} from "next/server";
import ledger from "../../../data/nba-prop-editorial.json";
import withdrawals from "../../../data/nba-prop-withdrawals.json";
import {activeNbaScouting} from "../../../lib/nbaScoutingAvailability";
import {displayCaveat} from "../../../lib/nbaScoutingCaveat";
import portraits from "../../../data/nba-approved-portraits.json";
import {readBoard} from "../../../lib/nbaPropEditorial";
import {contractsWithMainLines} from "../../../lib/publicPropLines";
import finals from "../../../data/editorial-prop-finals.json";
import {editorialRecords,type Final} from "../../../lib/editorialPropRecords";
import {validNflPropsDate as validDate} from "../../../lib/nflPlayerProps";
export const dynamic="force-dynamic";
export function GET(request:NextRequest){
  const date=request.nextUrl.searchParams.get("date")??"";
  const headers={"Cache-Control":"no-store"};
  if(!validDate(date)) return NextResponse.json({ok:false},{status:400,headers});
  try{
    const history=readBoard(ledger);
    const held=heldContracts(reviews,history.findings,history.quotes);
    const board=activeNbaScouting(history.findings,history.quotes,withdrawals);
    const records=editorialRecords("NBA",history.findings.filter(f=>f.date===date && date==="2026-12-13").map(f=>({...f,start:f.tip})),
      history.quotes,withdrawals,finals as Final[]);
    const superseded=supersededNbaFinding(records);
    if(superseded) held.add(contractKey(superseded));
    const dated=board.findings.filter(f=>f.date===date && !held.has(contractKey(f)));
    const tips=new Map(dated.map(f=>[contractKey(f),f.tip]));
    const observations=board.quotes.flatMap(q=>{
      const kickoff=tips.get(contractKey(q));
      return kickoff?[{...q,kickoff}]:[];
    });
    const lined=contractsWithMainLines(observations);
    // Use the original pinned editorial result, not a later or alternate market.
    const workPicks=new Map(records.filter(isNbaWorkSelection)
      .map(r=>[contractKey(r),{status:r.status,side:r.quote!.thesis,line:r.quote!.threshold,book:r.quote!.book,basis:r.basis,actual:r.final?.actual,source:r.final?.source}]));
    const rows=dated.filter(f=>lined.has(contractKey(f))).sort((a,b)=>Date.parse(a.tip)-Date.parse(b.tip)||a.rank-b.rank).map(f=>{
      const asset=(portraits as {playerId:string;team:string;path:string;rightsReference:string}[]).find(a=>a.playerId===f.playerId&&a.team===f.team&&a.rightsReference.trim()&&a.path==="/players/nba/"+f.playerId+".webp");
      return {...f,caveat:displayCaveat(f),image:asset?.path,workPick:workPicks.get(contractKey(f))};
    });
    return NextResponse.json({ok:true,date,rows,observations:observations.filter(q=>lined.has(contractKey(q)))},{headers});
  }catch{return NextResponse.json({ok:false},{status:503,headers});}
}
