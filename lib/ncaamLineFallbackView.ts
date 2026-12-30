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

const sameEvent = (row: Row, game: Row, tip: number) =>
  row.Date === game.Date && row["Game ID"] === game["Game ID"] && row["Game Key"] === game["Game Key"] &&
  Date.parse(row["Game Time"]) === tip;

const sameSide = (row: Row, game: Row, side: "Away" | "Home", target: "Away" | "Home") =>
  [ " Team", " Team ID" ].every(k => Boolean(game[target+k]) && row[side+k] === game[target+k]);

// This remapping is for display only: neutral-site schedule labels can flip,
// but a quote stays tied to the original named teams, not their nominal roles.
function projectionOrientation(row: Row, game: Row, tip: number, allowNeutralSwap: boolean) {
  if (!sameEvent(row,game,tip) || game["Away Team ID"] === game["Home Team ID"]) return 0;
  if (sameSide(row,game,"Away","Away") && sameSide(row,game,"Home","Home")) return 1;
  if (allowNeutralSwap && game["Neutral Site"] === "true"
    && sameSide(row,game,"Away","Home") && sameSide(row,game,"Home","Away")) return -1;
  return 0;
}

function projectionTip(game: Row, now: number) {
  const tip = Date.parse(game["Game Time"]);
  if (!Number.isFinite(now) || !Number.isFinite(tip) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(game.Date) || !/^\d+$/.test(game["Game ID"]) ||
      game["Game Key"] !== `${game.Date}|ncaam|${game["Game ID"]}`) return;
  if ((game.Status === "STATUS_SCHEDULED" && game.Completed === "FALSE") ||
      (now >= tip && ((game.Status === "STATUS_IN_PROGRESS" && game.Completed === "FALSE") ||
       (game.Status === "STATUS_FINAL" && game.Completed === "TRUE")))) return tip;
}

export function verifiedNcaamProjectionQuote(game: Row, rows: Row[], market: "Spread" | "Total", now: number) {
  const tip = projectionTip(game, now);
  if (tip === undefined) return;
  // Ingestion validates freshness. Keep the last verified pregame quote for
  // Projections only, including after tip. Never substitute an in-game quote.
  const matches = rows.filter(r => r["Game ID"] === game["Game ID"] && r.Market === market);
  if (matches.length !== 1) return;
  const r = matches[0], observed = Date.parse(r["Updated At"]), line = Number(r.Line);
  const orientation = projectionOrientation(r,game,tip,market==="Spread");
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(r.Line) || !Number.isFinite(line) || (market === "Spread" ? Math.abs(line)>100 : !(line>0 && line<300)) ||
      !orientation || (market==="Spread" && r.Selection!==r["Home Team"]) ||
      r.Source !== NCAAM_SCOREBOARD_SOURCE || !r["Source URL"]?.startsWith(NCAAM_SCOREBOARD_BASE+"/ncaab/") ||
      !/^\d+$/.test(r["Provider Event ID"]) || !(observed <= now && observed < tip)) return;
  return { line:market==="Spread" ? line*orientation : line, observed, sourceUrl:r["Source URL"], neutralSwap:orientation===-1 };
}

/** A market can be frozen even when Astra never issued a spread evaluation. */
function savedSpreadQuote(game: Row, splits: Row[], now: number) {
  const tip = projectionTip(game, now);
  if (tip === undefined) return;
  const market = splits.filter(r => r["Game ID"] === game["Game ID"] && r.Market === "Spread");
  const final = market.filter(r => r["Snapshot Status"] === "FINAL_PREGAME");
  const rows = final.length ? final : market.filter(r => r["Snapshot Status"] === "LIVE");
  if (rows.length !== 2) return;
  const [home, away] = [game["Home Team"], game["Away Team"]].map(team => rows.find(r => r.Selection === team));
  if (!home || !away || home === away) return;
  const orientation = projectionOrientation(home,game,tip,true);
  const observed = Date.parse(home["Updated At"]), frozen = Date.parse(home["Frozen At"]), line = Number(home.Line);
  // LIVE is also the collector's label for a rolling pregame snapshot.
  // Its observation must still strictly predate tip; it is never grade proof.
  const clockOK = final.length ? observed <= frozen && frozen <= now && frozen < tip
    : observed <= now && observed < tip && (now >= tip || now - observed <= NCAAM_SCOREBOARD_AGE_MS);
  if (!clockOK || !orientation || Math.abs(line)>100 ||
      !rows.every(r => projectionOrientation(r,game,tip,true) === orientation && r.Source === "ScoresAndOdds"
        && r["Source URL"] === home["Source URL"] && r["Source URL"]?.startsWith(NCAAM_SCOREBOARD_BASE+"/ncaab/")
        && Date.parse(r["Updated At"]) === observed
        && (final.length ? Date.parse(r["Frozen At"]) === frozen : !r["Frozen At"])
        && /^[+-]?\d+(?:\.\d+)?$/.test(r.Line)) || line + Number(away.Line) !== 0) return;
  return { line, observed, sourceUrl:home["Source URL"], neutralSwap:orientation===-1 };
}

export function ncaamLineFallbackView(game: Row, rows: Row[], splits: Row[], now: number, forecast?: {
  gameId:string; tipoff:string; lockedAt:string; away_team:string; home_team:string; fair_home_spread:number; total:number;
  away_id?:string; home_id?:string;
  market?:{home_spread:number; as_of?:string; source?:string; source_url?:string}|null;
}, recoverMissingSpread = false) {
  const out: Partial<Record<"Spread"|"Total",{selection:string; detail?:string; sourceUrl:string}>> = {};
  // Current/frozen split markets stay authoritative. A fallback has no grade.
  const hasSplits = (market:string) => hasNcaamSplitMarket(game,splits,market,now);
  const locked = Date.parse(forecast?.lockedAt || "");
  const validForecast = forecast?.gameId === game["Game ID"] && forecast.away_team === game["Away Team"] &&
    forecast.home_team === game["Home Team"] && Date.parse(forecast.tipoff) === Date.parse(game["Game Time"]) && locked <= now && locked < Date.parse(game["Game Time"]);
  const signed = (v:number) => (v>0?"+":"")+v;
  for (const market of ["Spread","Total"] as const) {
    const needsSpread = recoverMissingSpread && market === "Spread";
    if (!needsSpread && hasSplits(market)) continue;
    // Last resort: a verified saved forecast's own pregame market reference.
    // Do not derive spreads from a missing or post-tip quote; never grade it.
    const m=forecast?.market, observed=Date.parse(m?.as_of || ""), tip=projectionTip(game,now);
    const matchingForecastMarket = needsSpread && validForecast && m && tip!==undefined
      && forecast?.away_id===game["Away Team ID"] && forecast?.home_id===game["Home Team ID"]
      && observed<=locked && observed<tip && Number.isFinite(m.home_spread) && Math.abs(m.home_spread)<=100
      && ((m.source==="ScoresAndOdds" && m.source_url?.startsWith(NCAAM_SCOREBOARD_BASE+"/ncaab/"))
        || (m.source==="ESPN" && m.source_url===`https://www.espn.com/mens-college-basketball/game/_/gameId/${game["Game ID"]}`))
      ? {line:m.home_spread,observed,sourceUrl:m.source_url!,neutralSwap:false} : undefined;
    const quote = (needsSpread ? savedSpreadQuote(game, splits, now) : undefined)
      ?? verifiedNcaamProjectionQuote(game, rows, market, now) ?? matchingForecastMarket;
    if (!quote) continue;
    const {line,sourceUrl,neutralSwap} = quote;
    const edge = validForecast ? (market === "Spread" ? line - forecast!.fair_home_spread : forecast!.total - line) : NaN;
    const modeled = Number.isFinite(edge);
    const selection = !modeled || Math.abs(edge)<1e-9
      ? market === "Spread" ? neutralSwap && line>0 ? `${game["Away Team"]} ${signed(-line)}` : `${game["Home Team"]} ${signed(line)}` : `O/U ${line}`
      : market === "Spread"
      ? `${game[edge>0?"Home Team":"Away Team"]} ${signed(edge>0?line:-line)}`
      : `${edge>0?"Over":"Under"} ${line}`;
    out[market] = { selection, sourceUrl, ...(modeled ? {detail: `${Math.abs(edge).toFixed(1)} pt edge`} : neutralSwap ? {detail:"Market line only"} : {}) };
  }
  return out;
}
