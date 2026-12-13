/** EZPZ_Projections.py, frozen spread models. Never fit or round at decision time. */
import coefficients from "./config/ncaam-primary-spread-v1.json";
import { ncaamFlowFeatures, marketTime, type MarketPoint } from "./ncaamMarketFlow";

export const PRIMARY_POLICY = "ncaam-primary-spread-v1";
export type Context = { awayConference: string; homeConference: string; neutral: boolean; conferenceGame: boolean };
export type Rating = { offense: number; defense: number; tempo: number; games_played: number };
export type TeamInputs = {
  baseMargin: number;
  home: Rating;
  away: Rating;
  court: number;
  player: number;
};
export type SpreadInputs = Context & {
  tipoff: string;
  quoteAt: string;
  history: MarketPoint[];
  total: number;
  awayMoney: number;
};
export type SpreadScore = ReturnType<typeof scoreSpread>;

function number(x: unknown): number {
  if (typeof x !== "number" || !Number.isFinite(x)) throw Error("Missing numeric spread input");
  return x;
}
function logistic(weights: Record<string, number>, features: Record<string, number>) {
  let signal = 0;
  for (const [key, weight] of Object.entries(weights))
    signal += weight * Math.max(-3, Math.min(3, number(features[key])));
  return 1 / (1 + Math.exp(-signal));
}

// Invert the standard normal CDF on the bounded output of the clipped logits.
// Integrate the Gaussian power series at each Newton step. No display rounding.
export function quantile(p: number) {
  if (!(p > 0 && p < 1)) throw Error("Invalid cover probability");
  let x = 0;
  for (let i = 0; i < 14; ++i) {
    let term = x,
      sum = x;
    for (let k = 1; k <= 60; ++k) {
      term *= (-x * x) / (2 * k);
      sum += term / (2 * k + 1);
      if (Math.abs(term) < 1e-17) break;
    }
    const delta = ((p - 0.5) * Math.sqrt(2 * Math.PI) - sum) * Math.exp((x * x) / 2);
    x += delta;
    if (Math.abs(delta) < 1e-14) return x;
  }
  throw Error("Cover probability outside supported range");
}

export function classification(
  marketHome: number,
  combinedHome: number | null,
  homeMoney: number,
  awayMoney: number,
) {
  if (
    ![homeMoney, awayMoney].every((v) => Number.isFinite(v) && v >= 0 && v <= 100) ||
    Math.abs(homeMoney + awayMoney - 100) > 1
  )
    throw Error("Unpaired spread dollars");
  if (combinedHome === null) return "Market only";
  if ((marketHome - 0.5) * (combinedHome - 0.5) <= 0) return "Different sides";
  const home = marketHome > 0.5;
  const minimum = home ? Math.min(marketHome, combinedHome) : Math.min(1 - marketHome, 1 - combinedHome);
  if (minimum < 0.545) return "Below threshold";
  if ((home ? homeMoney : awayMoney) >= 50) return "Handle at least 50%";
  return minimum >= 0.55 ? "Primary" : "Watch";
}

export function scoreSpread(x: SpreadInputs, team?: TeamInputs) {
  const h = x.history,
    first = h[0],
    last = h.at(-1)!;
  const line = number(last.line),
    total = number(x.total);
  if (
    !line ||
    total <= 0 ||
    typeof x.neutral !== "boolean" ||
    typeof x.conferenceGame !== "boolean" ||
    ![x.homeConference, x.awayConference].every((id) => /^[1-9]\d*$/.test(id))
  )
    throw Error("Missing market or ESPN context");
  const major = [x.homeConference, x.awayConference].map((c) => ["2", "4", "7", "8", "23"].includes(c));
  const flow = ncaamFlowFeatures(h, x.quoteAt, x.tipoff, "Spread");
  const [move, pressure, divergence, tickets, confirmation, lag] = flow.features;
  const raw = [move, 2 * pressure, divergence, 0.5 * tickets, 0.5 * confirmation, 0.25 * lag].reduce(
    (a, b) => a + b,
    0,
  );
  const prior =
    [...h].reverse().find((q) => marketTime(q.snapshotTime) <= marketTime(x.quoteAt) - 3600000) ?? first;
  const lines = h.map((q) => q.line);
  const cash = number(last.moneyPct),
    bets = number(last.betsPct);
  const market = {
    constant: 1,
    size: (Math.abs(line) - 10) / 10,
    fav: -Math.sign(line),
    tight: +(Math.abs(line) < 10),
    posted: (total - 150) / 10,
    neutral: +x.neutral,
    major: +major.some(Boolean),
    both: +major.every(Boolean),
    league_game: +x.conferenceGame,
    line_move: move / 2,
    cash: (cash - 50) / 25,
    public: (bets - 50) / 25,
    change_cash: (cash - number(first.moneyPct)) / 20,
    change_tix: (bets - number(first.betsPct)) / 20,
    last_cash: (cash - number(prior.moneyPct)) / 15,
    last_move: -(line - prior.line) / 1.5,
    pressure,
    divergence: 2 * divergence,
    confirmation: confirmation + lag,
    raw: raw / 2,
    range: (Math.max(...lines) - Math.min(...lines)) / 2,
  };
  const marketHome = logistic(coefficients.market, market);
  let combinedHome = null;
  if (team) {
    const { home, away } = team;
    const base = number(team.baseMargin) + line;
    const adj = (Math.abs(raw) >= 1e-9 ? Math.sign(raw) * Math.max(1, Math.abs(raw)) : 0) * (market.major ? 2 : -2);
    const final = base + adj;
    const pace = (number(home.tempo) + number(away.tempo)) / 2;
    const gap =
      ((number(home.offense) - number(away.offense) + number(away.defense) - number(home.defense)) * pace) / 100 +
      number(team.court) +
      line;
    combinedHome = logistic(coefficients.combined, {
      ...market,
      base: base / 6,
      ratings: gap / 6,
      tempo: (pace - 69) / 3,
      mismatch: (home.tempo - away.tempo) / 4,
      experience: (number(home.games_played) - number(away.games_played)) / 2,
      player: number(team.player) / 3,
      overlay: adj / 3,
      cross: base * final < 0 && Math.abs(final) > 1e-8 && Math.abs(base) >= 1 ? Math.sign(final) : 0,
    });
  }
  const homeCover = combinedHome === null ? marketHome : (marketHome + combinedHome) / 2;
  const edge = coefficients.sigma * quantile(homeCover);
  const margin = edge - line,
    home = homeCover > 0.5;
  return {
    marketHome,
    combinedHome,
    homeCover,
    homeLine: line,
    total,
    homeSpread: -margin,
    edge,
    awayPoints: (total - margin) / 2,
    homePoints: (total + margin) / 2,
    side: homeCover === 0.5 ? "Even" : home ? "Home" : "Away",
    line: home ? line : -line,
    homeMoney: cash,
    awayMoney: x.awayMoney,
    classification: classification(marketHome, combinedHome, cash, x.awayMoney),
  };
}
