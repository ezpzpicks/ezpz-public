/** Prospective sign policy only; baseline model, sizing and source stay unchanged. */
export const NCAAM_CONFERENCE_HYBRID_MODEL = "ncaam-v0.20-conference-hybrid-2026-11-30";
export const NCAAM_CONFERENCE_HYBRID_FROM_ET = "2026-11-30";
export const NCAAM_CONFERENCE_HYBRID_FROM = "2026-11-30T05:00:00.000Z";
const BIG_FIVE = new Set(["2", "4", "7", "8", "23"]);
const ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard";
const etDay = new Intl.DateTimeFormat("en-CA", {timeZone:"America/New_York", year:"numeric", month:"2-digit", day:"2-digit"});
type Row = Record<string, any>;

export type ConferenceEvidence = {
  // ESPN event flag for the separate probability model. Excluded from the hybrid fingerprint.
  conferenceCompetition?: boolean;
  providerDate: string; season: number; gameId: string; tipoff: string;
  awayTeamId: string; homeTeamId: string; awayConferenceId: string | null; homeConferenceId: string | null;
};
export const espnConferenceId = (id: unknown) =>
  (typeof id === "number" || typeof id === "string") && /^[1-9]\d*$/.test(String(id)) ? String(id) : null;

export function conferenceHybridActive(tip: string, publishedAt: number) {
  const n = Date.parse(tip);
  return Number.isFinite(n) && Number.isFinite(publishedAt) && publishedAt >= Date.parse(NCAAM_CONFERENCE_HYBRID_FROM)
    && publishedAt < n && etDay.format(n) >= NCAAM_CONFERENCE_HYBRID_FROM_ET;
}

export function conferenceHybridDecision(game: {gameId:string; tipoff:string}, evidence?: ConferenceEvidence | null) {
  const tip = Date.parse(game.tipoff), day = etDay.format(tip);
  const [y,m] = day.split("-").map(Number);
  const expectedSeason = y + (m >= 7 ? 1 : 0);
  const providerDay = typeof evidence?.providerDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(evidence.providerDate)
    ? Date.parse(evidence.providerDate+"T12:00:00Z") : NaN;
  const verified = !!evidence && evidence.gameId === game.gameId && Date.parse(evidence.tipoff) === tip
    && evidence.season === expectedSeason && Math.abs(providerDay - Date.parse(day+"T12:00:00Z")) <= 86_400_000
    && /^[1-9]\d*$/.test(evidence.awayTeamId) && /^[1-9]\d*$/.test(evidence.homeTeamId)
    && evidence.awayTeamId !== evidence.homeTeamId;
  const away = verified ? espnConferenceId(evidence.awayConferenceId) : null;
  const home = verified ? espnConferenceId(evidence.homeConferenceId) : null;
  const reason = !away || !home ? "unknown_or_ambiguous" : BIG_FIVE.has(away) || BIG_FIVE.has(home) ? "big_five_present" : "both_outside_big_five";
  return { policy:NCAAM_CONFERENCE_HYBRID_MODEL, effective_at:NCAAM_CONFERENCE_HYBRID_FROM, game_date_et:day,
    multiplier: reason === "both_outside_big_five" ? -2 : 2, reason,
    evidence: verified ? { providerDate:evidence.providerDate, season:evidence.season, gameId:evidence.gameId,
      tipoff:evidence.tipoff, awayTeamId:evidence.awayTeamId, homeTeamId:evidence.homeTeamId, awayConferenceId:away, homeConferenceId:home } : null,
    source_url: verified ? `${ESPN}?dates=${evidence.providerDate.replaceAll("-","")}&groups=50&limit=1000` : null };
}

export function isConferenceHybridDisplay(saved: Row, game: Record<string, string>) {
  const t = saved.market_tracking, decision = t?.conference_hybrid;
  if (saved.modelVersion !== NCAAM_CONFERENCE_HYBRID_MODEL || !decision || !conferenceHybridActive(saved.tipoff, Date.parse(saved.lockedAt))
    || saved.gameId !== game["Game ID"] || saved.away_team !== game["Away Team"] || saved.home_team !== game["Home Team"]
    || Date.parse(saved.tipoff) !== Date.parse(game["Game Time"]) || decision.game_date_et !== game.Date) return false;
  if (decision.evidence && (decision.evidence.awayTeamId !== game["Away Team ID"] || decision.evidence.homeTeamId !== game["Home Team ID"])) return false;
  const expected = conferenceHybridDecision({gameId:saved.gameId,tipoff:saved.tipoff}, decision.evidence);
  return decision.policy === expected.policy && decision.effective_at === expected.effective_at && decision.reason === expected.reason
    && decision.multiplier === expected.multiplier && decision.source_url === expected.source_url;
}
