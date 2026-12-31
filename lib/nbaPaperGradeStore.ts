import { NBA_COMBINED_SPREAD_POLICY, combinedMarginPreview, type CombinedMarginPreview } from "./nbaCombinedSpreadGrade";
import { verifiedNbaCombinedInputs, type NbaCombinedBundle } from "./nbaCombinedSpreadInputs";
import { NBA_LINE_POLICY } from "./nbaLineModel";
import { NBA_PAPER_POLICY, nbaCombinedLineDecision, nbaLineDecision, nbaPaperDecision, nbaPaperQuote, nbaPaperWindow, projectRollingNba, rollingGameMatches, validRollingForecast,
  type NbaPaperGrade, type PaperQuote, type PublishedNbaPaperGrade, type SavedRollingForecast } from "./nbaPaperGrades";
import { nbaEarlyWindow } from "./nbaMarketCore";
import { pendingGradeExpiry } from "./pendingGradeExpiry";
import { readTursoDatasetByDateKeys, runTursoAtomicSql, runTursoSql, type TursoRow } from "./tursoStore";

const dataset = "nba_selective_paper_grades_v1";
const quoted = (v: string) => "'" + v.replaceAll("'", "''") + "'";
const dbClock = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const canonicalRow = (row: TursoRow) => JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b))));

type StoredForecast = SavedRollingForecast & { raw: string };
const recoveryFrom = "2026-12-31", recoveryApproved = Date.parse("2026-12-31T19:08:29Z");
type RecoveryMarketSource = "public_split_snapshots" | "weekly_market_trends";
type DecisionEvidence = { card: NbaPaperGrade; forecast: SavedRollingForecast; quartet: TursoRow[]; combined?: NbaCombinedBundle; recovery?: { source:RecoveryMarketSource } };
const recoverable = (date:string,tip:string,now:number) => date>=recoveryFrom && now>=recoveryApproved && now>nbaPaperWindow(tip,now).deadline;
const eligibleSchedule = (g:TursoRow) => /^(STATUS_SCHEDULED|STATUS_IN_PROGRESS|STATUS_HALFTIME|STATUS_END_PERIOD|STATUS_FINAL)$/.test(g.Status||"");


// Opt in prospectively by Eastern slate date. Always replay issued cards by their saved policy.
function decisionForDate(date: string) {
  const start = process.env.EZPZ_NBA_LINE_FROM;
  if (!start) return nbaPaperDecision;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || start < "2026-12-14"
    || !Number.isFinite(Date.parse(start)) || new Date(start).toISOString().slice(0,10) !== start) return () => null;
  return date >= start ? nbaLineDecision : nbaPaperDecision;
}

function combinedActive(date: string) {
  const from = process.env.EZPZ_NBA_COMBINED_SPREAD_FROM;
  return Boolean(from && /^\d{4}-\d{2}-\d{2}$/.test(from) && from >= "2026-12-21"
    && Number.isFinite(Date.parse(from)) && new Date(from).toISOString().slice(0,10)===from
    && date>=from && decisionForDate(date)===nbaLineDecision);
}

async function combinedBundles(date: string, games: TursoRow[]) {
  const ids=games.map(g=>g["Game ID"]);
  const bundleMap = new Map<string,NbaCombinedBundle>();
  if (!ids.length) return bundleMap;
  const matches = `date_key=${quoted(date)} AND game_id IN (${[...new Set(ids)].map(quoted).join(",")})`;
  const read = async (table: string) => {
    try { const [rows] = await runTursoSql([`SELECT game_id,payload_json FROM ${table} WHERE ${matches} ORDER BY game_id`],AbortSignal.timeout(2500)); return rows; }
    catch (e) {
      // New collectors have no table until their first valid report.
      // That specific state is a missing report pair, not a failed lookup.
      if ((table==="nba_spread_report_receipts"||table==="nba_combined_spread_history_revisions") && String(e).toLowerCase().includes("no such table")) return [];
      if (!String(e).includes("no such table")) console.warn("[NBA v2] spread inputs unavailable", table);
      return null;
    }
  };
  const [predictions,revised,reports] = await Promise.all([read("nba_combined_spread_history"),read("nba_combined_spread_history_revisions"),read("nba_spread_report_receipts")]);
  const goodHistory = new Map<string,NbaCombinedBundle["history"]>(), duplicate = new Set<string>();
  for (const r of [...(predictions??[]),...(revised??[])]) {
    try {
      const value=JSON.parse(r.payload_json),game=games.find(g=>g["Game ID"]===r.game_id);
      if(game?.["Fixture Revision"] && (Date.parse(value.tipoff)!==Date.parse(game["Game Time"])||value.fixtureRevision!==game["Fixture Revision"])) continue;
      if (goodHistory.has(r.game_id)) { duplicate.add(r.game_id); continue; }
      goodHistory.set(r.game_id,value);
    } catch { duplicate.add(r.game_id); }
  }
  for (const id of ids) bundleMap.set(id,{history:duplicate.has(id)?null:goodHistory.get(id)??null,reports:[],reportsUnavailable:reports===null,strictReportIdentity:true});
  for (const r of reports??[]) {
    const bundle=bundleMap.get(r.game_id);
    if(!bundle) continue;
    try {
      const report=JSON.parse(r.payload_json);
      if(!report||typeof report!=="object"||Array.isArray(report)) throw new Error("Invalid report payload");
      const game=games.find(g=>g["Game ID"]===r.game_id);
      if(game?.["Fixture Revision"] && report.date===game.Date&&report.gameId===game["Game ID"]&&
         report.homeId===game["Home Team ID"]&&report.awayId===game["Away Team ID"]&&
         Date.parse(report.tipoff)!==Date.parse(game["Game Time"])) continue;
      bundle.reports.push(report);
    } catch { bundle.reportsUnavailable=true; }
  }
  return bundleMap;
}

function scoreCombined(f:SavedRollingForecast["forecast"], q:PaperQuote, quartet:TursoRow[], combined:NbaCombinedBundle) {
  const evidence = verifiedNbaCombinedInputs(f,q,combined);
  return nbaCombinedLineDecision(f,q,quartet,evidence??{rating:null,reportsPaired:false,availability:null});
}

async function rollingForecasts(date: string): Promise<StoredForecast[]> {
  try {
    const [rows] = await runTursoSql([`SELECT payload_json,saved_at FROM nba_rolling_forecasts WHERE date_key=${quoted(date)} ORDER BY saved_at DESC,record_id`]);
    return rows.flatMap(r=>{
      try { return [{raw:r.payload_json,savedAt:r.saved_at,forecast:JSON.parse(r.payload_json)}]; }
      catch { return []; }
    });
  } catch (error) {
    if (/no such table.*nba_rolling_forecasts/i.test(String(error))) return [];
    throw error;
  }
}

function readyScore(f:SavedRollingForecast["forecast"], q:PaperQuote, quartet:TursoRow[], combined:NbaCombinedBundle) {
  const evidence=verifiedNbaCombinedInputs(f,q,combined);
  if (!evidence?.reportsPaired || !evidence.availability || !evidence.rating) return null;
  const card=nbaCombinedLineDecision(f,q,quartet,evidence);
  return card?.combinedSpread?.state==="Invalid"?null:card;
}

// Early locking is optional, and only a fully ready current-policy receipt
// can freeze the market before the previous T−20 window.
export async function readyEarlyNbaReceipts(date:string,schedule:TursoRow[],finals:TursoRow[],now:number) {
  const ready=new Set<string>();
  if(process.env.VERCEL_ENV!=="production" || process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED==="0" || decisionForDate(date)!==nbaLineDecision) return ready;
  const due=schedule.filter(g=>g.Date===date && g.Status==="STATUS_SCHEDULED" && g.Completed==="FALSE" && nbaEarlyWindow(Date.parse(g["Game Time"]),now));
  if(!due.length) return ready;
  const saved=await rollingForecasts(date);
  const bundles=combinedActive(date)?await combinedBundles(date,due):null;
  for(const game of due) {
    const id=game["Game ID"];
    try {
      if(due.filter(g=>g["Game ID"]===id).length!==1) continue;
      const rows=finals.filter(r=>r["Game ID"]===id), quote=nbaPaperQuote(game,rows,now);
      if(!quote?.final || !nbaEarlyWindow(Date.parse(game["Game Time"]),Date.parse(quote.at))) continue;
      const f=saved.find(f=>validRollingForecast(f,game,Date.parse(quote.at)));
      if(!f) continue;
      const bundle=bundles?.get(id);
      const card=bundles?bundle&&readyScore(f.forecast,quote,rows,bundle):nbaLineDecision(f.forecast,quote,rows);
      if(card) ready.add(id);
    } catch(error) {console.warn("[NBA] isolated early receipt preflight",id,error);}
  }
  return ready;
}

function receiptSql(card: NbaPaperGrade, forecast: StoredForecast, quartet: TursoRow[], combined?: NbaCombinedBundle,recovery?:RecoveryMarketSource) {
  const {raw,...evidence} = forecast;
  const w = nbaPaperWindow(card.tipoff,Date.parse(card.quoteAt)), date = quoted(card.date), key = quoted(`${card.date}|nba|${card.gameId}`);
  const qtime = (n: number) => quoted(new Date(n).toISOString());
  const own = `sport='NBA' AND dataset='${dataset}'`;
  const snapshot = quartet.map(r=>quoted(canonicalRow(r))).join(",");
  const schedule = `EXISTS (SELECT 1 FROM dataset_rows WHERE sport='NBA' AND dataset='schedule' AND date_key=${date} AND game_key=${key}
    AND ${recovery ? "json_extract(payload_json,'$.Status') IN ('STATUS_SCHEDULED','STATUS_IN_PROGRESS','STATUS_HALFTIME','STATUS_END_PERIOD','STATUS_FINAL')" : "json_extract(payload_json,'$.Status')='STATUS_SCHEDULED' AND json_extract(payload_json,'$.Completed')='FALSE'"}
    AND julianday(json_extract(payload_json,'$."Game Time"'))=julianday(${quoted(card.tipoff)})
    AND json_extract(payload_json,'$."Away Team ID"')=${quoted(card.awayId)} AND json_extract(payload_json,'$."Home Team ID"')=${quoted(card.homeId)}
    AND json_extract(payload_json,'$."Away Team"')=${quoted(card.away)} AND json_extract(payload_json,'$."Home Team"')=${quoted(card.home)})`;
  return `INSERT INTO dataset_rows (sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)
    SELECT 'NBA','${dataset}',(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE ${own}),${date},${key},
    ${quoted(`${card.away} @ ${card.home}`)},'Published',${quoted(card.recordId)},'',
    ${quoted(JSON.stringify({card,forecast:evidence,quartet,...(combined?{combined}:{}),...(recovery?{recovery:{source:recovery}}:{})}))},'',${dbClock},${dbClock}
    WHERE ${recovery ? `${dbClock} > ${qtime(w.deadline)} AND ${dbClock} >= ${qtime(recoveryApproved)}` : `${dbClock} BETWEEN ${qtime(w.target)} AND ${qtime(w.deadline)}`} AND ${schedule}
    AND julianday(${dbClock})>=julianday(${quoted(card.quoteAt)})
    AND EXISTS (SELECT 1 FROM nba_rolling_forecasts WHERE record_id=${quoted(card.recordId)} AND date_key=${date}
      AND saved_at=${quoted(forecast.savedAt)} AND julianday(saved_at)<=julianday(${quoted(card.quoteAt)}) AND payload_json=${quoted(raw)})
    AND (SELECT COUNT(DISTINCT payload_json) FROM dataset_rows WHERE sport='NBA' AND dataset=${quoted(recovery ?? "public_split_snapshots")} AND date_key=${date}
      AND game_key=${key} AND payload_json IN (${snapshot}) ${recovery ? `AND julianday(imported_at)<julianday(${quoted(card.tipoff)}) AND julianday(imported_at)>=julianday(${quoted(card.quoteAt)})` : ""})=4
    AND NOT EXISTS (SELECT 1 FROM dataset_rows WHERE ${own} AND date_key=${date} AND game_key=${key} AND market='Published')`;
}

export async function advanceNbaPaperGrades(date: string, schedule: TursoRow[]) {
  if (process.env.VERCEL_ENV !== "production" || process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED === "0") return;
  const now = Date.now();
  const due = schedule.filter(g => {
    const w = nbaPaperWindow(g["Game Time"],now);
    return g.Date===date && ((g.Status==="STATUS_SCHEDULED" && g.Completed==="FALSE" && now>=w.target && now<=w.deadline) || (recoverable(date,g["Game Time"],now) && eligibleSchedule(g)));
  });
  if (!due.length) return;
  const recoveryDue=due.filter(g=>recoverable(date,g["Game Time"],now));
  const [saved,finals,latest,issued] = await Promise.all([rollingForecasts(date),readTursoDatasetByDateKeys("NBA","public_split_snapshots",[date]),
    recoveryDue.length?readTursoDatasetByDateKeys("NBA","weekly_market_trends",[date]):Promise.resolve([]),
    recoveryDue.length?runTursoSql([`SELECT game_key FROM dataset_rows WHERE sport='NBA' AND dataset='${dataset}' AND date_key=${quoted(date)} AND market='Published'`]).then(x=>x[0]):Promise.resolve([])]);
  const closed=new Set(issued.map(row=>row.game_key));
  if (!saved.length || (!finals.length&&!latest.length)) return;
  const isCombined=combinedActive(date);
  const bundles=isCombined?await combinedBundles(date,due):null;
  const statements:Array<{id:string;sql:string}>=[],deferredGameIds:string[]=[];
  for (const game of due) {
    const id = game["Game ID"];
    try {
      if (due.filter(g=>g["Game ID"]===id).length!==1 || closed.has(game["Game Key"])) continue;
      const recovering=recoverable(date,game["Game Time"],now);
      let quartet = finals.filter(row=>row["Game ID"]===id), quote = nbaPaperQuote(game,quartet,now);
      let source:RecoveryMarketSource|undefined=recovering?"public_split_snapshots":undefined;
      if(recovering&&!quote?.final){
        quartet=latest.filter(row=>row["Game ID"]===id);quote=nbaPaperQuote(game,quartet,now);source="weekly_market_trends";
      }
      if (!quote || (!quote.final&&!source)) continue;
      const forecast = saved.find(f=>validRollingForecast(f,game,Date.parse(quote.at)));
      if (!forecast) continue;
      const combined=bundles?.get(id);
      const early=nbaEarlyWindow(Date.parse(game["Game Time"]),Date.parse(quote.at));
      if(early && decisionForDate(date)!==nbaLineDecision) continue;
      const card = combined ? (early?readyScore(forecast.forecast,quote,quartet,combined):scoreCombined(forecast.forecast,quote,quartet,combined))
        : decisionForDate(date)(forecast.forecast, quote, quartet);
      if (card) statements.push({id,sql:receiptSql(card, forecast, quartet, combined,source)});
    } catch(error) {
      deferredGameIds.push(id);console.warn("[NBA v2] grade input rejected",id,error);
    }
  }
  // Each receipt is independently atomic; one exact game's failure cannot
  // roll back another valid in-window publication. SQL still enforces the
  // original DB-side time, identity and frozen quartet witnesses.
  for(const {id,sql} of statements) {
    try { await runTursoAtomicSql([sql],AbortSignal.timeout(5000)); }
    catch(error) {deferredGameIds.push(id);console.warn("[NBA v2] grade publication deferred",id,error);}
  }
  return {attempted:statements.length,deferredGameIds};
}

function issuedCard(raw: string, publishedAt: string, games: TursoRow[], now: number) {
  try {
    const {card,forecast,quartet,combined,recovery}: DecisionEvidence = JSON.parse(raw);
    const matched = games.filter(g=>rollingGameMatches(forecast.forecast,g));
    if (matched.length!==1) return;
    const game = matched[0], stamp = Date.parse(publishedAt), w = nbaPaperWindow(card.tipoff,Date.parse(card.quoteAt));
    const quote = nbaPaperQuote(game,quartet,stamp);
    const restored = !!recovery && recoverable(card.date,card.tipoff,stamp) && eligibleSchedule(game)
      && ["public_split_snapshots","weekly_market_trends"].includes(recovery.source)
      && (recovery.source==="weekly_market_trends" || quote?.final===true);
    if (!quote || !((quote.final && stamp>=w.target && stamp<=w.deadline) || restored) || stamp>now
      || !validRollingForecast(forecast,game,Date.parse(quote.at))
      || (card.policy !== NBA_PAPER_POLICY && card.policy !== NBA_LINE_POLICY && card.policy !== NBA_COMBINED_SPREAD_POLICY)) return;
    const early=nbaEarlyWindow(Date.parse(game["Game Time"]),Date.parse(quote.at));
    if(early && card.policy===NBA_PAPER_POLICY) return;
    const score = card.policy === NBA_LINE_POLICY ? nbaLineDecision : nbaPaperDecision;
    const reproduced = card.policy===NBA_COMBINED_SPREAD_POLICY
      ? combined&&(early?readyScore(forecast.forecast,quote,quartet,combined):scoreCombined(forecast.forecast,quote,quartet,combined)) : score(forecast.forecast, quote, quartet);
    if (JSON.stringify(reproduced) !== JSON.stringify(card)) return;
    return {card:{...card,publishedAt,...(restored?{recoveredPregame:true as const}: {})},forecast:forecast.forecast,quote:restored?{...quote,final:true}:quote,combined};
  } catch { return; }
}

export async function readNbaPaperSlate(date: string, games: TursoRow[], splits: TursoRow[], now = Date.now()) {
  const [[issued],saved] = await Promise.all([
    runTursoSql([`SELECT payload_json,imported_at FROM dataset_rows WHERE sport='NBA' AND dataset='${dataset}'
      AND date_key=${quoted(date)} AND market='Published' ORDER BY snapshot_time,game_key`]), rollingForecasts(date),
  ]);
  const bundles=combinedActive(date)?await combinedBundles(date,games.filter(g=>g.Status==="STATUS_SCHEDULED"&&g.Completed==="FALSE")):null;
  const finals: PublishedNbaPaperGrade[] = [], pending: Array<NbaPaperGrade & {expiresAt:number}> = [];
  const forecasts: (ReturnType<typeof projectRollingNba> & {spreadPreview?: CombinedMarginPreview})[] = [];
  const preview = (f:SavedRollingForecast["forecast"], q:PaperQuote, card:NbaPaperGrade | undefined, bundle:NbaCombinedBundle | undefined) => {
    if (card?.policy!==NBA_COMBINED_SPREAD_POLICY || card.combinedSpread?.state!=="Pass"
      || card.combinedSpread.reason!=="Pass" || !bundle) return undefined;
    try {
      const evidence=verifiedNbaCombinedInputs(f,q,bundle);
      if (!evidence?.rating || Math.min(evidence.rating.homeGames,evidence.rating.awayGames)<5) return undefined;
      return combinedMarginPreview(evidence.rating.margin,q.homeSpread,q.at) ?? undefined;
    } catch {return undefined;}
  };
  const posted = issued.flatMap(row=>{ const found=issuedCard(row.payload_json,row.imported_at,games,now); return found ? [found] : []; });
  const group = new Map<string,TursoRow[]>();
  for (const row of splits) {
    const id = row["Game ID"];
    if (!group.has(id)) group.set(id,[]);
    group.get(id)!.push(row);
  }
  for (const game of games) {
    const id = game["Game ID"];
    try {
      const frozen = posted.filter(p=>p.card.gameId===id);
      if (games.filter(g=>g["Game ID"]===id).length!==1 || frozen.length>1) continue;
      if (frozen.length) {
        const p = frozen[0];
        const view = projectRollingNba(p.forecast,game,p.quote,p.card,now);
        if (p.card.markets.length) {
          const outcomes = (p.card.policy === NBA_LINE_POLICY || p.card.policy === NBA_COMBINED_SPREAD_POLICY) && "spreadResult" in view && typeof view.spreadResult === "string" && "totalResult" in view && typeof view.totalResult === "string"
            ? {Spread: view.spreadResult, Total: view.totalResult} : undefined;
          finals.push(outcomes ? {...p.card, outcomes} : p.card);
        }
        const spreadPreview=preview(p.forecast,p.quote,p.card,p.combined);
        forecasts.push({...view,...(spreadPreview?{spreadPreview}:{})});
        continue;
      }
      const quote: PaperQuote | null = nbaPaperQuote(game,group.get(id) || [],now);
      const cutoff = quote?.final ? Date.parse(quote.at) : now;
      const row = saved.find(f=>validRollingForecast(f,game,cutoff));
      if (!row) continue;
      const tip = Date.parse(game["Game Time"]), w = nbaPaperWindow(game["Game Time"]);
      let candidate: NbaPaperGrade | undefined;
      let lineModelExpiresAt: number | undefined;
      if (process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED !== "0" && quote && game.Status==="STATUS_SCHEDULED" && game.Completed==="FALSE"
        && validRollingForecast(row,game,Date.parse(quote.at))) {
        const expiresAt = quote.final ? w.deadline : Math.min(w.deadline,pendingGradeExpiry(tip,Date.parse(quote.at)));
        if (now<expiresAt) {
          const quartet=group.get(id) || [], combined=bundles?.get(id);
          const early=quote.final&&nbaEarlyWindow(tip,Date.parse(quote.at));
          const card = early&&decisionForDate(date)!==nbaLineDecision?null:combined ? (early?readyScore(row.forecast,quote,quartet,combined):scoreCombined(row.forecast,quote,quartet,combined)) : decisionForDate(date)(row.forecast, quote, quartet);
          if (card) {
            candidate = card;
            if (card.lineModel) lineModelExpiresAt = expiresAt;
            if (card.markets.length) pending.push({...card,expiresAt});
          }
        }
      }
      const spreadPreview=quote&&preview(row.forecast,quote,candidate,bundles?.get(id));
      forecasts.push({...projectRollingNba(row.forecast,game,quote,candidate,now),...(spreadPreview?{spreadPreview}:{}),
        ...(lineModelExpiresAt === undefined ? {} : {lineModelExpiresAt})});
    } catch(error) {console.warn("[NBA v2] isolated forecast read",id,error);}
  }
  return {forecasts,pending,finals, progressiveActive: process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED !== "0" && decisionForDate(date) === nbaLineDecision};
}

// Read-only Records archive. Reuse the canonical issued-card verifier, never
// infer a grade from a reconstructed forecast, current preview or old policy.
export async function readNbaProgressiveRecords(date: string, now = Date.now()) {
  const [issued] = await runTursoSql([`SELECT p.payload_json,p.imported_at,p.date_key,p.game_key
    FROM dataset_rows p WHERE p.sport='NBA' AND p.dataset='${dataset}' AND p.market='Published'
    AND p.date_key BETWEEN '2026-12-14' AND ${quoted(date)}
    AND json_extract(p.payload_json,'$.card.policy') IN ('${NBA_LINE_POLICY}','${NBA_COMBINED_SPREAD_POLICY}') ORDER BY p.date_key,p.game_key`]);
  const days = [...new Set(issued.map(row=>row.date_key))].filter(day=>/^20\d{2}-\d{2}-\d{2}$/.test(day));
  const games = await readTursoDatasetByDateKeys("NBA","schedule",days);
  const byKey = new Map<string,TursoRow[]>();
  const counts = new Map<string,number>();
  for (const game of games) {
    const key = game["Game Key"];
    byKey.set(key,[...(byKey.get(key) ?? []),game]);
  }
  for (const row of issued) counts.set(row.game_key,(counts.get(row.game_key) ?? 0)+1);
  return issued.flatMap(row=>{
    if (counts.get(row.game_key)!==1) return [];
    const candidates=byKey.get(row.game_key) ?? [];
    const saved=issuedCard(row.payload_json,row.imported_at,candidates,now);
    if (!saved || (saved.card.policy!==NBA_LINE_POLICY&&saved.card.policy!==NBA_COMBINED_SPREAD_POLICY) || saved.card.date!==row.date_key ||
      row.game_key!==`${saved.card.date}|nba|${saved.card.gameId}`) return [];
    const game=candidates.find(g=>rollingGameMatches(saved.forecast,g));
    if (!game) return [];
    const view=projectRollingNba(saved.forecast,game,saved.quote,saved.card,now);
    return saved.card.markets.flatMap(m=>{
      const result=m.market==="Spread" ? ("spreadResult" in view ? view.spreadResult : undefined)
        : ("totalResult" in view ? view.totalResult : undefined);
      if (result !== undefined && (typeof result !== "string" || !["WIN","LOSS","PUSH","PENDING"].includes(result.toUpperCase()))) return [];
      return [{id:`${row.game_key}|${m.market}`,date:saved.card.date,game:`${saved.card.away} @ ${saved.card.home}`,
        selection:m.pick,market:m.market,grade:m.grade,result:result ?? "Pending",...(saved.card.recoveredPregame?{recoveredPregame:true,publishedAt:saved.card.publishedAt}: {})}];
    });
  });
}
