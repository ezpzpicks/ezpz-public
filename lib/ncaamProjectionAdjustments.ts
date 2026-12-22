import { isNcaamMarketTracked, NCAAM_MARKET_TRACKING } from "./ncaamMarketTrackingPolicy";

/** Spread deltas describe team strength, rather than the inverse handicap sign. */
export function ncaamProjectionAdjustments(forecast: Record<string, any> | undefined) {
  const info = forecast?.market_tracking;
  if (!isNcaamMarketTracked(forecast) || info?.status !== "applied"
    || typeof info.spread_adjustment !== "number" || !Number.isFinite(info.spread_adjustment)
    || typeof info.total_adjustment !== "number" || !Number.isFinite(info.total_adjustment)) return null;
  const margin = info.spread_adjustment, total = info.total_adjustment;
  return { homeSpread: margin, awaySpread: -margin, total,
    homeScore: (total + margin) / 2, awayScore: (total - margin) / 2 };
}

/**
 * The saved team forecast already includes market movement. The Astra receipt
 * has a separate score illustration derived from the quoted total.
 * Called only for prospective Astra games after the slate/receipt identity join.
 */
export function savedNcaamTeamScore(f: Record<string, any>, game: Record<string, string>) {
  const tip = Date.parse(game["Game Time"]), saved = Date.parse(f.lockedAt);
  if (game.Completed === "TRUE" || game.Status === "STATUS_FINAL"
    || game["Game Key"] !== [game.Date, "ncaam", f.gameId].join("|")
    || !f.recordId || f.gameId !== game["Game ID"] || Date.parse(f.tipoff) !== tip || !(saved < tip)
    || (f.phase !== "early" && f.phase !== "pregame")
    || !f.away_id || !f.home_id || f.away_id !== game["Away Team ID"] || f.home_id !== game["Home Team ID"]
    || f.away_team !== game["Away Team"] || f.home_team !== game["Home Team"]
    || ![f.away_score, f.home_score].every(n => Number.isFinite(n) && n > 0)) return null;

  const score = { away: f.away_score as number, home: f.home_score as number };
  const t = f.market_tracking, delta = ncaamProjectionAdjustments(f);
  // Only annotate scores when the applied margin and total effects reproduce
  // BOTH saved team changes. Partial inputs cannot identify a team's share.
  const matches = (actual: number, base: number, change: number) =>
    Number.isFinite(actual) && Number.isFinite(base) && Math.abs(actual - base - change) < 1e-6;
  const quote = Date.parse(t?.decision_as_of), captured = Date.parse(t?.baseline_captured_at);
  const verified = delta && Number.isFinite(f.fair_home_spread) &&
    String(t.baseline_forecast_record_id).split("|")[0] === f.gameId &&
    /^[a-f0-9]{64}$/.test(t.input_digest) && f.recordId === [f.gameId, f.modelVersion, t.input_digest].join("|") &&
    (t.source === "ESPN" || t.source === "ScoresAndOdds") && t.source === f.market?.source &&
    quote === Date.parse(f.market.as_of) && quote <= saved && saved - quote <= NCAAM_MARKET_TRACKING.maximum_market_age_minutes * 60_000 &&
    Date.parse(t.published_at) === saved && captured <= saved &&
    (!t.final_pregame || (t.source === "ScoresAndOdds" && captured <= quote)) &&
    matches(score.away, t.baseline_away, delta.awayScore) &&
    matches(score.home, t.baseline_home, delta.homeScore) &&
    matches(f.total, t.baseline_total, delta.total) &&
    matches(-f.fair_home_spread, t.baseline_margin, delta.homeSpread);
  return { ...score, adjustments: verified ? delta : null };
}

/**
 * Projection display only. ESPN can swap nominal home/away at neutral sites.
 * A verified game total is order-independent; spread and grade evidence are not.
 */
export function savedNcaamNeutralTeamScore(rows: Record<string, any>[], game: Record<string, string>) {
  const id = game["Game ID"], tip = Date.parse(game["Game Time"]);
  const away = game["Away Team ID"], home = game["Home Team ID"];
  if (game["Neutral Site"] !== "true" || !id || !away || !home || away === home
    || !Number.isFinite(tip) || game["Game Key"] !== [game.Date, "ncaam", id].join("|")
    || new Intl.DateTimeFormat("en-CA", {timeZone: "America/New_York", year: "numeric",
      month: "2-digit", day: "2-digit"}).format(tip) !== game.Date) return null;

  let best: {away: number; home: number; adjustments: null; lockedAt: string;
    totalDisplay?: {selection: string; detail: string; sourceUrl: string}} | null = null;
  let newest = -Infinity;
  for (const f of rows) {
    if (f.gameId !== id || f.neutral_site !== true || Date.parse(f.tipoff) !== tip
      || f.away_id !== home || f.home_id !== away || !f.away_team || !f.home_team
      || f.away_team !== game["Home Team"] || f.home_team !== game["Away Team"]
      || (f.phase !== "early" && f.phase !== "pregame")
      || ![f.away_score, f.home_score].every(n => Number.isFinite(n) && n > 0)) continue;
    const saved = Date.parse(f.lockedAt), t = f.market_tracking;
    if (!(saved < tip && saved > newest) || !t || !f.modelVersion
      || !/^[a-f0-9]{64}$/.test(t.input_digest)
      || f.recordId !== [id, f.modelVersion, t.input_digest].join("|")
      || Date.parse(t.published_at) !== saved || !(Date.parse(t.decision_as_of) <= saved)
      || !(Date.parse(t.baseline_captured_at) <= saved)) continue;
    newest = saved;
    best = {away: f.home_score, home: f.away_score, adjustments: null, lockedAt: f.lockedAt};
    const market = f.market, line = market?.total, observed = Date.parse(market?.as_of);
    if (t.status === "applied" && t.source === "ScoresAndOdds" && market?.source === t.source
      && typeof market.source_url === "string" && market.source_url.startsWith("https://www.scoresandodds.com/ncaab/")
      && observed === Date.parse(t.decision_as_of) && observed <= saved
      && saved - observed <= NCAAM_MARKET_TRACKING.maximum_market_age_minutes * 60_000
      && typeof line === "number" && line > 0 && line < 300 && Number.isFinite(f.total)
      && Math.abs(f.total - f.away_score - f.home_score) < 1e-6) {
      const edge = f.total - line;
      const selection = Math.abs(edge) < 1e-9 ? `Even ${line}` : `${edge > 0 ? "Over" : "Under"} ${line}`;
      if (f.total_pick === selection && Number.isFinite(f.total_edge) && Math.abs(f.total_edge - edge) < 1e-6)
        best.totalDisplay = {selection, detail: `${Math.abs(edge).toFixed(1)} pt edge`, sourceUrl: market.source_url};
    }
  }
  return best;
}
