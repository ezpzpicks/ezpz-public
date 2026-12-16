// Unlike the split feed, these quotes are solely for the Projections view.
type Row = Record<string,string>;
export const NCAAM_SCOREBOARD_LINES = "ncaam_scoreboard_lines";
export const NCAAM_SCOREBOARD_SOURCE = "ScoresAndOdds scoreboard (lines only)";
export const NCAAM_SCOREBOARD_AGE_MS = 90 * 60_000;
export const NCAAM_SCOREBOARD_BASE = "https://www.scoresandodds.com";

export function hasNcaamSplitMarket(game: Row, splits: Row[], market:string, now:number) {
  const eligible = splits.filter(r => r["Game Key"]===game["Game Key"] && r.Market===market &&
    r.Source==="ScoresAndOdds" && Date.parse(r["Game Time"])===Date.parse(game["Game Time"]) &&
    Date.parse(r["Updated At"])<=now && (r["Snapshot Status"]==="FINAL_PREGAME" || now-Date.parse(r["Updated At"])<=NCAAM_SCOREBOARD_AGE_MS));
  const keys = market==="Spread" ? [game["Away Team"],game["Home Team"]] : ["Over","Under"];
  const values = keys.map(key=>eligible.filter(r=>r.Selection===key));
  return values.every(x=> x.length===1 && /^[+-]?\d+(?:\.\d+)?$/.test(x[0].Line)) &&
    (market==="Spread" ? Number(values[0][0].Line)+Number(values[1][0].Line)===0
      : Number(values[0][0].Line)>0 && Number(values[0][0].Line)===Number(values[1][0].Line));
}

export function verifiedNcaamProjectionQuote(game: Row, rows: Row[], market: "Spread" | "Total", now: number) {
  const tip = Date.parse(game["Game Time"]);
  if (!Number.isFinite(now) || !(tip > now) || game.Status !== "STATUS_SCHEDULED" || game.Completed !== "FALSE" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(game.Date) || !/^\d+$/.test(game["Game ID"]) ||
      game["Game Key"] !== `${game.Date}|ncaam|${game["Game ID"]}`) return;
  // Ingestion validates freshness. Keep the last verified, exact-game quote
  // for display only until tip when no valid split market replaces it.
  const matches = rows.filter(r => r["Game ID"] === game["Game ID"] && r.Market === market);
  if (matches.length !== 1) return;
  const r = matches[0], observed = Date.parse(r["Updated At"]), line = Number(r.Line);
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(r.Line) || !Number.isFinite(line) || (market === "Spread" ? Math.abs(line)>100 : !(line>0 && line<300)) ||
      r.Date !== game.Date || r["Game Key"] !== game["Game Key"] || Date.parse(r["Game Time"]) !== tip ||
      ["Away Team","Home Team","Away Team ID","Home Team ID"].some(k => !game[k] || r[k] !== game[k]) ||
      r.Source !== NCAAM_SCOREBOARD_SOURCE || !r["Source URL"]?.startsWith(NCAAM_SCOREBOARD_BASE+"/ncaab/") ||
      !/^\d+$/.test(r["Provider Event ID"]) || !(observed <= now && now < tip)) return;
  return { line, observed, sourceUrl:r["Source URL"] };
}

export function ncaamLineFallbackView(game: Row, rows: Row[], splits: Row[], now: number, forecast?: {
  gameId:string; tipoff:string; lockedAt:string; away_team:string; home_team:string; fair_home_spread:number; total:number;
}) {
  const out: Partial<Record<"Spread"|"Total",{selection:string; detail?:string; sourceUrl:string}>> = {};
  // Current/frozen split markets stay authoritative. A fallback has no grade.
  const hasSplits = (market:string) => hasNcaamSplitMarket(game,splits,market,now);
  const locked = Date.parse(forecast?.lockedAt || "");
  const validForecast = forecast?.gameId === game["Game ID"] && forecast.away_team === game["Away Team"] &&
    forecast.home_team === game["Home Team"] && Date.parse(forecast.tipoff) === Date.parse(game["Game Time"]) && locked <= now;
  const signed = (v:number) => (v>0?"+":"")+v;
  for (const market of ["Spread","Total"] as const) {
    if (hasSplits(market)) continue;
    const quote = verifiedNcaamProjectionQuote(game, rows, market, now);
    if (!quote) continue;
    const {line,sourceUrl} = quote;
    const edge = validForecast ? (market === "Spread" ? line - forecast!.fair_home_spread : forecast!.total - line) : NaN;
    const modeled = Number.isFinite(edge);
    const selection = !modeled || Math.abs(edge)<1e-9
      ? market === "Spread" ? `${game["Home Team"]} ${signed(line)}` : `O/U ${line}`
      : market === "Spread"
      ? `${game[edge>0?"Home Team":"Away Team"]} ${signed(edge>0?line:-line)}`
      : `${edge>0?"Over":"Under"} ${line}`;
    out[market] = { selection, sourceUrl, ...(modeled ? {detail: `${Math.abs(edge).toFixed(1)} pt edge`} : {}) };
  }
  return out;
}
