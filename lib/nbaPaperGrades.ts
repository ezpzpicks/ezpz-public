import { NBA_LINE_MIN, NBA_LINE_POLICY, nbaLineMovement, scoreNbaLines, type NbaLineScore } from "./nbaLineModel";
import { NBA_COMBINED_SPREAD_POLICY } from "./nbaCombinedSpreadGrade";
import { evaluateNbaCombinedSpread } from "./nbaCombinedSpreadDecision";
import { NBA_MARKET_POLICY, nbaDate, settleNbaForecast } from "./nbaMarketCore";
import type { TursoRow } from "./tursoStore";
import { earlyFinalEnabled, finalMaximumLeadMs } from "./pregameFinalWindow";

export const NBA_ROLLING_VERSION = "nba-rolling-ratings-v1";
export const NBA_PAPER_POLICY = "nba-selective-paper-grades-v1";
const threshold = 11 / 21 + .015;
const minute = 60_000;
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

type Change = { margin: number; total: number };
export type RollingForecast = {
  gameId: string; date: string; tipoff: string; away: string; home: string; awayId: string; homeId: string;
  version: string; recordId: string; lockedAt: string;
  baseline: Change & { pace: number; seasonProgress: number; historyThrough: string; historyGames: number };
  injury: null | { reportAt: string; url: string; sha256: string; impactMonth: string; weighted: Change;
    questionableIn: Change; questionableOut: Change };
};
export type SavedRollingForecast = { forecast: RollingForecast; savedAt: string };
type Price = { odds: number; book?: "DraftKings"; checkedAt?: string };
export type PaperQuote = {
  at: string; final: boolean; homeSpread: number; total: number; openingHomeSpread: number;
  prices: { home: Price; away: Price; over: Price; under: Price };
};
export type NbaPaperMarket = Price & {
  market: "Spread" | "Total"; grade: "A" | "B" | "Primary"; pick: string; line: number; edge: number;
  rules: Array<"Totals reversal" | "Injury confirmation" | "Spread fade" | "Spread model" | "Total model">;
  direction: number; probability?: number;
};
export type NbaPaperGrade = Pick<RollingForecast,"date"|"gameId"|"tipoff"|"away"|"home"|"awayId"|"homeId"|"lockedAt"|"recordId"> & {
  policy: typeof NBA_PAPER_POLICY | typeof NBA_LINE_POLICY | typeof NBA_COMBINED_SPREAD_POLICY; lineModel?: NbaLineScore; combinedSpread?: CombinedSpreadView; quoteAt: string; markets: NbaPaperMarket[];
};
export type PublishedNbaPaperGrade = NbaPaperGrade & { publishedAt: string; recoveredPregame?: true; outcomes?: Partial<Record<"Spread"|"Total",string>> };

export function nbaPaperWindow(tipoff: string, observedAt = Date.now()) {
  const tip = Date.parse(tipoff);
  return { firstQuote: tip - finalMaximumLeadMs(observedAt), target: tip - (earlyFinalEnabled(observedAt)?30:15)*minute, lastQuote: tip - 10*minute, deadline: tip - 7*minute };
}

export function rollingGameMatches(f: RollingForecast, g: TursoRow) {
  const tip = Date.parse(g["Game Time"]);
  return Boolean(f && Number.isFinite(tip) && Date.parse(f.tipoff) === tip && f.gameId === g["Game ID"] && f.date === g.Date
    && nbaDate(tip) === f.date && g["Game Key"] === `${f.date}|nba|${f.gameId}`
    && f.away === g["Away Team"] && f.home === g["Home Team"] && f.awayId === g["Away Team ID"] && f.homeId === g["Home Team ID"]
    && g.Source === "ESPN NBA schedule; ScoresAndOdds market lines" && !/CANCEL|POSTPON/.test(g.Status || ""));
}

export function validRollingForecast(row: SavedRollingForecast, game: TursoRow, cutoff: number) {
  const f = row?.forecast, b = f?.baseline, lock = Date.parse(f?.lockedAt), saved = Date.parse(row?.savedAt);
  return Boolean(f?.version === NBA_ROLLING_VERSION && rollingGameMatches(f,game) && /^[0-9a-f]{64}$/.test(f.recordId)
    && lock <= saved && saved <= cutoff && saved < Date.parse(f.tipoff)
    && b && /^\d{4}-\d{2}-\d{2}$/.test(b.historyThrough) && b.historyThrough < f.date
    && Number.isInteger(b.historyGames) && b.historyGames >= 61
    && finite(b.margin) && Math.abs(b.margin)<=40 && finite(b.total) && b.total>=170 && b.total<=290
    && finite(b.pace) && b.pace>=80 && b.pace<=120 && finite(b.seasonProgress) && b.seasonProgress>=0 && b.seasonProgress<=1);
}

export function verifiedInjury(f: RollingForecast, cutoff: number) {
  const injury = f.injury, report = Date.parse(injury?.reportAt || "");
  if (!injury || !(report <= Date.parse(f.lockedAt) && report <= cutoff && cutoff-report <= 90*minute)
    || !injury.url.startsWith(`https://ak-static.cms.nba.com/referee/injury/Injury-Report_${f.date}_`)
    || !/^[0-9a-f]{64}$/.test(injury.sha256) || injury.impactMonth !== `${f.date.slice(0,7)}-01`
    || ![injury.weighted,injury.questionableIn,injury.questionableOut].every(x => finite(x?.margin) && finite(x?.total))) return null;
  return injury;
}

function trialPrice(row: TursoRow, quoteAt: number): Price | undefined {
  const at = Date.parse(row["Trial Price At"] || ""), odds = Number(row["Trial Odds"]);
  if (row["Trial Book"] === "DraftKings" && Number.isInteger(odds) && Math.abs(odds)>=100 && Math.abs(odds)<=200
    && at <= quoteAt && quoteAt-at <= 120_000) return {odds,book:"DraftKings",checkedAt:row["Trial Price At"]};
}

export function nbaPaperQuote(game: TursoRow, rows: TursoRow[], now: number): PaperQuote | null {
  const tip = Date.parse(game["Game Time"]), first = rows[0];
  const seen = Date.parse(first?.["Updated At"]), final = first?.["Snapshot Status"] === "FINAL_PREGAME";
  const url = `https://www.scoresandodds.com/nba/consensus-picks?date=${game.Date}`;
  const w = nbaPaperWindow(game["Game Time"],seen);
  if (rows.length !== 4 || !(seen<=now && seen<tip) || !["LIVE","LIVE_PREGAME","FINAL_PREGAME"].includes(first["Snapshot Status"])
    || (final && !(seen>=w.firstQuote && seen<=w.lastQuote))
    || rows.some(r => ["Date","Game ID","Game Key","Away Team","Home Team","Away Team ID","Home Team ID"].some(k=>r[k]!==game[k])
      || Date.parse(r["Game Time"])!==tip || r["Updated At"]!==first["Updated At"] || r["Snapshot Status"]!==first["Snapshot Status"]
      || r.Source!=="ScoresAndOdds" || r["Source URL"]!==url || r["Market Policy"]!==NBA_MARKET_POLICY
      || (final && Date.parse(r["Frozen At"])!==seen) || !r.Line?.trim())) return null;
  const home = rows.find(r=>r.Market==="Spread" && r.Selection===game["Home Team"]);
  const away = rows.find(r=>r.Market==="Spread" && r.Selection===game["Away Team"]);
  const over = rows.find(r=>r.Market==="Total" && r.Selection==="Over" && r.Side==="Over");
  const under = rows.find(r=>r.Market==="Total" && r.Selection==="Under" && r.Side==="Under");
  if (!home || !away || !over || !under || !home["Opening Line"]?.trim() || !away["Opening Line"]?.trim()) return null;
  const homeSpread = Number(home.Line), total = Number(over.Line), openingHomeSpread = Number(home["Opening Line"]);
  if (!finite(homeSpread) || homeSpread!==-Number(away.Line) || Math.abs(homeSpread)>38 || !finite(openingHomeSpread)
    || openingHomeSpread!==-Number(away["Opening Line"]) || Math.abs(openingHomeSpread)>38
    || !finite(total) || total!==Number(under.Line) || total<145 || total>320) return null;
  const assume = {odds:-110};
  const pair = (a: TursoRow,b: TursoRow) => {
    const x = trialPrice(a,seen), y = trialPrice(b,seen);
    return x && y && x.checkedAt===y.checkedAt ? [x,y] : [assume,assume];
  };
  const [h,a] = pair(home,away), [o,u] = pair(over,under);
  return {at:first["Updated At"], final, homeSpread,total,openingHomeSpread,prices:{home:h,away:a,over:o,under:u}};
}

const sigmoid = (n: number) => 1/(1+Math.exp(-n));
const breakeven = (odds: number) => (odds<0 ? -odds : 100)/(Math.abs(odds)+100);
function totalSide(score: number, quote: PaperQuote, progress: number, checkPrice = true) {
  const spread = Math.abs(quote.homeSpread);
  const simple = sigmoid(-.14601786388244184 + .02052955941096121*spread + .07742998703550498*progress);
  if (Math.max(simple,1-simple)>=threshold) return null;
  const over = sigmoid(-.15359063585944552 - .008430754406333339*(score-quote.total)
    + .02101031700832182*spread + .08101393337154988*progress);
  const direction = over>=.5 ? 1 : -1, probability = Math.max(over,1-over);
  const price = direction>0 ? quote.prices.over : quote.prices.under;
  return probability>=threshold && (!checkPrice || probability>breakeven(price.odds)) ? {direction,probability,price} : null;
}

function spreadPick(f: RollingForecast, q: PaperQuote, direction: number) {
  const line = direction*q.homeSpread;
  return {line,pick:`${direction>0 ? f.home : f.away} ${line>0 ? "+" : ""}${line}`};
}

export function nbaPaperDecision(f: RollingForecast, q: PaperQuote): NbaPaperGrade {
  const b = f.baseline, markets: NbaPaperMarket[] = [];
  const marginEdge = b.margin+q.homeSpread, move = q.openingHomeSpread-q.homeSpread, spreadSide = Math.sign(marginEdge);
  if (Math.abs(marginEdge)>=1 && move*spreadSide<=-3) {
    markets.push({market:"Spread", grade:"B", ...spreadPick(f,q,spreadSide), edge:Math.abs(marginEdge),
      rules:["Spread fade"], direction:spreadSide, ...(spreadSide>0 ? q.prices.home : q.prices.away)});
  }
  const base = totalSide(b.total,q,b.seasonProgress), injury = verifiedInjury(f,Date.parse(q.at));
  const change = injury?.weighted.total ?? 0;
  const hasInjury = injury && Math.abs(change)>=1 && base && totalSide(b.total+change,q,b.seasonProgress)?.direction===base.direction;
  const reversal = base && Math.abs(b.total-q.total)>=4;
  if (base && (reversal || hasInjury)) {
    const rules: NbaPaperMarket["rules"] = [];
    if (reversal) rules.push("Totals reversal");
    if (hasInjury) rules.push("Injury confirmation");
    markets.push({market:"Total",grade:reversal ? "A" : "B",pick:`${base.direction>0 ? "Over" : "Under"} ${q.total}`,
      line:q.total,edge:Math.abs(b.total-q.total),direction:base.direction,probability:base.probability,rules,...base.price});
  }
  const {date,gameId,tipoff,away,home,awayId,homeId,recordId,lockedAt} = f;
  return {policy:NBA_PAPER_POLICY,date,gameId,tipoff,away,home,awayId,homeId,recordId,lockedAt,quoteAt:q.at,markets};
}

// Retain the original scorer above to verify historical receipts byte for byte.
export function nbaLineDecision(f: RollingForecast, q: PaperQuote, rows: TursoRow[]): NbaPaperGrade | null {
  const movement = nbaLineMovement(rows, q);
  if (!movement) return null;
  const b = f.baseline;
  // The reversal is a price-independent feature. Apply the actual price to the final side once.
  const reversal = Math.abs(b.total - q.total) >= 4 ? totalSide(b.total, q, b.seasonProgress, false)?.direction ?? 0 : 0;
  const lineModel = scoreNbaLines(b, q, movement, reversal);
  const markets: NbaPaperMarket[] = [];
  for (const market of ["Spread", "Total"] as const) {
    const spread = market === "Spread";
    const { edge, probability } = spread ? lineModel.spread : lineModel.total;
    const direction = Math.sign(edge);
    const price = spread ? (direction > 0 ? q.prices.home : q.prices.away) : (direction > 0 ? q.prices.over : q.prices.under);
    if (!(probability >= NBA_LINE_MIN && probability > breakeven(price.odds))) continue;
    const selection = spread ? spreadPick(f, q, direction)
      : { line: q.total, pick: `${direction > 0 ? "Over" : "Under"} ${q.total}` };
    markets.push({ market, grade: "Primary", ...selection, direction, edge: Math.abs(edge), probability,
      rules: [spread ? "Spread model" : "Total model"], ...price });
  }
  const { date, gameId, tipoff, away, home, awayId, homeId, recordId, lockedAt } = f;
  return { policy: NBA_LINE_POLICY, date, gameId, tipoff, away, home, awayId, homeId, recordId, lockedAt,
    quoteAt: q.at, lineModel, markets };
}

export type CombinedEvidence = Omit<Parameters<typeof evaluateNbaCombinedSpread>[0],
  "quoteValid" | "homeHandicap" | "firstHomeHandicap">;
export type CombinedSpreadView = {
  state: string; reason: string; branch: "Availability" | "Margin" | null;
  direction: 1 | -1 | null; pick: string | null; probability: number | null; logit: number | null; breakEven: number | null;
};

export function nbaCombinedLineDecision(f: RollingForecast, q: PaperQuote, rows: TursoRow[], evidence: CombinedEvidence): NbaPaperGrade | null {
  const legacy = nbaLineDecision(f, q, rows);
  if (!legacy?.lineModel) return null;
  const convert = (price: Price) => ({
    odds: price.odds, priceSource: price.book === "DraftKings" ? "DraftKings" as const : "assumed" as const,
  });
  const result = evaluateNbaCombinedSpread({ ...evidence, quoteValid: true, homeHandicap: q.homeSpread,
    firstHomeHandicap: q.openingHomeSpread }, {home: convert(q.prices.home), away: convert(q.prices.away)});
  const scored = result.grading;
  const p = scored?.probability ?? null;
  const direction = scored?.direction ?? null;
  const displayEdge = p !== null && direction !== null && scored?.logit != null
    ? direction * 7.5784996747156566 * scored.logit : 0;
  const spread = direction === null ? null : spreadPick(f,q,direction);
  const markets: NbaPaperMarket[] = legacy.markets.filter(m=>m.market==="Total");
  if (scored?.grade === "Primary" && spread && direction !== null && p !== null) {
    markets.unshift({market:"Spread",grade:"Primary",...spread,edge:Math.abs(displayEdge),probability:p,
      direction,rules:["Spread model"],...(direction>0?q.prices.home:q.prices.away)});
  }
  const branch = result.selection.branch;
  return {...legacy, policy:NBA_COMBINED_SPREAD_POLICY, markets,
    lineModel:{...legacy.lineModel,fade:0,spread:{edge:displayEdge,probability:p ?? 0.5}},
    combinedSpread:{state:result.state,reason:result.reason,branch:branch==="Availability"||branch==="Margin"?branch:null,
      direction,pick:spread?.pick ?? null,probability:p,logit:scored?.logit??null,breakEven:scored?.breakEven??null}};
}

export function projectRollingNba(f: RollingForecast, game: TursoRow, quote: PaperQuote | null, card: NbaPaperGrade | undefined, now: number) {
  const quoteClock = quote ? Date.parse(quote.at) : now;
  const injury = verifiedInjury(f,quoteClock), change = injury?.weighted ?? {margin:0,total:0};
  const model = quote && card?.lineModel;
  const total = model && quote ? quote.total + model.total.edge : f.baseline.total + change.total;
  const combined = card?.combinedSpread;
  const margin = model && quote && (!combined || combined.direction !== null)
    ? -quote.homeSpread + model.spread.edge : f.baseline.margin + change.margin;
  const spread = card?.markets.find(m=>m.market==="Spread"), totals = card?.markets.find(m=>m.market==="Total");
  const rawSpread = quote ? margin+quote.homeSpread : null, rawTotal = quote ? total-quote.total : null;
  const edge = (m: NbaPaperMarket | undefined, raw: number | null) => m ? m.direction*m.edge : raw;
  const view = {gameId:f.gameId,modelVersion:f.version,lockedAt:f.lockedAt,tipoff:f.tipoff,recordId:f.recordId,phase:"pregame",
    home_team:f.home,away_team:f.away,home_score:(total+margin)/2,away_score:(total-margin)/2,fair_home_spread:-margin,total,
    home_spread_edge:combined && combined.direction===null ? null : edge(spread,rawSpread),total_edge:edge(totals,rawTotal),spread_grade:"Ungraded",total_grade:"Ungraded",
    spread_pick:combined ? combined.pick ?? undefined : spread?.pick ?? (quote && rawSpread ? spreadPick(f,quote,Math.sign(rawSpread)).pick : undefined),
    ...(combined ? {combinedSpread:combined} : {}),
    total_pick:totals?.pick ?? (quote && rawTotal ? `${rawTotal>0 ? "Over" : "Under"} ${quote.total}` : undefined),
    ...(model ? { lineModel: model, independent: { margin: f.baseline.margin + change.margin, total: f.baseline.total + change.total } }
      : { rollingAdjustment: change }),
    rollingFinal:quote?.final ?? false,
    availability_source:injury?.url, availability_as_of:injury?.reportAt, legacy_grade_eligible:false,
    market:quote ? {home_spread:quote.homeSpread,total:quote.total,source:"ScoresAndOdds",as_of:quote.at} : null};
  const scoredAt = Date.parse(game["Result Updated"] || ""), away = Number(game["Away Score"]), home = Number(game["Home Score"]);
  if (!quote || game.Status!=="STATUS_FINAL" || game.Completed!=="TRUE" || !(scoredAt<=now && scoredAt>Date.parse(f.tipoff))
    || !(home>0 && away>0 && home!==away && Number.isInteger(home) && Number.isInteger(away))) return view;
  return {...view,...settleNbaForecast(view,{completed:true,status:"STATUS_FINAL",game_id:f.gameId,tipoff:f.tipoff,
    source:{observed_at:game["Result Updated"]},home:{name:f.home,score:home},away:{name:f.away,score:away}},f.gameId,f.lockedAt)};
}
