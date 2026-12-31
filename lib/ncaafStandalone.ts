import { validNcaafRecovery } from "./ncaafPregameRecovery";
import { finalCaptureInWindow } from "./pregameFinalWindow";
const config: typeof import("./config/ncaaf_standalone_2026-12-07.json") = require("./config/ncaaf_standalone_2026-12-07.json");

import { NCAAF_PROGRESSIVE, NCAAF_PROGRESSIVE_HASH, eligibleDay, progressiveSpread, progressiveStatus, qualifiesSpread } from "./ncaafProgressive";

import { NCAAF_COMBINED_CUTOVER, validConfirmationReceipt, validDualTotalReceipt, validTotalProjection } from "./ncaafCombined";

export const NCAAF_STANDALONE_MODEL = config.model_version;
export const NCAAF_STANDALONE_TRACKING_MODEL = "ncaaf-market-tracking-2026-12-07-v3";
export const NCAAF_STANDALONE_MARKET_POLICY = "ncaaf-standalone-spread-original-total-zero-2026-12-07-v1";
export const NCAAF_STANDALONE_EFFECTIVE_AT = new Date(`${config.effective_et}T00:00:00-05:00`).toISOString();

type Row = Record<string, any>;
type PaperMarket = "Spread" | "Total";
export type NcaafPaperPrices = Record<PaperMarket, { high: number | null; low: number | null }>;
type PaperGrade = { tier: "B"; status: "pending" | "locked"; side: "home" | "away" | "over" | "under";
  line: number; odds: number; edge: number };
const etDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const close = (a: number, b: number, epsilon = 1e-7) =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= epsilon;
const numeric = (value: unknown) => value != null && typeof value !== "boolean" && String(value).trim()
  ? Number(value) : NaN;
export function ncaafAmericanPrice(value: unknown) {
  const n = numeric(value);
  return Number.isSafeInteger(n) && Math.abs(n) >= 100 ? n : null;
}

export function standaloneProjectionPoints(row: Row, date: string, tip: number, captured: number) {
  try {
    const proof = JSON.parse(row["Matchup Projection JSON"]);
    const asOf = Date.parse(proof.data_as_of), cutoff = Date.parse(proof.feature_cutoff);
    const latest = Date.parse(proof.latest_history_tip);
    if (proof.model_version !== NCAAF_STANDALONE_MODEL || proof.status !== "provisional"
      || row["Projection Engine"] !== NCAAF_STANDALONE_MODEL || date < config.effective_et || date !== etDate.format(tip)
      || !row["Game ID"] || proof.game_id !== String(row["Game ID"])
      || ![proof.away_id, proof.home_id].every(id => typeof id === "string" && /^\d+$/.test(id))
      || proof.away_id === proof.home_id || proof.away_team !== row["Away Team"] || proof.home_team !== row["Home Team"]
      || Date.parse(proof.kickoff) !== tip || !(latest < cutoff && cutoff <= asOf && asOf <= captured && captured < tip)
      || !/^[a-f0-9]{64}$/.test(proof.sha256)) return null;
    const modelValue = (kind: keyof typeof config.models) => {
      const model = config.models[kind], inputs = proof.inputs[kind];
      const weights = Object.entries(model.weights);
      if (Object.keys(inputs).length !== weights.length || weights.some(([name]) => !Number.isFinite(inputs[name]))) return NaN;
      return weights.reduce((sum, [name, coefficient]) => sum + inputs[name] * coefficient, model.intercept);
    };
    const pace = Math.min(16, Math.max(7.5, modelValue("pace")));
    const margin = modelValue("margin"), total = modelValue("total");
    const home = (total + margin) / 2, away = (total - margin) / 2;
    if (!(total > Math.abs(margin) && total < 160) || !close(pace, proof.inputs.total.pace)
      || !close(pace, proof.expected_tempo) || !close(margin, proof.margin) || !close(total, proof.total)
      || !close(home, proof.home_points) || !close(away, proof.away_points)
      || ![["Projected Margin", proof.margin], ["Projected Total", proof.total],
        ["Projected Home", proof.home_points], ["Projected Away", proof.away_points]]
        .every(([key, value]) => close(numeric(row[key]), value, .000051))) return null;
    return { margin: Number(proof.margin), total: Number(proof.total) };
  } catch { return null; }
}

export function ncaafPaperGrades(margin: number, total: number, homeLine: number, totalLine: number,
  prices: NcaafPaperPrices, finalPregame: boolean) {
  const spreadEdge = margin + homeLine, totalEdge = total - totalLine;
  const status = finalPregame ? "locked" : "pending";
  const spreadOdds = ncaafAmericanPrice(spreadEdge > 0 ? prices.Spread.high : prices.Spread.low);
  const totalOdds = ncaafAmericanPrice(totalEdge > 0 ? prices.Total.high : prices.Total.low);
  const spread: PaperGrade | null = spreadOdds != null && Math.abs(homeLine) < 20 && Math.abs(spreadEdge) >= 3
    ? { tier: "B", status, side: spreadEdge > 0 ? "home" : "away", line: spreadEdge > 0 ? homeLine : -homeLine,
      odds: spreadOdds, edge: Math.abs(spreadEdge) } : null;
  const points: PaperGrade | null = totalOdds != null && Math.abs(totalEdge) >= 3 && Math.abs(totalEdge) < 6
    ? { tier: "B", status, side: totalEdge > 0 ? "over" : "under", line: totalLine,
      odds: totalOdds, edge: Math.abs(totalEdge) } : null;
  return { Spread: spread, Total: points };
}

export function standaloneMarketDisplay(row: Row, t: Row, tip: number, teamKey: (name: string) => string) {
  const locked = Date.parse(row["Market Tracking Updated At"]), observed = Date.parse(t.decision_as_of);
  const captured = Date.parse(t.baseline_captured_at);
  const recovery = !!t.pregame_recovery && validNcaafRecovery(t.pregame_recovery,row["Game ID"],etDate.format(tip),tip,observed,locked);
  const calculationClock = recovery ? observed : locked;
  if (t.pregame_recovery && !recovery) return null;
  const homeLine = numeric(row["Market Home Spread"]), totalLine = numeric(row["Market Total"]);
  const spread = t.market_models?.spread, points = t.market_models?.total, prices = t.paper_prices;
  if (t.sport !== "NCAAF" || t.baseline_model_version !== NCAAF_STANDALONE_MODEL
    || t.adjustment_policy !== (t.progressive ? NCAAF_PROGRESSIVE : NCAAF_STANDALONE_MARKET_POLICY) || t.adjustment_policy_effective_at !== NCAAF_STANDALONE_EFFECTIVE_AT
    || t.source !== "ScoresAndOdds" || etDate.format(tip) < config.effective_et
    || !["applied", "waiting_for_history"].includes(t.status) || typeof t.final_pregame !== "boolean"
    || !(captured <= calculationClock && observed <= calculationClock && calculationClock < tip && locked === Date.parse(t.published_at))
    || (t.final_pregame && !(captured <= observed && (recovery || finalCaptureInWindow(tip, observed))))
    || !spread || !points || !prices?.Spread || !prices?.Total) return null;
  const margin = numeric(row["Projected Margin"]), total = numeric(row["Projected Total"]);
  const lineTotal = t.progressive?.lineTotal;
  if (lineTotal != null && (!t.progressive?.confirmation || !validTotalProjection(lineTotal)
    || !close(lineTotal.line,totalLine) || !close(lineTotal.projection,total))) return null;
  if (t.progressive?.confirmation && lineTotal===undefined) return null;
  const totalGradeReceipt = t.progressive?.totalGrade;
  if (totalGradeReceipt !== undefined && (totalGradeReceipt === null ? lineTotal !== null
    : !lineTotal || !validDualTotalReceipt(totalGradeReceipt,lineTotal,prices.Total,t.final_pregame,tip,observed,calculationClock,recovery)
      || ncaafAmericanPrice(row["Total Odds"]) !== (Math.abs(total-totalLine)<1e-9 ? null : totalGradeReceipt.odds))) return null;
  const nativeTotal = t.baseline_total, totalAdjustment = (lineTotal?.projection ?? nativeTotal)-nativeTotal;
  if (!Number.isFinite(homeLine) || !(totalLine > 0) || !(total > Math.abs(margin))
    || !close(spread.baseline, t.baseline_margin) || !close(spread.adjustment, t.spread_adjustment)
    || !close(spread.projection, margin) || !close(margin, t.baseline_margin + t.spread_adjustment)
    || !close(t.total_adjustment,totalAdjustment) || !close(points.adjustment,totalAdjustment) || !close(points.baseline,nativeTotal)
    || !close(points.projection,total) || !close(total,nativeTotal+totalAdjustment)
    || !close(numeric(row["Projected Home"]), (total + margin) / 2)
    || !close(numeric(row["Projected Away"]), (total - margin) / 2)) return null;
  const expected = ncaafPaperGrades(margin, t.progressive ? nativeTotal : total, homeLine, totalLine, prices, t.final_pregame);
  if (row["Model Version"] === NCAAF_PROGRESSIVE) {
    try {
      const p = t.progressive;
      if (!eligibleDay(etDate.format(tip)) || p?.policy !== NCAAF_PROGRESSIVE || p.hash !== NCAAF_PROGRESSIVE_HASH
        || !row["Game ID"] || p.gameId !== row["Game ID"] || captured > observed
        || !/^[a-f0-9]{64}$/.test(t.input_digest) || p.evidence.last.line !== homeLine) return null;
      const c = progressiveSpread(t.baseline_margin, p.evidence, prices.Spread);
      const name = row[c.side === "home" ? "Home Team" : "Away Team"];
      // The schedule and the saved spread can use different display names for
      // the same school. Verify canonical identity and the exact signed line.
      const suffix = ` ${c.line > 0 ? "+" : ""}${c.line}`;
      const pick = row["Spread Pick"] || "";
      const selectedTeam = name ? teamKey(name) : "";
      const matchesPick = selectedTeam !== "" && pick.endsWith(suffix)
        && teamKey(pick.slice(0, -suffix.length)) === selectedTeam;
      const confirmation = p.confirmation;
      if (confirmation !== undefined && (!validConfirmationReceipt(confirmation) || calculationClock < Date.parse(NCAAF_COMBINED_CUTOVER))) return null;
      const pairedGrade = c.qualifies && (!confirmation || (confirmation.homeCover !== null &&
        qualifiesSpread(c.side === "home" ? confirmation.homeCover : 1-confirmation.homeCover,c.odds)));
      const tipStatus = progressiveStatus(t.final_pregame, tip, observed, calculationClock, pairedGrade,recovery);
      if (p.status !== tipStatus || p.qualifies !== c.qualifies || p.odds !== c.odds
        || !close(p.margin, margin) || !close(c.margin, margin) || !close(c.edge, p.edge)
        || !close(c.probability, p.probability) || !close(c.push, p.push) || !close(c.probability, numeric(row["Spread Probability"]))
        || c.side !== p.side || c.line !== p.line || !matchesPick
        || ncaafAmericanPrice(row["Spread Odds"]) !== c.odds || !close(numeric(row["Spread Edge"]),Math.abs(c.edge))
        || !close(numeric(row["Total Edge"]),Math.abs(total-totalLine))
        || row["Total Pick"] !== (Math.abs(total-totalLine)<1e-9 ? "No total edge" : `${total>totalLine?"Over":"Under"} ${totalLine}`)) return null;
      expected.Spread = null;
      if (confirmation) expected.Total = null;
    } catch { return null; }
  } else if (t.progressive) return null;
  if (JSON.stringify(t.paper_grades) !== JSON.stringify(expected)) return null;
  const { Spread: spreadGrade, Total: totalGrade } = t.paper_grades;
  if (spreadGrade) {
    const selected = row[spreadGrade.side === "home" ? "Home Team" : "Away Team"];
    const line = spreadGrade.line;
    if (row["Spread Pick"] !== `${selected} ${line > 0 ? "+" : ""}${line}`
      || ncaafAmericanPrice(row["Spread Odds"]) !== spreadGrade.odds) return null;
  }
  if (totalGrade && (row["Total Pick"] !== `${totalGrade.side === "over" ? "Over" : "Under"} ${totalGrade.line}`
    || ncaafAmericanPrice(row["Total Odds"]) !== totalGrade.odds)) return null;
  return t;
}

export function ncaafPaperOutcome(market: PaperMarket, grade: PaperGrade, away: unknown, home: unknown) {
  const visitor = numeric(away), host = numeric(home);
  if (grade.status !== "locked" || ![visitor, host].every(n => Number.isSafeInteger(n) && n >= 0)) return undefined;
  const diff = market === "Total" ? visitor + host - grade.line
    : (grade.side === "home" ? host - visitor : visitor - host) + grade.line;
  const result = diff * (grade.side === "under" ? -1 : 1);
  return result > 0 ? "Win" : result < 0 ? "Loss" : "Push";
}
