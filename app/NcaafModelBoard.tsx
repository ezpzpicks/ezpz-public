import { finalCaptureInWindow } from "../lib/pregameFinalWindow";
import { useNcaafScoreboardLines } from "./useNcaafScoreboardLines";
import { ncaafDisplayLine,ncaafLineAge,ncaafLineMarket,type NcaafLine } from "../lib/ncaafScoreboardView";
import NcaafProgressiveCard, { progressiveRow, checkedSpread } from "./NcaafProgressiveCard";
import { eligibleDay } from "../lib/ncaafProgressive";
import NflAstraCard from "./NflAstraCard";
import { projectionGradeDecision,projectionMarketBadge,type GradeSources,type GradeBadge } from "../lib/projectionGradeBadge";
import ProjectionGradeBadge from "./ProjectionGradeBadge";
import { usePendingGradeClock } from "./usePendingGradeClock";
import { useNflGradeDecisions } from "./useNflGradeDecisions";
import { missingPregameAdjustment, pregameAdjustmentLabel } from "../lib/completedProjectionDisplay";
import { footballProjectionDisplay } from "../lib/footballProjectionDisplay";
import { NCAAF_STANDALONE_MODEL, NCAAF_STANDALONE_TRACKING_MODEL, ncaafPaperOutcome } from "../lib/ncaafStandalone";
import { useSlateDisplayFinals } from "./SlateDisplayFinals";
import { displayFinalForRow, type SlateDisplayFinal } from "../lib/slateDisplayFinals";
import CompactMatchup, { savedNumber } from "./CompactMatchup";
import { MatchupWithLogos, SelectionWithTeamLogo, TeamLogoName } from "./TeamLogoName";
import FootballModelFormBadges from "./FootballModelFormBadges";
import NcaafModelDetails from "./NcaafModelDetails";
import { ncaafMatchupContext, NCAAF_PROJECTION_MODEL, type NcaafMatchupContext } from "../lib/ncaafMatchupFactors";
import { modelFactorLabel } from "../lib/modelFactorLabels";
import { marketProjectionPending, projectionAdjustments, trackingModelVersion } from "../lib/marketProjectionPolicy";
import ProjectionAdjustment from "./ProjectionAdjustment";
import { selectedSpreadSide } from "../lib/selectionSide";

type Row = Record<string, string>;
type Play = { playType?: string; play?: string; role?: string; marketOdds?: string; oddsLine?: string;
  score?: string | number; gradingPolicyVersion?: string };
type Group = { game: string; time: string; row: Row | null; plays: Play[] };
type Market = "Spread" | "Total";
type Sport = "NFL" | "NCAAF";
const usesProgressiveSlate = (sport: Sport, date?: string) => sport === "NCAAF"
  && !!date && /^\d{4}-\d{2}-\d{2}$/.test(date) && eligibleDay(date);
const numeric = (value: unknown) => {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(value); return Number.isFinite(n) ? n : null;
};
const decimal = (value: unknown) => numeric(value)?.toFixed(1) ?? "—";
const signed = (value: unknown) => {
  const n = numeric(value); return n == null ? "—" : `${n > 0 ? "+" : ""}${Number(n.toFixed(1))}`;
};
const gradeLabel = (value: unknown) => String(value || "").match(/^([AB])(?:\s|$)/)?.[1] || "Research";
const marketOf = (play: Play): Market | null => /total/i.test(`${play.role} ${play.playType}`) ? "Total"
  : /spread/i.test(`${play.role} ${play.playType}`) ? "Spread" : null;
function time(value: string) {
  if (!value) return "Time unavailable";
  if (/(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)))
    return new Date(value).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) + " ET";
  return /\bET$/i.test(value) ? value : `${value} ET`;
}
function teams(row: Row, game: string) {
  const pair = game.split(/\s+(?:@|at|vs\.?)\s+/i);
  return { away: row["Away Team"] || pair[0] || "Away", home: row["Home Team"] || pair[1] || "Home" };
}
function status(row: Row) {
  if (/^(true|1|yes)$/i.test(row.Completed || "") || /FINAL/i.test(row.Status || "")) return "Final";
  if (/IN_PROGRESS/i.test(row.Status || "")) return "In progress";
  return "";
}
function Score({ row, game, actual = false, final }: { row: Row; game: string; actual?: boolean; final?: SlateDisplayFinal }) {
  const pair = final ? {away:final.awayTeam,home:final.homeTeam} : teams(row, game);
  const adjustment = actual ? null : projectionAdjustments(row);
  const away = actual ? final?.awayScore ?? numeric(row["Away Score"]) ?? numeric(row["Actual Away"]) : numeric(row["Projected Away"]);
  const home = actual ? final?.homeScore ?? numeric(row["Home Score"]) ?? numeric(row["Actual Home"]) : numeric(row["Projected Home"]);
  if (actual && (away == null || home == null)) return null;
  return <div className={`nbaScoreBlock ${actual && (final || status(row) === "Final") ? "actualFinalScore" : ""}`}><p className="nbaSmall">{actual ? final || status(row) === "Final" ? "Final score" : "Current score" : "Projected score"}</p>
    <div className="nbaScore"><div><span>{pair.away}</span><strong>{away == null ? "—" : actual ? String(away) : away.toFixed(1)}<ProjectionAdjustment points={adjustment?.awayScore} label={`${pair.away} score`} /></strong></div>
      <div><span>{pair.home}</span><strong>{home == null ? "—" : actual ? String(home) : home.toFixed(1)}<ProjectionAdjustment points={adjustment?.homeScore} label={`${pair.home} score`} /></strong></div></div>
  </div>;
}
function MatchupGrade({ context, market, row }: { context: NcaafMatchupContext; market: Market; row: Row }) {
  const { factors } = context;
  return <div className="ncaamGradeDetails">
    <details><summary>{market === "Spread" ? "Projection, offense, defense & tempo" : "Offense, defense & tempo factors"}</summary>
      {market === "Spread" ? <p className="nbaSmall">Projected home margin {signed(row["Projected Margin"])} · Cover edge {decimal(row["Spread Edge"])} points.</p> : null}
      {([factors.away, factors.home]).map(team => <section key={team.team}><h5>{team.team}</h5>
        <dl className="nbaMetrics">{(["offense", "defense", "tempo"] as const).map(metric => {
          const z = (team[metric] - factors.national[metric].mean) / factors.national[metric].sd;
          const label = modelFactorLabel(z, metric);
          return <div key={metric}><dt>{metric === "tempo" ? "Tempo" : `Adjusted ${metric}`}</dt><dd>{label}</dd></div>;
        })}</dl>
      </section>)}
    </details>
  </div>;
}
function ForecastCard({ group, sport, qualifiedOnly = false, tracker, today, gradeSources, now, scoreboard }: { scoreboard?:NcaafLine; gradeSources?:GradeSources; now:number; group: Group; sport: Sport; qualifiedOnly?: boolean; tracker: Row[]; today?: string }) {
  const saved = group.row || {};
  const finals = useSlateDisplayFinals();
  const final = sport === "NFL" ? displayFinalForRow(finals, saved) : undefined;
  const gameStatus = final ? "Final" : status(saved);
  const historical = !qualifiedOnly && gameStatus === "Final";
  let source=saved;
  if (historical && saved["Completed Projection JSON"]) {
    try { source={...saved,...JSON.parse(saved["Completed Projection JSON"])}; } catch { /* Missing capture. */ }
  }
  const displayed = qualifiedOnly ? saved : footballProjectionDisplay(source, sport);
  const tracking = displayed !== source ? JSON.parse(displayed["Market Tracking JSON"]) : null;
  const tip = Number(String(tracking?.baseline_forecast_record_id).split("|")[4]);
  const verified = tracking && typeof tracking.final_pregame === "boolean"
    && (!tracking.final_pregame || (finalCaptureInWindow(tip, Date.parse(tracking?.decision_as_of))));
  const archivedLabel = historical ? verified ? pregameAdjustmentLabel(tracking.final_pregame,tracking.published_at)
    : missingPregameAdjustment : undefined;
  const row = displayed, pair = teams(row, group.game);
  const historyLabel = archivedLabel;
  const hideOverlay = historical && Boolean(source["Market Tracking JSON"]) && !verified;
  const standalone = sport === "NCAAF" && (row["Projection Engine"] === NCAAF_STANDALONE_MODEL
    || row["Model Version"] === NCAAF_STANDALONE_TRACKING_MODEL);
  const preview = sport === "NCAAF" && row["Build Phase"] === "preview";
  const pending = preview || marketProjectionPending(row), adjustments = projectionAdjustments(row);
  const hasForecast = !hideOverlay && numeric(row["Projected Away"]) != null && numeric(row["Projected Home"]) != null;
  const context = pending || sport !== "NCAAF" ? null : ncaafMatchupContext(row);
  const matchupDriven = sport === "NCAAF" && row["Projection Engine"] === NCAAF_PROJECTION_MODEL;
  const eventDate=row.Date||row["Game Date"];
  const showLegacyGrade = !usesProgressiveSlate(sport, eventDate || today);
  const nflReceipt=sport==="NFL" && gradeSources && today===eventDate && source!==row && hasForecast
    && saved["Game ID"]===row["Game ID"] && saved["Away Team"]===pair.away && saved["Home Team"]===pair.home
    ? projectionGradeDecision({sport,id:row["Game ID"],date:eventDate,away:pair.away,home:pair.home,
      tip,
      scheduled:!gameStatus && row.Completed==="FALSE" && !/postpon|cancel|delay|suspend/i.test(row.Status||"")},gradeSources,now)
    : undefined;
  const markets = (["Spread", "Total"] as const).flatMap(name => {
    const plays=group.plays.filter(candidate=>marketOf(candidate)===name);
    const play=plays[0];
    if (qualifiedOnly && !play) return [];
    const margin = numeric(row["Projected Margin"]);
    const selection = qualifiedOnly ? play?.play || row[`${name} Pick`] : row[`${name} Pick`];
    const awaySpread = selectedSpreadSide(sport, selection, pair.away, pair.home,
      margin, numeric(row["Market Home Spread"])) === "away";
    const spreadSign = awaySpread ? -1 : 1;
    const paper = showLegacyGrade && standalone && !qualifiedOnly && verified && (tracking.final_pregame || (!gameStatus && now < tip))
      ? tracking.paper_grades?.[name] : undefined;
    const paperGrade = paper ? paper.status === "pending" ? "Paper B · Pending" : "Paper B" : undefined;
    const result = !showLegacyGrade ? undefined : paper ? historical ? ncaafPaperOutcome(name, paper, row["Away Score"] || row["Actual Away"],
      row["Home Score"] || row["Actual Home"]) : undefined
      : tracker.find(record => record["Game ID"] && record["Game ID"] === row["Game ID"]
      && record["Bet Type"] === name && record.Selection === selection)?.Result;
    const savedGrade = name === "Spread" ? context?.spread : context?.total;
    const homeLine=numeric(row["Market Home Spread"]);
    const line=name==="Total" ? numeric(row["Market Total"]) : homeLine===null ? null : spreadSign*homeLine;
    let badge:GradeBadge|undefined;
    if (sport==="NFL") badge=projectionMarketBadge(nflReceipt,name,selection,line,sport);
    if (sport==="NCAAF" && showLegacyGrade && !qualifiedOnly && !pending && hasForecast && row["Game ID"] && eventDate===today && plays.length===1 && play && line!==null) {
      const tier=row[`${name} Grade`]?.match(/^([AB]) (Spread|Total)$/);
      const receipts=tracker.filter(r=>r.Date===eventDate && r["Game ID"]===row["Game ID"] && r["Bet Type"]===name);
      const shown=selection?.match(/^(.+?)\s([+-]?\d+(?:\.\d+)?)$/);
      const side=shown?.[1];
      const sameSide=name==="Spread" ? side===(awaySpread?pair.away:pair.home) : side==="Over" || side==="Under";
      if (tier && tier[2]===name && play.playType===tier[0] && play.play===selection && sameSide && shown && Number(shown[2])===line
        && savedGrade?.eligible!==false && receipts.length===1 && receipts[0].Selection===selection
        && receipts[0].Grade===play.playType) badge={grade:tier[1] as "A"|"B",pending:false};
    }
    return [{ name, play, selection, badge, result, paperGrade, grade: pending ? "Ungraded" : gradeLabel(qualifiedOnly ? play?.playType
        : savedGrade?.grading_basis === "market_point_edge" ? savedGrade.edge_grade : row[`${name} Grade`]),
      held: savedGrade?.grading_basis === "market_point_edge" && savedGrade.eligible === false,
      model: name === "Spread" ? margin == null ? "—" : signed(-spreadSign * margin) : decimal(row["Projected Total"]),
      line: name === "Spread" ? numeric(row["Market Home Spread"]) == null ? "—" : signed(spreadSign * Number(row["Market Home Spread"])) : decimal(row["Market Total"]),
      spreadTeam: awaySpread ? pair.away : pair.home,
      adjustment: name === "Spread" ? awaySpread ? adjustments?.awaySpread : adjustments?.homeSpread : adjustments?.total,
      edge: numeric(row[`${name} Edge`]), odds: row[`${name} Odds`] || play?.marketOdds || play?.oddsLine || "",
    probability: !showLegacyGrade || pending || standalone ? null : numeric(row[`${name} Probability`]) ?? numeric(play?.score) }];
  });
  const fallback = (name:Market) => {
    const quote=name==="Spread" ? scoreboard?.spread : scoreboard?.total;
    if(quote===undefined) return;
    return ncaafLineMarket(name,quote,pair.away,pair.home,
      hasForecast ? numeric(row["Projected Away"]) : null,hasForecast ? numeric(row["Projected Home"]) : null);
  };
  const fallbackSection = (market:NonNullable<ReturnType<typeof fallback>>) => <section className="nbaMarketCard" key={market.name} aria-label={market.name+" projection"}>
    <div className="nbaMarketHeading"><h4>{market.name}</h4></div>
    <strong className="nbaSelection">{market.selection}</strong>
    {market.detail && <p className="nbaSmall">{market.detail}</p>}
  </section>;
  const marketNames=["Spread","Total"] as const;
  const noForecastMarkets=scoreboard && !hasForecast ? marketNames.flatMap(name=>{
    const backup=fallback(name);
    if(backup) return [backup];
    const line=name==="Spread" ? numeric(row["Market Home Spread"] || row["Home Spread"]) : numeric(row["Market Total"] || row.Total);
    return line===null || (name==="Total" && line<=0) ? [] : [ncaafLineMarket(name,line,pair.away,pair.home,null,null)];
  }) : [];
  const card = <article className="nbaCard" data-game-id={row["Game ID"] || group.game}>
    <h3><MatchupWithLogos sport={sport} game={`${pair.away} @ ${pair.home}`} /></h3>
    <p className="nbaMeta"><time>{time(group.time)}</time>{gameStatus ? <span className="gameStatus" data-status={gameStatus}>{gameStatus}</span> : null}</p>
    {historyLabel && <p className="nbaSmall">{historyLabel}</p>}
    {hasForecast || qualifiedOnly ? <>
      {row["Projection Engine"] === "legacy_fallback" ? <p className="nbaSmall">Matchup inputs unavailable</p> : null}
      {row["Projection Status"] === "Standalone inputs unavailable; SP+ fallback" ? <p className="nbaSmall">SP+ fallback projection</p> : null}
      {preview ? <p className="nbaSmall">Morning preview · Awaiting the pregame projection save.</p> : null}
      <Score row={row} game={group.game} />
      <div className="nbaMarkets">{markets.map(market => { const backup=fallback(market.name); return backup ? fallbackSection(backup) : <section className="nbaMarketCard" key={market.name} aria-label={`${market.name} forecast`}>
        <div className="nbaMarketHeading"><h4>{market.name}</h4>{showLegacyGrade && !market.badge && <span className="nbaGrade" data-grade={market.paperGrade ? "B" : market.grade}>{market.paperGrade || (pending ? "Ungraded" : `Grade ${market.grade}`)}</span>}</div>
        {showLegacyGrade && market.held && market.grade !== "Research" ? <p className="nbaSmall">Projection only · Saved eligibility or price check did not qualify.</p> : null}
        <strong className="nbaSelection"><SelectionWithTeamLogo sport={sport} selection={market.selection || "No market line"} game={group.game} /><ProjectionGradeBadge badge={market.badge} /></strong>
        <dl className="nbaMetrics"><div><dt>{market.name === "Spread" ? "Model spread" : "Model total"}</dt><dd title={market.name === "Spread" ? market.spreadTeam : undefined}>{market.model}
          <ProjectionAdjustment points={market.adjustment} label={market.name === "Spread" ? `${market.spreadTeam} strength` : "total"} /></dd></div>
          <div><dt>{market.name === "Spread" ? "Market spread" : "Market total"}</dt><dd>{market.line}</dd></div>
          <div><dt>Edge</dt><dd>{market.edge == null ? "—" : `${Math.abs(market.edge).toFixed(1)} pts`}</dd></div></dl>
        {market.odds || market.probability != null ? <p className="nbaSmall">{market.odds ? `Odds ${market.odds}` : ""}{market.odds && market.probability != null ? " · " : ""}{market.probability != null ? `${matchupDriven ? "Uncalibrated simulation" : "Model probability"} ${(Math.abs(market.probability) <= 1 ? market.probability * 100 : market.probability).toFixed(1)}%` : ""}</p> : null}
        {context && showLegacyGrade ? <MatchupGrade context={context} market={market.name} row={row} /> : null}
        {qualifiedOnly && market.play ? <FootballModelFormBadges rows={tracker.filter(record => !market.play?.gradingPolicyVersion || record["Grading Policy Version"] === market.play.gradingPolicyVersion)}
          today={today} grade={market.play.playType} market={market.name} selection={market.selection} /> : null}
        {market.result ? <p className="nbaSmall">Result: <strong>{market.result}</strong></p> : null}
      </section>; })}</div>
      {sport === "NCAAF" && !standalone ? <NcaafModelDetails row={row} showGrade={showLegacyGrade} /> : null}
      {sport === "NFL" && row.Reliability ? <details className="forecastDetails"><summary>Model details</summary><p className="nbaSmall">Reliability {row.Reliability}</p></details> : null}
    </> : <>
      <p className="nbaNotice">No saved model forecast for this matchup.</p>
      {noForecastMarkets.length ? <div className="nbaMarkets">{noForecastMarkets.map(fallbackSection)}</div> : <dl className="nbaMarketQuotes"><div><dt>Market home spread · {pair.home}</dt><dd>{signed(row["Market Home Spread"] || row["Home Spread"])}</dd></div>
        <div><dt>Market total</dt><dd>{decimal(row["Market Total"] || row.Total)}</dd></div></dl>}
    </>}
    <Score row={row} game={group.game} actual final={final} />
    {context ? <p className="nbaSmall">SP+ inputs captured {time(context.factors.observed_at)}</p> : null}
  </article>;
  return <CompactMatchup astra={sport==="NFL" && !qualifiedOnly && row.Date >= "2026-12-13"} historyLabel={historyLabel} id={row["Game ID"] || group.game} sport={sport} away={pair.away} home={pair.home} awayScore={hideOverlay ? null : savedNumber(row["Projected Away"])} homeScore={hideOverlay ? null : savedNumber(row["Projected Home"])} awayAdjustment={hideOverlay ? undefined : adjustments?.awayScore} homeAdjustment={hideOverlay ? undefined : adjustments?.homeScore}
    time={time(group.time)} status={gameStatus || (scoreboard && !hasForecast ? "Projection only" : hasForecast ? "Preview" : "Pending")}
    markets={hasForecast || qualifiedOnly ? markets.map(market => fallback(market.name) ?? ({name:market.name, badge:market.badge, selection:market.selection || "No market line",
      ...(!qualifiedOnly && (standalone || row["Model Version"]===trackingModelVersion(sport,true)) ? {projection:market.model,adjustment:market.adjustment} : {}),
      detail:market.edge == null ? "Edge unavailable" : `${Math.abs(market.edge).toFixed(1)} pt edge`,
      grade:market.paperGrade || (qualifiedOnly ? pending ? "Ungraded" : `Grade ${market.grade}` : undefined), result:market.result})) : noForecastMarkets}
    finalScore={final ? {away:final.awayScore,home:final.homeScore,awayTeam:final.awayTeam,homeTeam:final.homeTeam} : gameStatus === "Final" ? {away:row["Away Score"] || row["Actual Away"] || "—", home:row["Home Score"] || row["Actual Home"] || "—"} : undefined}
    returnLabel={qualifiedOnly ? "Back to Model Plays" : "Back to slate"}>{card}</CompactMatchup>;
}

/** Active-era projections never show native/legacy scores when the progressive receipt is unavailable. */
function NcaafAwaitingProjection({ row, game, gameTime, scoreboard, unique, today, allowSaved }: {
  row: Row; game: string; gameTime: string; scoreboard?: NcaafLine; unique: boolean; today?: string; allowSaved: boolean;
}) {
  const pair = teams(row, game), gameStatus = status(row);
  const finalAway = numeric(row["Away Score"]) ?? numeric(row["Actual Away"]);
  const finalHome = numeric(row["Home Score"]) ?? numeric(row["Actual Home"]);
  const hasFinal = gameStatus === "Final" && finalAway !== null && finalHome !== null;
  const exactRow = unique && (row.Date || row["Game Date"]) === today &&
    !/delay|cancel|postpon|suspend/i.test(row.Status || "");
  const markets = (["Spread","Total"] as const).flatMap(name => {
    const quote = name === "Spread" ? scoreboard?.spread : scoreboard?.total;
    const saved = exactRow && allowSaved ? numeric(name === "Spread" ? row["Market Home Spread"] || row["Home Spread"] : row["Market Total"] || row.Total) : null;
    const marketLine = quote ?? saved;
    if (marketLine === null || !Number.isFinite(marketLine) || (name === "Total" && marketLine <= 0)) return [];
    return [{...ncaafLineMarket(name,marketLine,pair.away,pair.home,null,null), saved:quote === undefined}];
  });
  return <article className="nflAstra astraSlateTile" data-game-id={row["Game ID"] || game} data-primary={false} aria-label={pair.away+" at "+pair.home}>
    <div className="nflAstraMeta"><span>{time(gameTime)}</span><span>{gameStatus || "Awaiting inputs"}</span></div>
    <div className="nflAstraScore"><span>Matchup</span><span>Projected</span>{hasFinal && <span>Final</span>}</div>
    {([pair.away,pair.home]).map((team,i)=><div key={team} className="nflAstraScore">
      <TeamLogoName sport="NCAAF" team={team} compact/><strong>—</strong>{hasFinal && <strong>{i ? finalHome : finalAway}</strong>}
    </div>)}
    <p role="status">{gameStatus ? "No verified pregame projection" : "Waiting for verified NCAAF inputs"}</p>
    {markets.length ? <div className="nflAstraMarkets">{markets.map(m=><section key={m.name} aria-label={m.name+" projection"}>
      <div className="nflAstraLabel">{m.name}</div><strong>{m.selection}</strong>
      <div>{m.saved ? "Last saved market line" : "Market line only"}</div>
    </section>)}</div> : null}
  </article>;
}

export default function NcaafModelBoard({ sport = "NCAAF", fullSlate, rows, groups, tracker = [], today, boardStale }: { boardStale?:boolean;
  sport?: Sport; fullSlate: boolean; rows: Row[]; groups: Group[]; tracker?: Row[]; today?: string;
}) {
  const {view,error}=useNflGradeDecisions(fullSlate && sport==="NFL" ? today : undefined);
  const pending=view?.enabled && !boardStale ? view.pendingAdjustedGrades : undefined;
  const scoreboardLines=useNcaafScoreboardLines(fullSlate && sport==="NCAAF" ? today : undefined);
  const lineRows = new Map(rows.flatMap(r => {
    const row = sport === "NCAAF" && progressiveRow(r);
    if (!row) return [];
    const unique = rows.filter(x => x["Game ID"] === r["Game ID"]).length === 1;
    return [[r, {row, decision:checkedSpread(row,today,unique)}] as const];
  }));
  const expiry = [...lineRows.values()].flatMap(({decision:d}) => d && (d.p.status === "pending" || d.p.totalGrade?.status === "pending")
    ? [{expiresAt:Math.min(d.tip-900000, Date.parse(d.info.decision_as_of)+5400000)}] : []);
  const now=usePendingGradeClock([
    ...(pending || []), ...(view?.enabled && !boardStale ? view.displayPendingPreviews || [] : []), ...(view?.displaySavedProjections || []), ...expiry,
    ...scoreboardLines.map(line => ({expiresAt:Math.min(line.tip,line.observed+ncaafLineAge)})),
  ]);
  const graded = [...lineRows.entries()].flatMap(([row,{decision}]) => (decision?.p.status === "locked" || decision?.p.totalGrade?.status === "locked")
    ? [{row,game:row.Game,time:row["Game Time"] || row.Time || "",plays:[]}] : []);
  const progressiveSlate = usesProgressiveSlate(sport, today);
  const cards = fullSlate ? rows.map(row => {
    const linked=groups.filter(g=>g.row===row);
    return {row,game:row.Game || `${row["Away Team"]} @ ${row["Home Team"]}`,
      time:row["Game Time"] || row.Time || row["Start Time"] || row["Game Time ET"] || "",
      plays:sport==="NCAAF" && !boardStale && rows.filter(r=>r["Game ID"]===row["Game ID"]).length===1 && linked.length===1 ? linked[0].plays : []};
  }) : progressiveSlate ? graded : lineRows.size ? [...graded,...groups.filter(g=>!g.row || !lineRows.has(g.row))] : groups;
  const completed = cards.filter(group => status(group.row || {}) === "Final");
  const activeCards = cards.filter(group => status(group.row || {}) !== "Final")
    .sort((a, b) => Number(status(b.row || {}) === "In progress") - Number(status(a.row || {}) === "In progress"));
  const card = (group: Group) => {
    const line = group.row && lineRows.get(group.row);
    if (line?.decision) return <NcaafProgressiveCard key={line.row["Game ID"]} row={line.row} decision={line.decision}
      time={time(group.time)} status={status(line.row)} now={now} stale={!!boardStale} grades={!fullSlate}/>;
    // NFL projections are Astra-only, even when the dated receipt is absent,
    // stale, legacy, or conflicting. Never fall through to native forecast rows.
    if(fullSlate && sport==="NFL" && group.row) {
      const row=group.row;
      const unique=rows.filter(r=>r["Game ID"]===row["Game ID"]).length===1;
      return <NflAstraCard key={row["Game ID"]||group.game} row={row} time={time(group.time)}
        status={status(row)} view={view} error={error} now={now} stale={!!boardStale} unique={unique}/>;
    }
    // NCAAF progressive-era cards are equally strict. Historical pre-cutover
    // slates retain their original native display; verified progressive cards
    // above are unchanged, including pending/locked and completed receipts.
    if (fullSlate && sport === "NCAAF" && group.row &&
      (progressiveSlate || usesProgressiveSlate(sport,group.row.Date || group.row["Game Date"]))) {
      const row = group.row, unique = rows.filter(r=>r["Game ID"]===row["Game ID"]).length===1;
      return <NcaafAwaitingProjection key={row["Game ID"] || group.game} row={row} game={group.game} gameTime={group.time}
        today={today} unique={unique} allowSaved={!line} scoreboard={unique ? ncaafDisplayLine(scoreboardLines,row,now) : undefined}/>;
    }
    const identity = group.row;
    const presentationGroup = line && identity ? {...group, plays:[], row:{
      "Game ID":identity["Game ID"], Date:identity.Date, Status:identity.Status, Completed:identity.Completed,
      "Away Team":identity["Away Team"], "Home Team":identity["Home Team"],
    }} : group;
    return <ForecastCard key={group.row?.["Game ID"] || group.game} sport={sport} group={presentationGroup} qualifiedOnly={!fullSlate} tracker={tracker} today={today} now={now}
    scoreboard={fullSlate && sport==="NCAAF" && group.row && rows.filter(r=>r["Game ID"]===group.row?.["Game ID"]).length===1
      ? ncaafDisplayLine(scoreboardLines,group.row,now) : undefined}
    gradeSources={view && rows.filter(r=>r["Game ID"]===group.row?.["Game ID"]).length===1 ? {finals:view.decisions.filter(c=>!c.projections) as GradeSources["finals"],pending:(pending||[]).filter(c=>!c.projections) as GradeSources["pending"]} : undefined} />;
  };
  return <section className={`nbaBoard ${sport === "NCAAF" ? "ncaafModelBoard" : "nflModelBoard"}`}>
    <div className="nbaIntro"><h2>{sport} {fullSlate ? "Projections" : sport === "NCAAF" ? "Graded Plays" : "Model Plays"}</h2></div>
    {fullSlate ? <>{activeCards.map(card)}{completed.length ? <details className="completedGames" open={!activeCards.length}>
      <summary>Completed games <span>{completed.length}</span></summary><div className="completedGamesList">{completed.map(card)}</div>
    </details> : null}</> : cards.map(card)}
    {!cards.length ? <div className="nbaCard">{fullSlate ? `No ${sport} games have been collected for this date.` : progressiveSlate || lineRows.size ? "No locked NCAAF grades for this slate." : rows.some(marketProjectionPending)
      ? `New ${sport} grades are pending. Updated projections are available in Projections.` : `No ${sport} model plays for this slate.`}</div> : null}
  </section>;
}
