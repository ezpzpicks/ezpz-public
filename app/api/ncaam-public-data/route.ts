import { NextRequest, NextResponse } from "next/server";
import { ncaamWorkGradeResponse } from "../../../lib/ncaamWorkGradeView";
import { readNcaamPublicData } from "../../../lib/ncaamMarket";
import { ncaamDate } from "../../../lib/ncaamMarketCore";
import { withTursoReadCache } from "../../../lib/tursoStore";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  if (request.nextUrl.searchParams.get("view") === "work") return ncaamWorkGradeResponse(request);
  try {
    const data = await withTursoReadCache(() => readNcaamPublicData(request.nextUrl.searchParams.get("date") || ncaamDate()));
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ ok: false, sport: "NCAAM", error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
