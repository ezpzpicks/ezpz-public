// Presentation only. A replay has no policy ID, live grade, lock or settlement.
import type { Evaluation } from "./ncaamPrimaryEvidence";
import type { SpreadView } from "./ncaamPrimaryStore";

export const REPLAY_DATE = "2026-12-12";
export const REPLAY_LABEL = "Astra replay · Dec 12";
type Row = Record<string, string>;
type Capture = {
  away: string;
  home: string;
  awayId: string;
  homeId: string;
  tip: string;
  neutral: string;
} & (
  | { quoteAt?: undefined }
  | {
      quoteAt: string;
      forecastAt: string | null;
      primary: boolean;
      marketHome: number;
      combinedHome: number | null;
      homeMoney: number;
      awayMoney: number;
      homeLine: number;
      total: number;
      homeSpread: number;
    }
);
type Replay = {
  state: "Replay";
  policy?: never;
  away: string;
  home: string;
  reason: string;
  grade?: never;
  replayPrimary?: boolean;
  evaluation?: {
    quoteAt: string;
    score: Omit<Evaluation["score"], "classification">;
    odds?: never;
    oddsBasis?: never;
  };
};
export type ProjectionSpread = SpreadView | Replay;

// Use only the frozen kit for spread inputs. Results, the current quote and
// the independent total projection are neither read nor modified here.
export function dec12Replay(game: Row, unique: boolean): Replay {
  const captures: Record<string, Capture> = require("../app/data/astra-2026-12-12.json");
  const id = game["Game ID"];
  const row = captures[id];
  const unavailable: Replay = {
    state: "Replay",
    away: game["Away Team"],
    home: game["Home Team"],
    reason: "No matching timely frozen market in the Dec 12 capture.",
  };
  if (
    !unique ||
    !row?.quoteAt ||
    game.Date !== REPLAY_DATE ||
    game["Game Key"] !== REPLAY_DATE + "|ncaam|" + id ||
    game.Source !== "ESPN NCAAM schedule; ScoresAndOdds market lines" ||
    game["Away Team"] !== row.away ||
    game["Home Team"] !== row.home ||
    game["Away Team ID"] !== row.awayId ||
    game["Home Team ID"] !== row.homeId ||
    game["Neutral Site"] !== row.neutral ||
    Date.parse(game["Game Time"]) !== Date.parse(row.tip) ||
    !(Date.parse(row.quoteAt) <= Date.parse(row.tip) - 15 * 60_000)
  )
    return unavailable;

  const { marketHome, combinedHome, homeLine, homeSpread, total, homeMoney, awayMoney } = row;
  if (combinedHome === null ? row.forecastAt !== null || row.primary : row.forecastAt !== row.quoteAt)
    return unavailable;

  // The signed spread is the original Python output. Only orient the display
  // and split the posted total. Never re-grade at rounded probabilities.
  const homeCover = combinedHome === null ? marketHome : (marketHome + combinedHome) / 2;
  return {
    state: "Replay",
    away: row.away,
    home: row.home,
    replayPrimary: row.primary,
    reason: combinedHome === null ? "No paired team forecast at the frozen quote time." : "",
    evaluation: {
      quoteAt: row.quoteAt,
      score: {
        marketHome,
        combinedHome,
        homeCover,
        homeMoney,
        awayMoney,
        homeLine,
        total,
        homeSpread,
        side: homeCover > 0.5 ? "Home" : homeCover < 0.5 ? "Away" : "Even",
        line: homeCover > 0.5 ? homeLine : -homeLine,
        edge: homeLine - homeSpread,
        awayPoints: (total + homeSpread) / 2,
        homePoints: (total - homeSpread) / 2,
      },
    },
  };
}
