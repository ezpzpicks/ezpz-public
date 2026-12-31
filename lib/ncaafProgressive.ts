import { NCAAF_RECOVERY_APPROVED_AT } from "./ncaafPregameRecovery";
import { finalCaptureInWindow } from "./pregameFinalWindow";
const policy: typeof import("./config/ncaaf-progressive-v1.json") = require("./config/ncaaf-progressive-v1.json");
import type { MarketPoint } from "./ncaamMarketFlow";
import type { NcaafPaperPrices } from "./ncaafStandalone";

export const NCAAF_PROGRESSIVE = policy.version;
export const NCAAF_PROGRESSIVE_HASH = "df228bd33125f63ba4b1d6e4660f40e9f1934936771c9bc499ec2c9ca91a5dae";
export const eligibleDay = (date: string) => date >= "2026-12-16";
type PricePair = NcaafPaperPrices["Spread"];
type Endpoint = Pick<MarketPoint,"line"|"betsPct"|"moneyPct">;
export type SpreadEvidence = {
  first: Endpoint; last: Endpoint; count: number; originalAdjustment: number;
};
const clip = (n: number, max: number) => Math.max(-max, Math.min(max, n));

// Invert the standard normal CDF only to illustrate the margin. A push is
// separate from the two outcomes used by the conditional logistic model.
function quantile(p: number) {
  let z = 0;
  for (let i = 0; i < 14; i++) {
    let term = z, sum = z;
    for (let j = 3; j < 121; j += 2) { term *= z*z/j; sum += term; }
    const step = (p-.5) * Math.sqrt(2*Math.PI) * Math.exp(z*z/2) - sum;
    z += step;
    if (Math.abs(step) < 1e-15) return z;
  }
  throw Error("NCAAF point conversion failed");
}

export const probabilityPointEdge = (p: number, sigma: number) => quantile(p)*sigma;

export function qualifiesSpread(p: number, odds: number | null) {
  const price = odds ?? -110;
  return Number.isSafeInteger(price) && Math.abs(price) >= 100 && p >= policy.minimum && p < 1
    && p > (price > 0 ? 100 : -price) / (100 + Math.abs(price));
}

export function progressiveSpread(margin: number, proof: SpreadEvidence, prices: PricePair) {
  const {first, last, count, originalAdjustment: adjustment} = proof;
  if (!Number.isFinite(margin) || !Number.isFinite(adjustment) || !Number.isSafeInteger(count) || count < 2
    || ![first,last].every(p => p && Number.isInteger(p.line*2) && Number.isFinite(p.line)
      && [p.moneyPct,p.betsPct].every(n => n != null && Number.isFinite(n) && n >= 0 && n <= 100)
      && !(p.moneyPct === p.betsPct && (p.moneyPct === 0 || p.moneyPct === 100)))
    || ![prices.high,prices.low].every(v => v === null || (Number.isSafeInteger(v) && Math.abs(v) >= 100)))
    throw Error("Missing or invalid NCAAF spread evidence");
  const gap = margin + last.line, side = Math.sign(gap), curved = clip(gap, 6);
  const move = first.line - last.line;
  const disparity = last.moneyPct! - last.betsPct!;
  const features: Record<keyof typeof policy.S.terms, number> = {
    gap, side, curved, tail: gap - curved, move, disparity,
    shift: disparity - (first.moneyPct! - first.betsPct!),
    stable: Math.abs(adjustment) < .5 ? side : 0,
    reinforced: side * adjustment > 0 ? side : 0,
    crossed: side * (gap + adjustment) < 0 && Math.abs(gap) >= 1 ? -side : 0,
    counter: side * move <= -3 && Math.abs(gap) >= 1 ? side : 0,
    supported: side * move > 0 ? side : 0,
    late: side * move < 0 ? side : 0,
  };
  let logit = policy.S.intercept;
  for (const name of Object.keys(features) as (keyof typeof features)[]) {
    const [mean, sd, weight] = policy.S.terms[name];
    logit += clip((features[name] - mean) / sd, 3) * weight;
  }
  const probabilityHome = 1 / (1 + Math.exp(-logit));
  const probability = Math.max(probabilityHome, 1 - probabilityHome);
  const edge = quantile(probabilityHome) * policy.S.sigma;
  const home = edge > 0, target = Math.abs(last.line);
  const push = Number.isInteger(target) ? (policy.S.keys as Record<string, number>)[target] ?? policy.S.push : 0;
  const odds = home ? prices.high : prices.low;
  return {side: home ? "home" : "away", line: home ? last.line : -last.line, probability, push,
    edge, margin: edge - last.line, odds, qualifies: qualifiesSpread(probability, odds)};
}

export function spreadEvidence(history: MarketPoint[], originalAdjustment: number): SpreadEvidence {
  const pick = ({line,betsPct,moneyPct}: MarketPoint) => ({line,betsPct,moneyPct});
  return {first:pick(history[0]), last:pick(history.at(-1)!), count:history.length, originalAdjustment};
}

export function progressiveStatus(final: boolean, tip: number, observed: number, locked: number, qualifies: boolean, recovered = false) {
  if (!qualifies || !(observed <= locked && locked < tip)) return "ungraded";
  if (!final) return tip - locked > 900000 ? "pending" : "ungraded";
  return recovered || finalCaptureInWindow(tip, observed, observed>=NCAAF_RECOVERY_APPROVED_AT?600000:900000) ? "locked" : "ungraded";
}

export function spreadOutcome(side: string, line: number, away: unknown, home: unknown) {
  if (!["away","home"].includes(side) || !Number.isFinite(line)
    || ![away,home].every(n => (typeof n === "number" || typeof n === "string") && String(n).trim()
      && Number.isSafeInteger(Number(n)) && Number(n) >= 0)) return undefined;
  const value = (Number(home)-Number(away)) * (side === "home" ? 1 : -1) + line;
  return value > 0 ? "Win" : value < 0 ? "Loss" : "Push";
}
