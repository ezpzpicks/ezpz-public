import { NextRequest,NextResponse } from "next/server";
import { readNcaafScoreboardSlate } from "../../../lib/publicBoardSnapshot";
import { readSportWorksheetByDateKeys } from "../../../lib/sportSheets";
import { hasNcaafSplitPair,readNcaafScoreboard } from "../../../lib/ncaafScoreboardLines";
import { ncaafDisplayDate } from "../../../lib/ncaafScoreboardView";

export const runtime="nodejs";
export const maxDuration=15;
export const dynamic="force-dynamic";
export async function GET(req:NextRequest) {
  const now=Date.now(),today=ncaafDisplayDate(now);
  const date=req.nextUrl.searchParams.get("date")||today;
  const headers={"Cache-Control":"public, s-maxage=120"};
  if(date!==today) return NextResponse.json({date,lines:[]},{headers});
  try {
    const slate=(await readNcaafScoreboardSlate(date)).filter(row=>row.Status==="STATUS_SCHEDULED"
      && row.Completed==="FALSE" && Date.parse(row["Source Game Time"])>now);
    if(!slate.length) return NextResponse.json({date,lines:[]},{headers});
    const splits=await readSportWorksheetByDateKeys("NCAAF","weekly_market_trends",[date]);
    const missing=slate.some(row=>!hasNcaafSplitPair(splits,row,"Spread",now)||!hasNcaafSplitPair(splits,row,"Total",now));
    return NextResponse.json({date,lines:missing?await readNcaafScoreboard(date,slate,splits):[]},{headers});
  } catch {
    return NextResponse.json({date,lines:[]},{status:503,headers:{"Cache-Control":"no-store"}});
  }
}
