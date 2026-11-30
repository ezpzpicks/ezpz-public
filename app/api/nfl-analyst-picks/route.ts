import { NextRequest, NextResponse } from "next/server";
import ledger from "../../../data/nfl-analyst-ledger.json";
import { readLedger } from "../../../lib/nflAnalystLedger";
import { validNflPropsDate } from "../../../lib/nflPlayerProps";
export const dynamic="force-dynamic";
export function GET(request:NextRequest) {
  const date=request.nextUrl.searchParams.get("date") || "";
  const headers={"Cache-Control":"no-store"};
  if(!validNflPropsDate(date)) return NextResponse.json({ok:false},{status:400,headers});
  try {
    return NextResponse.json({ok:true,date,picks:readLedger(ledger).filter(p=>p.date===date)},{headers});
  } catch {
    return NextResponse.json({ok:false},{status:503,headers});
  }
}
