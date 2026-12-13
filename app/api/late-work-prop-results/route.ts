import {NextRequest,NextResponse} from "next/server";
import {latePropResult,lateWorkAddedAt,lateWorkDate,lateWorkDec13,workPropKey} from "../../../lib/nflLateWorkProps";
export const dynamic="force-dynamic";
export async function GET(request:NextRequest){
  const date=request.nextUrl.searchParams.get("date");
  const headers={"Cache-Control":"no-store"};
  if(date!==lateWorkDate || Date.now()<Date.parse(lateWorkAddedAt))return NextResponse.json({ok:true,date,results:{}},{headers});
  const grouped=await Promise.all(lateWorkDec13.map(async game=>{
    let summary:unknown;
    try {
      const r=await fetch("https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event="+game.eventId,
        {signal:AbortSignal.timeout(4500),redirect:"error",next:{revalidate:300}});
      if(r.ok)summary=await r.json();
    }catch{/* Keep the picks visible if the result provider is unavailable. */}
    return game.picks.map(pick=>[workPropKey(game,pick),latePropResult(summary,game,pick)] as const);
  }));
  return NextResponse.json({ok:true,date,results:Object.fromEntries(grouped.flat())},{headers});
}
