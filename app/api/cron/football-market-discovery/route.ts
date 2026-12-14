import {refreshAstraCheckpoints} from "../../../../lib/nflAstraCheckpoints";
import { publishAstra, useAstraWriter } from "../../../../lib/nflAstraStore";
import { publishDueNflGrades } from "../../../../lib/nflPublicGradeStore";
import { NextRequest, NextResponse } from "next/server";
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
  try {
    const startedAt = Date.now();
    if (raw === "NFL" && !dryRun) {
      try { if (useAstraWriter()) await publishAstra(); else await publishDueNflGrades(); }
      catch (error) { console.warn("NFL decision window unavailable", error); }
    }
    const refresh = dryRun ? null : await scheduledMarketRefresh(raw, "market", startedAt);
    if (refresh && !refresh.due) return NextResponse.json({ ok: true, sport: raw, skipped: true, refresh });
    if (raw==="NFL" && !dryRun) {
      try { await refreshAstraCheckpoints(startedAt); }
      catch(error){console.warn("NFL Astra context held",error instanceof Error?error.message:"unavailable");}
    }
    const result = dryRun
      ? await inspectPostedFootballMarkets(raw as FootballSport)
      : await syncPostedFootballMarkets(raw as FootballSport);
    const marketTracking = dryRun || !("refreshCompleted" in result && result.refreshCompleted === true)
      ? null : await refreshFootballMarketProjections(raw, Date.now());
    if (!dryRun && "refreshCompleted" in result && result.refreshCompleted === true) {
      await recordScheduledMarketRefresh(raw, "market", startedAt);
    }
    return NextResponse.json({ ...result, marketTracking }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    console.error("Football market discovery failed", error);
    return NextResponse.json({ ok: false, sport: raw, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return withTursoReadCache(() => runCron(request));
}
