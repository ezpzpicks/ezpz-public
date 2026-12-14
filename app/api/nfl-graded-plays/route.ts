import { readAstra } from "../../../lib/nflAstraStore";
import { readPendingNflGrades } from "../../../lib/nflPendingGrades";
import { NextRequest, NextResponse } from "next/server";
import { etDate, NFL_GRADE_FROM, NFL_GRADE_POLICY } from "../../../lib/nflPublicGrades";
import { readNflGrades, readNflGradeActivation } from "../../../lib/nflPublicGradeStore";

export const dynamic="force-dynamic";
export async function GET(req:NextRequest) {
  const now=Date.now(), date=req.nextUrl.searchParams.get("date") ?? etDate(now);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date) return NextResponse.json({error:"Invalid game date"},{status:400});
  try {
    const [activatedAt,decisions]=await Promise.all([readNflGradeActivation(),readNflGrades(date)]);
    const astra=await readAstra(date,now,decisions);
    if(astra?.archiveOnly) {
      const closed=[...decisions,...astra.decisions];
      const pendingAdjustedGrades=activatedAt ? await readPendingNflGrades(date,closed,now).catch(()=>[]) : [];
      return NextResponse.json({sport:"NFL",date,policy:NFL_GRADE_POLICY,earliestEffectiveAt:NFL_GRADE_FROM,
        activatedAt,enabled:process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED!=="1",revision:process.env.VERCEL_GIT_COMMIT_SHA||"",
        ...("contextReceipt" in astra && astra.contextReceipt ? {contextReceipt:astra.contextReceipt} : {}),decisions:closed,pendingAdjustedGrades},{headers:{"Cache-Control":"no-store"}});
    }
    if(astra) {
      const archived=new Set(astra.decisions.map(c=>c.gameId));
      return NextResponse.json({sport:"NFL",date,revision:process.env.VERCEL_GIT_COMMIT_SHA||"",...astra,
        decisions:[...astra.decisions,...decisions.filter(c=>!archived.has(c.gameId))]},
        {headers:{"Cache-Control":"no-store"}});
    }
    const pendingAdjustedGrades=activatedAt ? await readPendingNflGrades(date,decisions,now).catch(()=>[]) : [];
    return NextResponse.json({sport:"NFL",date,policy:NFL_GRADE_POLICY,earliestEffectiveAt:NFL_GRADE_FROM,activatedAt,enabled:process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED!=="1",
      revision:process.env.VERCEL_GIT_COMMIT_SHA||"",decisions,pendingAdjustedGrades},{headers:{"Cache-Control":"no-store"}});
  } catch {return NextResponse.json({error:"NFL grade receipts are temporarily unavailable."},{status:503,headers:{"Cache-Control":"no-store"}});}
}
