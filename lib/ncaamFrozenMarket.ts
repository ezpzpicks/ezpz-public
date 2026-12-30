import { finalCaptureInWindow } from "./pregameFinalWindow";
import { ncaamDate, NCAAM_MARKET_POLICY, NCAAM_MARKET_SOURCE } from "./ncaamMarketCore";
import { marketNumber, marketTime } from "./ncaamMarketFlow";
import type { TursoRow } from "./tursoStore";
import { fixtureMarketMatches } from "./ncaamFixtureIdentity";

const identityFields = ["Date", "Game Key", "Game ID", "Away Team", "Home Team", "Away Team ID", "Home Team ID"] as const;

/** Verify one exact frozen ScoresAndOdds quartet. The caller supplies the
 * authoritative schedule and decides whether a prospective write is in time. */
export function verifiedNcaamFrozenMarket(game: TursoRow, rows: TursoRow[]) {
  if (rows.length !== 4 || game.Source !== "ESPN NCAAM schedule; ScoresAndOdds market lines"
    || identityFields.some(key => !game[key]) || game["Game Key"] !== `${game.Date}|ncaam|${game["Game ID"]}`
    || game["Away Team ID"] === game["Home Team ID"] || game["Away Team"] === game["Home Team"]) return null;
  try {
    const tip = marketTime(game["Game Time"]), quoteAt = rows[0]["Frozen At"], quoted = marketTime(quoteAt);
    if (game.Date !== ncaamDate(tip) || !finalCaptureInWindow(tip,quoted)) return null;
    const url = `https://www.scoresandodds.com/ncaab/consensus-picks?date=${game.Date}`;
    const sides = new Map(rows.map(row => [`${row.Market}|${row.Selection}`, row]));
    const home = sides.get(`Spread|${game["Home Team"]}`), away = sides.get(`Spread|${game["Away Team"]}`);
    const over = sides.get("Total|Over"), under = sides.get("Total|Under");
    if (!home || !away || !over || !under || over.Side !== "Over" || under.Side !== "Under") return null;

    for (const row of rows) {
      if (!fixtureMarketMatches(game,row) || identityFields.some(key => row[key] !== game[key]) || marketTime(row["Game Time"]) !== tip
        || row.Source !== NCAAM_MARKET_SOURCE || row["Source URL"] !== url || row["Market Policy"] !== NCAAM_MARKET_POLICY
        || row["Snapshot Status"] !== "FINAL_PREGAME" || row["Frozen At"] !== quoteAt || row["Updated At"] !== quoteAt
        || (row["Snapshot Time ET"] && row["Snapshot Time ET"] !== quoteAt)) return null;
      const { policy, movementHistory } = JSON.parse(row["Details JSON"]);
      if (policy !== NCAAM_MARKET_POLICY || !Array.isArray(movementHistory) || !movementHistory.length) return null;
      const last = movementHistory.at(-1);
      if (last.snapshotTime !== quoteAt || last.line !== marketNumber(row.Line)
        || last.betsPct !== marketNumber(row["Current Bets %"]) || last.moneyPct !== marketNumber(row["Current Handle %"])
        || [last.betsPct, last.moneyPct].some(value => value < 0 || value > 100)) return null;
      let previous = -Infinity;
      for (const point of movementHistory) {
        const observed = marketTime(point.snapshotTime);
        if (observed < previous || observed > quoted) return null;
        previous = observed;
      }
    }

    const homeSpread = marketNumber(home.Line), total = marketNumber(over.Line);
    if (Math.abs(homeSpread + marketNumber(away.Line)) > 0.001 || total <= 0 || Math.abs(total - marketNumber(under.Line)) > 0.001) return null;
    for (const [first, second] of [[home, away], [over, under]]) {
      if (["Current Bets %", "Current Handle %"].some(key => Math.abs(Number(first[key]) + Number(second[key]) - 100) > 2)) return null;
    }
    return { quoteAt, quoted, homeSpread, total };
  } catch { return null; }
}
