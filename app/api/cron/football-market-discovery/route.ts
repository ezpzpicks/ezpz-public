import { investigatePublicGameFailures, type RecoveryCandidate } from "../../../../lib/gameRecoveryDiagnostics";
import {refreshAstraCheckpoints} from "../../../../lib/nflAstraCheckpoints";
import { publishAstra, useAstraWriter } from "../../../../lib/nflAstraStore";
import { publishDueNflGrades } from "../../../../lib/nflPublicGradeStore";
import { after, NextRequest, NextResponse } from "next/server";
import {
  inspectPostedFootballMarkets,
  syncPostedFootballMarkets,
} from "../../../../lib/footballWeeklyMarket";
import type { FootballSport } from "../../../../lib/sportSheets";
import { withTursoReadCache } from "../../../../lib/tursoStore";
import { scheduledMarketRefresh, recordScheduledMarketRefresh } from "../../../../lib/scheduledMarketRefresh";
import { refreshFootballMarketProjections } from "../../../../lib/footballMarketProjection";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 180;

async function runCron(request: NextRequest) {
  const dryRun = request.nextUrl.searchParams.get("dryRun") === "1";
  const previewDryRun = dryRun && process.env.VERCEL_ENV !== "production";
  const secret = process.env.CRON_SECRET;
  if (!previewDryRun && !secret) {
    return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured." }, { status: 500 });
  }
  if (!previewDryRun && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const raw = String(request.nextUrl.searchParams.get("sport") || "").toUpperCase();
  if (raw !== "NFL" && raw !== "NCAAF") {
    return NextResponse.json({ ok: false, error: "sport must be NFL or NCAAF" }, { status: 400 });
  }
  const startedAt = Date.now();
  try {
    if (raw === "NFL" && !dryRun) {
      try { if (useAstraWriter()) await publishAstra(); else await publishDueNflGrades(); }
      catch (error) { console.warn("NFL decision window unavailable", error); }
    }
    const refresh = dryRun ? null : await scheduledMarketRefresh(raw, "market", startedAt);
    if (refresh && !refresh.due) return NextResponse.json({ ok: true, sport: raw, skipped: true, refresh });
    const result = dryRun
      ? await inspectPostedFootballMarkets(raw as FootballSport)
      : await syncPostedFootballMarkets(raw as FootballSport);
    const marketTracking = dryRun || !("refreshCompleted" in result && result.refreshCompleted === true)
      ? null : await refreshFootballMarketProjections(raw, Date.now());
    if (!dryRun && "refreshCompleted" in result && result.refreshCompleted === true) {
      await recordScheduledMarketRefresh(raw, "market", startedAt);
    }
    if (!dryRun && "recoveryCandidates" in result && result.recoveryCandidates?.length && Date.now()-startedAt < 170_000) {
      const candidates=result.recoveryCandidates;
      try {after(async()=>{await investigatePublicGameFailures(raw,candidates)});}
      catch(error){console.warn("Football exact-game investigation deferred",error instanceof Error?error.name:"Unknown");}
    }
    if (raw==="NFL" && !dryRun) {
      try { after(async () => {
        // Reserve five seconds inside the existing invocation limit. Critical collection is finished.
        const now=Date.now();
        const remaining=Math.min(12_000,startedAt+maxDuration*1000-5000-now);
        if (remaining<=0) return;
        try { await refreshAstraCheckpoints(now,AbortSignal.timeout(remaining),now+remaining); }
        catch(error){console.warn("NFL Astra context held",error instanceof Error?error.message:"unavailable");}
      }); } catch(error){console.warn("NFL Astra post-response callback unavailable",error);}
    }
    return NextResponse.json({ ...result, marketTracking }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    if (!dryRun && error && typeof error==="object" && "recoveryCandidates" in error && Array.isArray(error.recoveryCandidates) && Date.now()-startedAt<170_000) {
      const candidates=error.recoveryCandidates as RecoveryCandidate[];
      try {after(async()=>{await investigatePublicGameFailures(raw,candidates)});}
      catch {console.warn("Football exact-game investigation deferred");}
    }
    console.error("Football market discovery failed", error);
    return NextResponse.json({ ok: false, sport: raw, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return withTursoReadCache(() => runCron(request));
}
