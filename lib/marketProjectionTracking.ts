import { validRecoveredNcaafInputs, type PregameRecovery } from "./ncaafPregameRecovery";
import { finalCaptureInWindow } from "./pregameFinalWindow";
import { NBA_CONDITIONAL_RETURN_VERSION, workloadStillCurrent } from "./nbaConditionalWorkload";
import { footballTeamKey } from "./footballTeamTrends";
import { ncaamFlowFeatures, ncaamMarketAdjustment, sameInputCappedComparator, validateMarketCapPolicy, type MarketCapPolicy, type MarketPoint, type MarketName } from "./ncaamMarketFlow";
import { MARKET_PROJECTION_PARAMETERS as P, MARKET_PROJECTION_POLICY, trackingModelVersion, REVERSED_MARKET_FROM, REVERSED_MARKET_POLICY,
  type TrackingSport, type MarketProjectionActivation } from "./marketProjectionPolicy";
import { NCAAF_STANDALONE_MODEL, NCAAF_STANDALONE_TRACKING_MODEL, NCAAF_STANDALONE_MARKET_POLICY,
  NCAAF_STANDALONE_EFFECTIVE_AT, standaloneProjectionPoints, ncaafAmericanPrice,
  ncaafPaperGrades, type NcaafPaperPrices } from "./ncaafStandalone";

import { NCAAF_PROGRESSIVE, NCAAF_PROGRESSIVE_HASH, eligibleDay, progressiveSpread, progressiveStatus, qualifiesSpread, spreadEvidence } from "./ncaafProgressive";

import { NCAAF_COMBINED_HASH, NCAAF_COMBINED_TOTAL_HASH, NCAAF_COMBINED_CUTOVER, NCAAF_DUAL_TOTAL_CUTOVER, NCAAF_DUAL_TOTAL_HASH, TOTAL_MATCHUP_FEATURES, combinedSpreadHomeCover, dualTotalReceipt, confirmationReceipt, spreadConfirmationFeatures, totalProjectionReceipt, validConfirmationReceipt, type CombinedModels } from "./ncaafCombined";

type Row = Record<string, any>;
export type ProjectionBaseline = { sourceDataset?: "daily_slate" | "game_previews"; sport: TrackingSport; recordId: string; gameId: string; date: string; tipoff: string;
  lockedAt: string; modelVersion: string; away_team: string; home_team: string; home_score: number; away_score: number;
  total: number; fair_home_spread: number; original: Row };
export type ProjectionInputs = { histories: Record<MarketName, MarketPoint[]>; observedAt: string; finalPregame: boolean;
  source: "ScoresAndOdds"; prices?: NcaafPaperPrices; recovery?: PregameRecovery };
export const isStandaloneNcaafBaseline = (base: ProjectionBaseline) =>
  base.sport === "NCAAF" && base.modelVersion === NCAAF_STANDALONE_MODEL;
export class ProjectionDataPending extends Error {}
export const projectionNumber = (v: unknown): number | null => v == null || typeof v === "boolean" || String(v).trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v);
export function projectionTime(value: unknown) {
  const raw = String(value || "").trim();
  return /(?:Z|[+-]\d\d:\d\d| EST| EDT)$/.test(raw) ? Date.parse(raw.replace(/ EST$/, " -0500").replace(/ EDT$/, " -0400")) : NaN;
}
export const projectionGameKey = (sport: TrackingSport, date: string, away: string, home: string, tipoff: string) =>
  `${date}|${sport}|${footballTeamKey(away, sport)}|${footballTeamKey(home, sport)}|${projectionTime(tipoff)}`;
export function normalizeProjectionBaseline(sport: TrackingSport, row: Row, date: string, tipoff: string): ProjectionBaseline | null {
  if (row.market_tracking || row["Market Tracking JSON"]) return null;
  const nba = sport === "NBA", away = String(nba ? row.away_team : row["Away Team"] || ""), home = String(nba ? row.home_team : row["Home Team"] || "");
  const lockedAt = nba ? row.lockedAt : row["Build At"] || row["Build Captured At"];
  const captured = projectionTime(lockedAt), tip = projectionTime(tipoff);
  if (!away || !home || !Number.isFinite(captured) || !Number.isFinite(tip) || captured >= tip
    || /FINAL|IN_PROGRESS|CANCEL|POSTPON/.test(String(row.Status || "")) || /^(TRUE|YES|1)$/i.test(String(row.Completed || ""))) return null;
  let margin = nba ? -(projectionNumber(row.fair_home_spread) ?? NaN) : projectionNumber(row["Projected Margin"]);
  let total = projectionNumber(nba ? row.total : row["Projected Total"]);
  // Independent NFL spread/total models retain their full precision in saved proofs.
  if (sport === "NFL") {
    try { const c = JSON.parse(row["Spread Model JSON"] || "null"); if (c?.ready) margin = projectionNumber(c.margin); } catch { return null; }
    try { const c = JSON.parse(row["Total Model JSON"] || "null"); if (c?.ready) total = projectionNumber(c.tree_total); } catch { return null; }
  }
  const modelVersion = String(nba ? row.modelVersion : row["Model Version"] || "");
  if (sport === "NCAAF" && modelVersion === NCAAF_STANDALONE_MODEL) {
    const proof = standaloneProjectionPoints(row, date, tip, captured);
    if (!proof) return null;
    ({ margin, total } = proof);
  }
  if (!modelVersion || modelVersion.includes("market-tracking") || margin == null || !Number.isFinite(margin) || total == null
    || !(total > Math.abs(margin))) return null;
  const homeScore = (total + margin) / 2, awayScore = (total - margin) / 2;
  for (const [value, expected] of [[nba ? row.home_score : row["Projected Home"], homeScore], [nba ? row.away_score : row["Projected Away"], awayScore]]) {
    const n = projectionNumber(value); if (n == null || Math.abs(n - Number(expected)) > .2) return null;
  }
  const key = projectionGameKey(sport, date, away, home, tipoff);
  return { sport, recordId: String(row.recordId || `${key}|${captured}|${modelVersion}`), gameId: String(nba ? row.gameId : row["Game ID"] || key),
    date, tipoff: new Date(tip).toISOString(), lockedAt: new Date(captured).toISOString(), modelVersion,
    away_team: away, home_team: home, home_score: homeScore, away_score: awayScore, total, fair_home_spread: -margin, original: row };
}

/** Paired side histories must share the same sport, teams, kickoff and observation. */
export function projectionTrackingInputs(base: ProjectionBaseline, rows: Row[], now: number): ProjectionInputs {
  const tip = projectionTime(base.tipoff), team = (v: unknown) => footballTeamKey(String(v || ""), base.sport);
  const matches = rows.filter(r => r.Date === base.date && team(r["Away Team"]) === team(base.away_team)
    && team(r["Home Team"]) === team(base.home_team) && projectionTime(r["Game Time"]) === tip);
  const histories = {} as Record<MarketName, MarketPoint[]>;
  const standalone = isStandaloneNcaafBaseline(base);
  const prices = standalone ? {} as NcaafPaperPrices : undefined;
  let observedAt = "", finalPregame = true;
  const canonical = (p: MarketPoint) => JSON.stringify([p.line, p.betsPct, p.moneyPct]);
  for (const market of ["Spread", "Total"] as const) {
    const selected = (r: Row, primary: boolean) => r.Market === market && (market === "Spread"
      ? team(r.Selection) === team(primary ? base.home_team : base.away_team)
      : String(r.Side || r.Selection).toLowerCase() === (primary ? "over" : "under"));
    const first = matches.filter(r => selected(r, true)), second = matches.filter(r => selected(r, false));
    if (first.length !== 1 || second.length !== 1) throw new ProjectionDataPending("Waiting for a complete paired spread and total market.");
    const decode = (r: Row) => {
      if (r.Source !== "ScoresAndOdds") throw new Error("Unverified market source.");
      const end = projectionTime(r["Updated At"]);
      if (!Number.isFinite(end) || end > now || end >= tip || now - end > P.maximum_market_age_minutes * 60000)
        throw new ProjectionDataPending("Waiting for fresh pregame market observations.");
      const iso = new Date(end).toISOString();
      if (observedAt && observedAt !== iso) throw new Error("Paired markets have different observation times.");
      observedAt = iso; finalPregame &&= r["Snapshot Status"] === "FINAL_PREGAME";
      const raw = JSON.parse(r["Details JSON"] || "{}");
      if (!Array.isArray(raw.movementHistory)) throw new ProjectionDataPending("Waiting for verified movement history.");
      const points = new Map<number, MarketPoint>();
      const add = (t: number, line: unknown, bets: unknown, money: unknown) => {
        if (!Number.isFinite(t) || t > end || t >= tip) return;
        const value = projectionNumber(line), b = projectionNumber(bets), m = projectionNumber(money);
        if (value == null || [b, m].some(n => n != null && (n < 0 || n > 100))) throw new Error("Invalid reported quote or split share.");
        const placeholder = b === m && (b === 0 || b === 100);
        const p = { snapshotTime: new Date(t).toISOString(), line: value, betsPct: placeholder ? null : b, moneyPct: placeholder ? null : m };
        if (points.has(t) && canonical(points.get(t)!) !== canonical(p)) throw new Error("Conflicting market observations.");
        points.set(t, p);
      };
      for (const p of raw.movementHistory) add(projectionTime(p.snapshotTime), p.line, p.betsPct, p.moneyPct);
      add(end, r.Line, r["Current Bets %"], r["Current Handle %"]);
      const frozen = r["Frozen At"] || (standalone ? raw.frozenAt : "");
      if ((frozen || (standalone && r["Snapshot Status"] === "FINAL_PREGAME")) && projectionTime(frozen) !== end)
        throw new Error("Final quote disagrees with its frozen time.");
      return points;
    };
    const a = decode(first[0]), b = decode(second[0]), paired: MarketPoint[] = [];
    for (const [t, p] of [...a.entries()].sort(([x], [y]) => x - y)) {
      const other = b.get(t); if (!other) continue;
      if (Math.abs(market === "Spread" ? p.line + other.line : p.line - other.line) > 1e-7
        || ["betsPct", "moneyPct"].some(k => { const x = p[k as "betsPct"], y = other[k as "betsPct"]; return x != null && y != null && Math.abs(x + y - 100) > 1.01; }))
        throw new Error("Paired lines or split shares disagree.");
      paired.push(p);
    }
    if (!paired.length || paired.at(-1)!.snapshotTime !== observedAt) throw new Error("The latest quote lacks a paired observation.");
    histories[market] = paired;
    if (prices) prices[market] = { high: ncaafAmericanPrice(first[0].Odds), low: ncaafAmericanPrice(second[0].Odds) };
  }
  if (finalPregame && !finalCaptureInWindow(tip, projectionTime(observedAt))) throw new Error("Final capture is outside the existing pregame window.");
  return { histories, observedAt, finalPregame, source: "ScoresAndOdds", ...(prices ? { prices } : {}) };
}
export function projectionFingerprint(base: ProjectionBaseline, inputs: ProjectionInputs, capPolicy?: MarketCapPolicy, progressive = false, combined = false, dualTotal = false) {
  validateMarketCapPolicy(capPolicy);
  const material = (h: MarketPoint[]) => h.filter((p, i) => !i || JSON.stringify([p.line, p.betsPct, p.moneyPct]) !== JSON.stringify([h[i-1].line, h[i-1].betsPct, h[i-1].moneyPct]));
  return { ...(progressive ? { progressive: NCAAF_PROGRESSIVE_HASH } : {}), ...(combined ? { confirmation: NCAAF_COMBINED_HASH, lineTotal: NCAAF_COMBINED_TOTAL_HASH } : {}), ...(dualTotal ? {totalMatchup:NCAAF_DUAL_TOTAL_HASH} : {}), policy: MARKET_PROJECTION_POLICY, parameters: P, baseline: base, spread: material(inputs.histories.Spread),
    total: material(inputs.histories.Total), final: inputs.finalPregame, ...(capPolicy ? { adjustment_cap_policy: capPolicy } : {}),
    ...(inputs.prices ? { prices: inputs.prices } : {}), ...(inputs.recovery ? { recovery: inputs.recovery } : {}) };
}
export function buildMarketTrackedProjection(base: ProjectionBaseline, inputs: ProjectionInputs, activation: MarketProjectionActivation, now: number, digest: string, capPolicy?: MarketCapPolicy, reversed = false, progressive = false, combined?: CombinedModels): Row {
  validateMarketCapPolicy(capPolicy);
  if (base.modelVersion === NBA_CONDITIONAL_RETURN_VERSION && (inputs.finalPregame || !workloadStillCurrent(base,now)))
    throw new ProjectionDataPending("The early conditional workload needs a new near-tip rotation.");
  const tip = projectionTime(base.tipoff), observed = projectionTime(inputs.observedAt), captured = projectionTime(base.lockedAt);
  const standalone = isStandaloneNcaafBaseline(base);
  const recovered = inputs.recovery !== undefined && standalone && progressive && inputs.finalPregame
    && validRecoveredNcaafInputs(base,inputs,now);
  if (inputs.recovery && !recovered) throw new Error("Invalid archived pregame recovery");
  const calculationClock = recovered ? observed : now;
  if (standalone) {
    const native = normalizeProjectionBaseline("NCAAF", base.original, base.date, base.tipoff);
    const identity = ["recordId", "gameId", "lockedAt", "away_team", "home_team",
      "fair_home_spread", "total", "away_score", "home_score"] as const;
    if (!native || native.modelVersion !== base.modelVersion || identity.some(k => native[k] !== base[k])
      || capPolicy !== "uncapped-v1" || inputs.source !== "ScoresAndOdds" || !inputs.prices?.Spread || !inputs.prices?.Total)
      throw new Error("The standalone NCAAF inputs and saved quote could not be verified.");
  }
  if (base.sport === "NCAAF" && inputs.finalPregame && (base.sourceDataset === "game_previews" || base.original["Build Phase"] === "preview"))
    throw new Error("A morning preview cannot create a final pregame lock.");
  if (activation.sport !== base.sport || activation.policy !== MARKET_PROJECTION_POLICY || activation.modelVersion !== trackingModelVersion(base.sport)
    || projectionTime(activation.activatedAt) > now || !/^[a-f0-9]{64}$/.test(digest) || !(captured <= calculationClock && calculationClock < tip)
    || tip <= projectionTime(activation.activatedAt) || calculationClock - captured > 30 * 3600000 || observed > calculationClock || observed >= tip
    || calculationClock - observed > P.maximum_market_age_minutes * 60000 || (inputs.finalPregame && captured > observed)) throw new Error("A current captured baseline and pregame market are required.");
  for (const market of ["Spread", "Total"] as const) {
    if (!inputs.histories[market]?.length || inputs.histories[market].at(-1)!.snapshotTime !== inputs.observedAt
      || inputs.histories[market].some(p => projectionTime(p.snapshotTime) > observed)) throw new Error("Market histories must end at the saved quote.");
  }
  if (inputs.finalPregame && !recovered && !finalCaptureInWindow(tip, observed)) throw new Error("Invalid final pregame capture.");
  const at = new Date(now).toISOString(), asOf = new Date(calculationClock).toISOString(), spreadFlow = ncaamFlowFeatures(inputs.histories.Spread, asOf, base.tipoff, "Spread", P), totalFlow = ncaamFlowFeatures(inputs.histories.Total, asOf, base.tipoff, "Total", P);
  const originalSpread = ncaamMarketAdjustment(-base.fair_home_spread, spreadFlow, P, capPolicy), originalTotal = ncaamMarketAdjustment(base.total, totalFlow, P, capPolicy);
  const reverseMarket = reversed && !standalone;
  if (reverseMarket && (observed < Date.parse(REVERSED_MARKET_FROM) || inputs.source !== "ScoresAndOdds")) throw new Error("Ineligible reversed projection observation.");
  const reverse = (model: typeof originalSpread) => {
    const adjustment = -2*model.adjustment || 0;
    return { ...model, adjustment, projection: model.baseline+adjustment };
  };
  if (progressive && (!standalone || !eligibleDay(base.date) || base.sourceDataset !== "daily_slate"
    || base.original["Build Phase"] === "preview" || base.original["Game ID"] !== base.gameId
    || projectionTime(base.original["Game Time"]) !== tip || captured > observed
    || inputs.histories.Total.length < 2 || inputs.histories.Total.at(-1)!.line <= 0))
    throw new ProjectionDataPending("Waiting for an authoritative NCAAF line-model baseline and paired history.");
  const evidence = progressive ? spreadEvidence(inputs.histories.Spread, originalSpread.adjustment) : undefined;
  const lineModel = evidence && progressiveSpread(-base.fair_home_spread, evidence, inputs.prices!.Spread);
  if (combined && (!lineModel || !evidence || calculationClock < Date.parse(NCAAF_COMBINED_CUTOVER))) throw Error("NCAAF confirmation policy is not applicable.");
  const confirmation = combined && lineModel && evidence
    ? confirmationReceipt(spreadConfirmationFeatures(base.original, -base.fair_home_spread, inputs.histories.Total.at(-1)!.line, evidence), combined.spread) : undefined;
  const pairedGrade = lineModel?.qualifies && (!confirmation ||
    (confirmation.homeCover !== null && qualifiesSpread(lineModel.side === "home" ? confirmation.homeCover : 1-confirmation.homeCover,lineModel.odds)));
  const spread = lineModel ? { baseline: -base.fair_home_spread, projection: lineModel.margin,
    adjustment: lineModel.margin + base.fair_home_spread } : reverseMarket ? reverse(originalSpread) : originalSpread;
  const totalEvidence = combined ? spreadEvidence(inputs.histories.Total, 0) : undefined;
  const totalFeatures = evidence && totalEvidence ? spreadConfirmationFeatures(base.original,-base.fair_home_spread,
    totalEvidence.last.line,evidence,{native:base.total,evidence:totalEvidence}) : null;
  const lineTotal = combined && totalEvidence ? totalProjectionReceipt(totalFeatures,totalEvidence.last.line,combined.total) : undefined;
  const totalGrade = combined?.totalMatchup && calculationClock >= Date.parse(NCAAF_DUAL_TOTAL_CUTOVER)
    ? lineTotal && totalFeatures ? dualTotalReceipt(lineTotal,
      combinedSpreadHomeCover(totalFeatures,combined.totalMatchup,TOTAL_MATCHUP_FEATURES),inputs.prices!.Total,
      inputs.finalPregame,tip,observed,calculationClock,recovered) : null
    : undefined;
  const totalProjection = lineTotal?.projection ?? base.total;
  const total = standalone ? { ...originalTotal, adjustment: totalProjection-base.total, projection: totalProjection }
    : reverseMarket ? reverse(originalTotal) : originalTotal;
  const version = progressive ? NCAAF_PROGRESSIVE : standalone ? NCAAF_STANDALONE_TRACKING_MODEL : trackingModelVersion(base.sport,reverseMarket);
  const sizing = capPolicy ? { adjustment_cap_policy: capPolicy, ...(capPolicy === "uncapped-v1" && !standalone ?
    { capped_comparator: sameInputCappedComparator(ncaamMarketAdjustment(-base.fair_home_spread, spreadFlow, P), ncaamMarketAdjustment(base.total, totalFlow, P)) } : {}) } : {};
  const home = (total.projection + spread.projection) / 2, away = (total.projection - spread.projection) / 2;
  if (!(home > 0 && away > 0)) throw new Error("Adjusted team scores must remain positive.");
  const homeLine = inputs.histories.Spread.at(-1)!.line, totalLine = inputs.histories.Total.at(-1)!.line;
  const spreadEdge = spread.projection + homeLine, totalEdge = total.projection - totalLine, homePick = spreadEdge >= 0, line = homePick ? homeLine : -homeLine;
  const side = (edge: number) => Math.abs(edge)<1e-9 ? 0 : Math.sign(edge);
  const prices = standalone ? inputs.prices : undefined;
  const shadow = (model: typeof originalSpread, edge: number, appliedEdge: number) => ({ ...model, edge,
    original_side: side(edge), applied_side: side(appliedEdge), discordant: side(edge)!==side(appliedEdge) });
  const info = { policy: MARKET_PROJECTION_POLICY, sport: base.sport, profile: "balanced", status: spreadFlow.observations > 1 || totalFlow.observations > 1 ? "applied" : "waiting_for_history",
    grade_status: "ungraded", baseline_forecast_record_id: base.recordId, baseline_model_version: base.modelVersion, baseline_captured_at: base.lockedAt,
    baseline_margin: -base.fair_home_spread, baseline_total: base.total, baseline_home: base.home_score, baseline_away: base.away_score,
    decision_as_of: inputs.observedAt, published_at: at, ...(recovered ? {pregame_recovery:inputs.recovery} : {}), spread_adjustment: spread.adjustment, total_adjustment: total.adjustment,
    final_pregame: inputs.finalPregame, input_digest: digest, parameters: P, histories: inputs.histories, baseline: base, source: inputs.source,
    ...(reverseMarket ? { adjustment_policy: REVERSED_MARKET_POLICY, adjustment_policy_effective_at: REVERSED_MARKET_FROM,
      original_spread_shadow: { ...shadow(originalSpread,originalSpread.projection+homeLine,spreadEdge), home_line: homeLine },
      original_total_shadow: { ...shadow(originalTotal,originalTotal.projection-totalLine,totalEdge), line: totalLine } } : {}),
    ...(prices ? { adjustment_policy: progressive ? NCAAF_PROGRESSIVE : NCAAF_STANDALONE_MARKET_POLICY, adjustment_policy_effective_at: NCAAF_STANDALONE_EFFECTIVE_AT,
      paper_prices: prices, ...(lineModel ? {
        progressive: { policy: NCAAF_PROGRESSIVE, hash: NCAAF_PROGRESSIVE_HASH, gameId: base.gameId,
          evidence, ...lineModel, ...(confirmation ? { confirmation, lineTotal, ...(totalGrade !== undefined ? {totalGrade} : {}) } : {}), status: progressiveStatus(inputs.finalPregame, tip, observed, calculationClock, !!pairedGrade,recovered) },
        paper_grades: { Spread: null, Total: combined ? null : ncaafPaperGrades(spread.projection, base.total, homeLine, totalLine, prices, inputs.finalPregame).Total }
      } : { paper_grades: ncaafPaperGrades(spread.projection, total.projection, homeLine, totalLine, prices, inputs.finalPregame) }) } : {}),
    market_models: { spread, total }, ...sizing };
  return { ...base.original, sport: base.sport, gameId: base.gameId, recordId: `${base.gameId}|${version}|${digest}`,
    modelVersion: version, tipoff: base.tipoff, lockedAt: at, phase: inputs.finalPregame || tip - now <= 90 * 60000 ? "pregame" : "early",
    away_team: base.away_team, home_team: base.home_team, home_score: home, away_score: away, home_margin: spread.projection,
    fair_home_spread: -spread.projection, total: total.projection, home_spread_edge: spreadEdge, total_edge: totalEdge,
    spread_pick: (reverseMarket || standalone) && !side(spreadEdge) ? "No spread edge" : `${homePick ? base.home_team : base.away_team} ${line > 0 ? "+" : ""}${line}`,
    total_pick: (reverseMarket || standalone) && !side(totalEdge) ? "No total edge" : `${totalEdge >= 0 ? "Over" : "Under"} ${totalLine}`,
    market: { home_spread: homeLine, total: totalLine, as_of: inputs.observedAt, source: inputs.source,
      ...(prices ? { spread_odds: side(spreadEdge) ? prices.Spread[homePick ? "high" : "low"] : null,
        total_odds: side(totalEdge) ? prices.Total[totalEdge > 0 ? "high" : "low"] : null } : { odds: -110 }) },
    spread_grade: "Ungraded", total_grade: "Ungraded", grading_status: "awaiting_market_tracking_grades", legacy_grade_eligible: false,
    grade_policy: MARKET_PROJECTION_POLICY, official_pick_eligible: false, eligible_for_posting: false,
    spread_probability_estimate: lineModel?.probability ?? null, total_probability_estimate: null, market_tracking: info,
    market_tracking_effective_at: activation.activatedAt, spreadResult: "PENDING", totalResult: "PENDING" };
}
export function validMarketTrackedProjection(value: Row, activation: MarketProjectionActivation, now: number, combined?: CombinedModels) {
  try {
    const info = value.market_tracking, base = info.baseline as ProjectionBaseline;
    const reversed = value.modelVersion === trackingModelVersion(activation.sport,true);
    const standalone = isStandaloneNcaafBaseline(base);
    const progressive = value.modelVersion === NCAAF_PROGRESSIVE;
    const confirmation = info.progressive?.confirmation;
    if (confirmation !== undefined && (!progressive || !combined || !validConfirmationReceipt(confirmation))) return false;
    if (progressive !== !!info.progressive || (progressive && (!standalone || value.spread_probability_estimate !== info.progressive.probability
      || value.total_probability_estimate !== null || value.grade_policy !== MARKET_PROJECTION_POLICY))) return false;
    if (value.sport !== activation.sport || (standalone ? !progressive && value.modelVersion !== NCAAF_STANDALONE_TRACKING_MODEL
      : !reversed && value.modelVersion !== activation.modelVersion) || projectionTime(value.lockedAt) > now
      || value.spread_grade !== "Ungraded" || value.total_grade !== "Ungraded" || value.official_pick_eligible !== false
      || base.sport !== activation.sport || value.tipoff !== base.tipoff || value.gameId !== base.gameId
      || value.home_team !== base.home_team || value.away_team !== base.away_team) return false;
    const rebuilt = buildMarketTrackedProjection(base, { histories: info.histories, observedAt: info.decision_as_of,
      finalPregame: info.final_pregame, source: info.source, ...(standalone ? { prices: info.paper_prices } : {}), ...(info.pregame_recovery ? {recovery:info.pregame_recovery} : {}) },
      activation, projectionTime(value.lockedAt), info.input_digest, info.adjustment_cap_policy,reversed,progressive,confirmation && combined ? {...combined, totalMatchup:info.progressive.totalGrade!==undefined ? combined.totalMatchup : undefined} : undefined);
    if ((reversed || standalone) && ["spread_pick","total_pick","home_margin","legacy_grade_eligible","eligible_for_posting"].some(k=>value[k]!==rebuilt[k])) return false;
    return ["total", "fair_home_spread", "home_score", "away_score", "home_spread_edge", "total_edge", "recordId", "market", "market_tracking"].every(k => JSON.stringify(value[k]) === JSON.stringify(rebuilt[k]));
  } catch { return false; }
}
export const publicTrackedProjection = (f: Row) => ({ ...f, market_tracking: Object.fromEntries(Object.entries(f.market_tracking || {}).filter(([k]) => !["baseline", "parameters", "histories"].includes(k))) });
export function trackedFootballRow(row: Row, f: Row | undefined, activation: MarketProjectionActivation): Row {
  const hold = { ...row, "Market Tracking Grade Status": "ungraded", "Market Tracking Effective At": activation.activatedAt,
    "Spread Grade": "Ungraded", "Total Grade": "Ungraded", "Spread Probability": "", "Total Probability": "" };
  if (!f) return hold;
  const info = publicTrackedProjection(f).market_tracking;
  const priceText = (n: number | null) => n == null ? "" : n > 0 ? `+${n}` : String(n);
  return { ...hold, "Projected Home": String(f.home_score), "Projected Away": String(f.away_score), "Projected Margin": String(-f.fair_home_spread), "Projected Total": String(f.total),
    "Spread Pick": f.spread_pick, "Total Pick": f.total_pick, "Spread Edge": String(Math.abs(f.home_spread_edge)), "Total Edge": String(Math.abs(f.total_edge)),
    "Market Home Spread": String(f.market.home_spread), "Market Total": String(f.market.total), "Market Tracking JSON": JSON.stringify(info),
    ...(f.modelVersion === NCAAF_PROGRESSIVE ? { "Spread Probability": String(f.spread_probability_estimate) } : {}),
    ...(f.modelVersion === NCAAF_STANDALONE_TRACKING_MODEL || f.modelVersion === NCAAF_PROGRESSIVE ?
      { "Spread Odds": priceText(f.market.spread_odds), "Total Odds": priceText(f.market.total_odds) } : {}),
    "Market Tracking Updated At": f.lockedAt, "Baseline Model Version": row["Model Version"], "Model Version": f.modelVersion };
}
