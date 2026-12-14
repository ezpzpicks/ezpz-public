import type { PaperQuote, RollingForecast } from "./nbaPaperGrades";
import type { TursoRow } from "./tursoStore";

export const NBA_LINE_POLICY = "nba-progressive-lines-v1";
export const NBA_LINE_MIN = 0.55;

type Movement = { openingTotal: number; openingOverBets: number; overBets: number };

// nbaPaperQuote already binds the four sides, event, source and quote clock.
// Require the same first observation for all four sides, including both ticket shares.
export function nbaLineMovement(rows: TursoRow[], q: PaperQuote): Movement | null {
  const first = rows[0]?.["First Tracked At"];
  if (rows.length !== 4 || !(Date.parse(first) < Date.parse(q.at))
    || rows.some(r => r["First Tracked At"] !== first || r["Updated At"] !== q.at)) return null;
  const over = rows.find(r => r.Market === "Total" && r.Selection === "Over");
  const under = rows.find(r => r.Market === "Total" && r.Selection === "Under");
  if (!over || !under) return null;
  const openingTotal = Number(over["Opening Line"]);
  if (!(openingTotal >= 145 && openingTotal <= 320) || openingTotal !== Number(under["Opening Line"])) return null;
  for (const field of ["Opening Bets %", "Current Bets %"]) {
    const a = Number(over[field]), b = Number(under[field]);
    if (!over[field]?.trim() || !under[field]?.trim() || !(a >= 0 && b >= 0 && Math.abs(a + b - 100) < 1e-8)) return null;
  }
  return { openingTotal, openingOverBets: Number(over["Opening Bets %"]), overBets: Number(over["Current Bets %"]) };
}

const clip = (n: number) => Math.max(-2, Math.min(2, n));
const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));
function estimate(logOdds: number, scale: number) {
  // A logistic residual has SD = scale * pi / sqrt(3). These point edges
  // express the same ranking as the probabilities, even on a reversal.
  return { edge: scale * logOdds, probability: sigmoid(Math.abs(logOdds)) };
}

export function scoreNbaLines(b: RollingForecast["baseline"], q: PaperQuote, movement: Movement, reversal: number) {
  const spreadGap = b.margin + q.homeSpread;
  const side = Math.sign(spreadGap);
  const fade = Math.abs(spreadGap) >= 1 && (q.openingHomeSpread - q.homeSpread) * side <= -3 ? side : 0;
  const spreadLogOdds = -0.01046250843355595 * side
    + 0.13588014161092773 * clip(q.homeSpread / 7)
    + 0.28235691763875587 * fade;
  const totalLogOdds = 0.06341851495442216 * clip((q.total - movement.openingTotal) / 2)
    + 0.11777374803844214 * Math.max(-15, Math.min(15, movement.openingOverBets - movement.overBets)) / 8
    - 0.019031638038940674 * Math.sign(b.total - q.total)
    + 0.23262602358938053 * reversal;
  return {
    spread: estimate(spreadLogOdds, 7.5784996747156566),
    total: estimate(totalLogOdds, 9.904209005469403),
    fade, reversal, ...movement,
  };
}
export type NbaLineScore = ReturnType<typeof scoreNbaLines>;
