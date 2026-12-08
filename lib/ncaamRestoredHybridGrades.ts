import { isConferenceHybridDisplay } from "./ncaamConferenceHybrid";
import { ncaamFlipGrade } from "./ncaamFlipGrade";
import { verifiedNcaamFrozenMarket } from "./ncaamFrozenMarket";
import { ncaamRowKey } from "./ncaamMarketCore";
import { ncaamTrackingDigest } from "./ncaamMarketTracking";
import { gradeWindow, type HybridGradeCard, type PublishedHybridGrade } from "./ncaamPublicGrades";
import type { TursoRow } from "./tursoStore";

export type RestoredHybridGrade = Omit<HybridGradeCard, "policy"> & {
  restoredAfterTip: true;
  evidence: {
    preTipBoardCapturedAt: string;
    preTipBoardSha256: string;
    frozenQuartetSha256: string;
  };
};

// December 8 collector interruption between the weekly freeze and archive
// write. The original pre-tip digest was supplied with the incident. The
// quartet digest binds the exact frozen rows independently read from the
// dated public board. Neither timestamp is a grade publication time.
const bucknell = {
  date: "2026-12-08", gameId: "401921090", tipoff: "2026-12-08T23:00:00Z",
  away: "Bucknell Bison", home: "UMBC Retrievers", awayId: "2083", homeId: "2378",
  recordId: "401921090|ncaam-v0.20-conference-hybrid-2026-11-30|98c22126a981e1e84651ac9cc0b676d580be313fbb3c54a764e16e43b6dd1cda",
  baselineId: "401921090|ncaam-v0.21-pace-opponent-response-2026-12-07|pregame|c1b287f592d453b1",
  quoteAt: "2026-12-08T22:40:12.111Z", lockedAt: "2026-12-08T22:45:22.198Z",
  evidence: {
    preTipBoardCapturedAt: "2026-12-08T22:59:45.295911554Z",
    preTipBoardSha256: "dc01bee49f2a2bb2612114beb524d96fb1a231cb60fbf56a7ce4cea895ba7531",
    frozenQuartetSha256: "688cf2f223548f6ebbfb420c8450966c9d1396b84b1ffbb5e97d5dc0da20686a",
  },
} as const;

/** Dated display only. The forecast bundle has already verified the saved
 * overlay against its native baseline. This path never issues a receipt. */
export function ncaamRestoredHybridGrades(date: string, games: TursoRow[], splits: TursoRow[],
  verifiedForecasts: Record<string, any>[], published: PublishedHybridGrade[], now: number): RestoredHybridGrade[] {
  const c = bucknell, tip = Date.parse(c.tipoff);
  if (date !== c.date || !(now >= tip)) return [];
  const matches = games.filter(game => game["Game ID"] === c.gameId);
  if (matches.length !== 1) return [];
  const [game] = matches;
  if (game.Date !== c.date || Date.parse(game["Game Time"]) !== tip || !["STATUS_IN_PROGRESS", "STATUS_FINAL"].includes(game.Status)
    || game["Away Team"] !== c.away || game["Home Team"] !== c.home || game["Away Team ID"] !== c.awayId || game["Home Team ID"] !== c.homeId
    || published.some(card => card.gameId === c.gameId && card.date === c.date && Date.parse(card.tipoff) === tip)) return [];

  const rows = splits.filter(row => row["Game ID"] === c.gameId || row["Game Key"] === game["Game Key"]);
  const frozen = verifiedNcaamFrozenMarket(game, rows);
  if (!frozen || frozen.quoteAt !== c.quoteAt || frozen.homeSpread !== -4.5 || frozen.total !== 139.5
    || ncaamTrackingDigest(rows.sort((a,b) => ncaamRowKey(a).localeCompare(ncaamRowKey(b)))) !== c.evidence.frozenQuartetSha256) return [];

  const forecasts = verifiedForecasts.filter(f => f.recordId === c.recordId);
  if (forecasts.length !== 1) return [];
  const [f] = forecasts, t = f.market_tracking;
  const lock = Date.parse(c.lockedAt), evidenceAt = Date.parse(c.evidence.preTipBoardCapturedAt);
  if (!t || !isConferenceHybridDisplay(f, game) || f.away_id !== c.awayId || f.home_id !== c.homeId
    || f.phase !== "pregame" || f.lockedAt !== c.lockedAt || t.published_at !== c.lockedAt
    || t.final_pregame !== true || t.baseline_forecast_record_id !== c.baselineId
    || t.decision_as_of !== c.quoteAt || f.market?.as_of !== c.quoteAt || f.market.source !== "ScoresAndOdds"
    || f.market.home_spread !== frozen.homeSpread || f.market.total !== frozen.total
    || !(frozen.quoted <= lock && lock <= gradeWindow(c.tipoff).deadline && lock <= evidenceAt && evidenceAt < tip)
    || t.baseline_margin !== 5.523607043121974 || -f.fair_home_spread !== 3.5236070431219737) return [];

  const edge = -f.fair_home_spread + frozen.homeSpread, pick = `${c.away} +4.5`;
  const grade = ncaamFlipGrade("Spread", t.baseline_margin + frozen.homeSpread, edge, frozen.homeSpread);
  const totalEdge = f.total - frozen.total;
  if (grade?.grade !== "B" || grade.change !== 2 || f.spread_pick !== pick || f.home_spread_edge !== edge
    || ![t.baseline_total, totalEdge].every(Number.isFinite) || f.total_edge !== totalEdge
    || ncaamFlipGrade("Total", t.baseline_total - frozen.total, totalEdge, frozen.homeSpread)) return [];
  return [{...c, restoredAfterTip:true, markets:[{market:"Spread", ...grade, pick, line:4.5, edge}]}];
}
