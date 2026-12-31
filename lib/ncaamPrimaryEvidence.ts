import {
  conferenceHybridDecision,
  isConferenceHybridDisplay,
  type ConferenceEvidence,
} from "./ncaamConferenceHybrid";
import { primaryGradeWindow } from "./ncaamPublicGrades";
import { verifiedNcaamFrozenMarket } from "./ncaamFrozenMarket";
import { ncaamDate, NCAAM_MARKET_POLICY } from "./ncaamMarketCore";
import { marketNumber, marketTime } from "./ncaamMarketFlow";
import { ncaamTrackingDigest, ncaamTrackingInputs, validNcaamTrackingForecast } from "./ncaamMarketTracking";
import type { NcaamTrackingActivation } from "./ncaamMarketTrackingPolicy";
import { PRIMARY_POLICY, scoreSpread, type SpreadInputs } from "./ncaamPrimarySpread";
import { readNcaamProgressivePack } from "./ncaamProgressiveConfig";
import { NCAAM_PROGRESSIVE, scoreNcaamProgressive, ncaamVenueAdjustment, type VenueFinal } from "./ncaamProgressive";
import type { TursoRow as Row } from "./tursoStore";
import { FIXTURE_REVISION, fixtureMarketMatches, fixtureForecastMatches } from "./ncaamFixtureIdentity";

export type Forecast = Record<string, any>;
export type Identity = ReturnType<typeof identity>;
export function identity(g: Row, policy: string = PRIMARY_POLICY) {
  return {
    policy,
    date: g.Date,
    gameId: g["Game ID"],
    tipoff: g["Game Time"],
    away: g["Away Team"],
    home: g["Home Team"],
    awayId: g["Away Team ID"],
    homeId: g["Home Team ID"],
    ...(g[FIXTURE_REVISION]?{fixtureRevision:g[FIXTURE_REVISION]}:{}),
  };
}
export const scheduleSource = "ESPN NCAAM schedule; ScoresAndOdds market lines";
export function matches(g: Row, id: Identity) {
  return (
    (id.policy === PRIMARY_POLICY || id.policy === NCAAM_PROGRESSIVE) &&
    g.Source === scheduleSource &&
    id.date === g.Date &&
    (id.fixtureRevision||"")===(g[FIXTURE_REVISION]||"") &&
    id.gameId === g["Game ID"] &&
    g["Game Key"] === [id.date, "ncaam", id.gameId].join("|") &&
    Date.parse(id.tipoff) === Date.parse(g["Game Time"]) &&
    id.homeId === g["Home Team ID"] &&
    id.awayId === g["Away Team ID"] &&
    id.away === g["Away Team"] &&
    id.home === g["Home Team"]
  );
}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}

export function primaryInputs(
  g: Row,
  rows: Row[],
  evidence: ConferenceEvidence | undefined,
  now: number,
  frozen: boolean,
  archive = true,
  recovering = false,
) {
  const id = identity(g),
    tip = marketTime(id.tipoff);
  const espn = conferenceHybridDecision(id, evidence).evidence;
  check(
    matches(g, id) &&
      g.Status === "STATUS_SCHEDULED" &&
      g.Completed === "FALSE" &&
      id.date === ncaamDate(tip) &&
      id.away !== id.home &&
      espn &&
      espn.awayTeamId === id.awayId &&
      espn.homeTeamId === id.homeId &&
      espn.awayConferenceId &&
      espn.homeConferenceId &&
      typeof evidence?.conferenceCompetition === "boolean" &&
      ["true", "false"].includes(g["Neutral Site"]?.toLowerCase()),
    "Missing or conflicting ESPN matchup data",
  );
  check(rows.length === 4, "Missing or duplicate market sides");
  const at = rows[0]["Updated At"],
    quoted = marketTime(at);
  const url = "https://www.scoresandodds.com/ncaab/consensus-picks?date=" + id.date;
  const { decision, sealBy } = primaryGradeWindow(id.date, id.tipoff);
  check(quoted <= now && (recovering ? quoted<tip : quoted <= decision), "Outside T−15 quote window");
  check(recovering ? now<tip : now <= (frozen ? sealBy : decision), "Outside pregame decision window");
  if (frozen)
    check(
      verifiedNcaamFrozenMarket(g, rows) && (!archive || rows.every((r) => r["Snapshot Time ET"] === at)),
      "Invalid frozen archive",
    );
  const ordered = [
    ["Spread", id.home],
    ["Spread", id.away],
    ["Total", "Over"],
    ["Total", "Under"],
  ].map(([m, s]) => {
    const row = rows.find((r) => r.Market === m && r.Selection === s);
    check(
      row && fixtureMarketMatches(g,row) &&
        row["Source URL"] === url &&
        row.Source === "ScoresAndOdds" &&
        row["Market Policy"] === NCAAM_MARKET_POLICY &&
        row["Updated At"] === at &&
        marketTime(row["Game Time"]) === tip &&
        ["Date", "Game Key", "Game ID", "Away Team", "Home Team", "Away Team ID", "Home Team ID"].every(
          (k) => row[k] === g[k],
        ) &&
        (m === "Spread" || row.Side === s) &&
        (frozen || (row["Snapshot Status"] === "LIVE" && !row["Frozen At"])),
      "Unpaired quote identity, source or time",
    );
    const { movementHistory: h, policy } = JSON.parse(row["Details JSON"]);
    check(
      policy === NCAAM_MARKET_POLICY &&
        Array.isArray(h) &&
        h.length &&
        h[0].snapshotTime === row["First Tracked At"] &&
        h[0].snapshotTime === rows[0]["First Tracked At"],
      "Missing common market open",
    );
    let previous = -Infinity;
    for (const p of h) {
      const time = marketTime(p.snapshotTime);
      check(
        time >= previous &&
          time <= quoted &&
          Number.isFinite(p.line) &&
          [p.moneyPct, p.betsPct].every((v) => Number.isFinite(v) && v >= 0 && v <= 100),
        "Invalid quote history",
      );
      previous = time;
    }
    const end = h.at(-1);
    check(
      end.line === marketNumber(row.Line) &&
        end.moneyPct === marketNumber(row["Current Handle %"]) &&
        end.betsPct === marketNumber(row["Current Bets %"]),
      "Quote differs from saved history",
    );
    return row;
  });
  const [home, away, over, under] = ordered;
  check(+home.Line === -Number(away.Line) && +over.Line === +under.Line && +over.Line > 0, "Conflicting lines");
  const input = ncaamTrackingInputs(g, rows, now);
  check(input && input.finalPregame === frozen && input.observedAt === at, "Missing paired history");
  const x: SpreadInputs = {
    history: input.histories.Spread,
    quoteAt: at,
    tipoff: id.tipoff,
    awayConference: espn.awayConferenceId,
    homeConference: espn.homeConferenceId,
    conferenceGame: evidence.conferenceCompetition,
    neutral: g["Neutral Site"].toLowerCase() === "true",
    awayMoney: marketNumber(away["Current Handle %"]),
    total: marketNumber(over.Line),
  };
  return { x, input, home, away };
}

// A preview may use a prior verified team baseline at the new live quote. A
// locked decision always requires the exact same paired quote and both histories.
export function evaluatePrimary(
  g: Row,
  rows: Row[],
  evidence: ConferenceEvidence | undefined,
  forecasts: Forecast[],
  bases: Map<string, Forecast>,
  activation: NcaamTrackingActivation | null,
  now: number,
  frozen: boolean,
  archive = true,
  policy: string = PRIMARY_POLICY,
  venueFinals?: VenueFinal[],
  onVerifiedTotal?: (value: { history: SpreadInputs["history"]; raw: number; baseTotal: number; quoteAt: string; baseAt: string; ratingsAt: string; forecast: Forecast; baseline: Forecast; historyDigest: string }) => void,
  recovering = false,
) {
  const id = identity(g, policy);
  const { x, input, home, away } = primaryInputs(g, rows, evidence, now, frozen, archive,recovering);
  const receipt = (score: ReturnType<typeof scoreSpread> & Partial<Omit<ReturnType<typeof scoreNcaamProgressive>, keyof ReturnType<typeof scoreSpread>>>) => {
    const side = score.side === "Home" ? home : away;
    const { history, ...context } = x;
    // Prices are optional metadata. Never import the tracker's default odds as a quote.
    const price = String(side.Odds ?? "").trim();
    const basis = typeof side["Odds Basis"] === "string" ? side["Odds Basis"].trim() : "";
    const supported =
      basis &&
      !/^(unknown|unverified|unavailable|n\/a)$/i.test(basis) &&
      /^[+-]?[1-9]\d{2,}$/.test(price) &&
      Number.isSafeInteger(Number(price)) &&
      (!/assumed/i.test(basis) || (price === "-110" && basis === "Assumed -110 spread/total prices"));
    return {
      ...id,
      score,
      quoteAt: x.quoteAt,
      odds: supported ? price : null,
      oddsBasis: supported ? basis : null,
      historyDigest: ncaamTrackingDigest(input.histories),
      context,
    };
  };
  const fallback = receipt(scoreSpread(x));
  try {
    const candidates = forecasts.filter(
      (f) => f.gameId === id.gameId && f.market_tracking?.final_pregame === frozen,
    );
    check(candidates.length === 1, "No unique paired team forecast");
    const f = candidates[0],
      t = f.market_tracking,
      base = bases.get(t.baseline_forecast_record_id);
    const at = marketTime(x.quoteAt),
      locked = marketTime(f.lockedAt);
    check(
      base && fixtureForecastMatches(g,base) && fixtureForecastMatches(g,f) &&
        activation &&
        isConferenceHybridDisplay(f, g) &&
        f.home_id === id.homeId &&
        f.away_id === id.awayId &&
        base.home_id === id.homeId &&
        base.away_id === id.awayId &&
        t.input_digest === f.inputDigest &&
        validNcaamTrackingForecast(f, base, activation, now),
      "Unverified team baseline or tracked forecast",
    );
    const ev = t.conference_hybrid.evidence;
    check(
      ev?.homeConferenceId === x.homeConference &&
        ev.awayConferenceId === x.awayConference &&
        f.neutral_site === x.neutral &&
        base.neutral_site === x.neutral,
      "Conflicting conference or venue",
    );
    check(
      t.source === "ScoresAndOdds" &&
        t.source_url === input.sourceUrl &&
        f.market.source === t.source &&
        f.market.source_url === input.sourceUrl &&
        t.decision_as_of === f.market.as_of &&
        t.published_at === f.lockedAt &&
        ["applied", "waiting_for_history"].includes(t.status) &&
        marketTime(t.baseline_captured_at) <= marketTime(t.decision_as_of) &&
        marketTime(t.decision_as_of) <= at &&
        marketTime(t.decision_as_of) <= locked &&
        locked <= now &&
        marketTime(f.ratings_observed_at) <= marketTime(base.lockedAt),
      "Unverified forecast source or time",
    );
    if (frozen)
      check(
        f.phase === "pregame" &&
          t.decision_as_of === x.quoteAt &&
          f.market.home_spread === +home.Line &&
          f.market.total === x.total &&
          ncaamTrackingDigest(t.histories) === fallback.historyDigest,
        "Frozen line or history mismatch",
      );
    const fields = [
      "home_rating",
      "away_rating",
      "home_court_points",
      "lineup_margin_change",
      "ratings_observed_at",
    ];
    check(
      fields.every((k) => f[k] != null && ncaamTrackingDigest(f[k]) === ncaamTrackingDigest(base[k])),
      "Missing or changed team inputs",
    );
    const team = {
      home: f.home_rating,
      away: f.away_rating,
      baseMargin: t.baseline_margin,
      player: f.lineup_margin_change,
      court: f.home_court_points,
      baseTotal: t.baseline_total,
    };
    if (policy === NCAAM_PROGRESSIVE) check(venueFinals, "Verified venue history unavailable");
    const sameQuote = t.decision_as_of === x.quoteAt && ncaamTrackingDigest(t.histories) === fallback.historyDigest;
    // Research receives only the same final evidence; no output enters a spread or public receipt.
    if (onVerifiedTotal && (frozen||recovering) && sameQuote) onVerifiedTotal({
      history: input.histories.Total, raw: t.market_models.total.raw_adjustment, baseTotal: t.baseline_total,
      quoteAt: x.quoteAt, baseAt: base.lockedAt, ratingsAt: f.ratings_observed_at, forecast: f, baseline: base,
      historyDigest: fallback.historyDigest,
    });
    // Raw signals must be from the current paired quote, not a stale preview.
    if (policy === NCAAM_PROGRESSIVE) check(sameQuote, "Waiting for a forecast matched to the progressive quote");
    const score = policy === NCAAM_PROGRESSIVE ? scoreNcaamProgressive({
      quoteAt: x.quoteAt, neutral: x.neutral, team, weights:readNcaamProgressivePack().weights,
      spread: {history: input.histories.Spread, raw: t.market_models.spread.raw_adjustment},
      total: {history: input.histories.Total, raw: t.market_models.total.raw_adjustment},
      venue: ncaamVenueAdjustment(venueFinals!,at,id.homeId,id.awayId,x.neutral),
    }) : scoreSpread(x, team);
    return {
      ...receipt(score),
      recordId: f.recordId as string,
      lockedAt: f.lockedAt as string,
      baselineId: base.recordId as string,
      baselineAt: base.lockedAt as string,
      ratingsAt: f.ratings_observed_at as string,
      reason: "",
    };
  } catch (error) {
    return {
      ...fallback,
      recordId: null,
      lockedAt: null,
      baselineId: null,
      baselineAt: null,
      ratingsAt: null,
      reason: error instanceof Error ? error.message : "Team inputs unavailable",
    };
  }
}
export type Evaluation = ReturnType<typeof evaluatePrimary>;

/** Display-only recovery of an already saved, exact progressive calculation.
 * Use the actual four captured histories truncated to its original quote,
 * and rerun the same validator/scorer at the saved publication clock.
 * Never use this receipt for a final lock, official review, or settlement.
 */
export function lastSavedPrimaryPreview(
  g: Row, rows: Row[], evidence: ConferenceEvidence | undefined,
  forecasts: Forecast[], bases: Map<string, Forecast>,
  activation: NcaamTrackingActivation | null, now: number,
  venueFinals?: VenueFinal[],
): Evaluation | undefined {
  try {
    const tip = marketTime(g["Game Time"]);
    if (g.Status !== "STATUS_SCHEDULED" || g.Completed !== "FALSE" || now >= tip || !venueFinals) return;
    const candidates = forecasts.filter(f => f.gameId === g["Game ID"] &&
      typeof f.market_tracking?.final_pregame === "boolean");
    if (candidates.length !== 1 || rows.length !== 4) return;
    const f = candidates[0], t = f.market_tracking;
    const at = marketTime(t.decision_as_of), saved = marketTime(f.lockedAt);
    const { decision, sealBy } = primaryGradeWindow(g.Date,g["Game Time"]);
    const frozen=t.final_pregame===true;
    if (!(at <= saved && saved <= now && at <= decision && saved <= (frozen ? sealBy : decision) && at < tip)) return;
    // Exact actually frozen forecasts can remain visible while the immutable
    // receipt is waiting to seal, but are still display-only Pending.
    if (frozen) {
      const v=evaluatePrimary(g,rows,evidence,[f],bases,activation,saved,true,false,NCAAM_PROGRESSIVE,venueFinals);
      return v.recordId === f.recordId && v.quoteAt === t.decision_as_of && v.score.combinedHome != null ? v : undefined;
    }
    // Do not use later prices or split values. All four sides must actually
    // contain the same old timestamp (no interpolation or inferred splits).
    const prior = rows.map(row => {
      const details = JSON.parse(row["Details JSON"]);
      const h = details.movementHistory;
      if (!Array.isArray(h) || details.policy !== NCAAM_MARKET_POLICY ||
          !(at <= marketTime(row["Updated At"]) && marketTime(row["Updated At"]) <= now)) throw Error("Missing saved tape");
      const old = h.filter(p => marketTime(p.snapshotTime) <= at);
      const points = old.filter(p => p.snapshotTime === t.decision_as_of);
      if (points.length !== 1 || old.at(-1)!==points[0]) throw Error("Missing exact saved quote");
      const point = points[0];
      if (![point.line,point.betsPct,point.moneyPct].every(Number.isFinite)) throw Error("Incomplete saved splits");
      return {...row, "Updated At":t.decision_as_of, "Snapshot Status":"LIVE", "Frozen At":"",
        "Current Bets %":String(point.betsPct), "Current Handle %":String(point.moneyPct),
        Line:String(point.line), Odds:"", "Odds Basis":"",
        "Details JSON":JSON.stringify({...details,movementHistory:old})};
    });
    const v=evaluatePrimary(g,prior,evidence,[f],bases,activation,saved,false,false,NCAAM_PROGRESSIVE,venueFinals);
    return v.recordId === f.recordId && v.quoteAt === t.decision_as_of && v.score.combinedHome != null ? v : undefined;
  } catch { return undefined; }
}
