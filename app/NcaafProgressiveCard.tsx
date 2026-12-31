import { NCAAF_PROGRESSIVE, spreadOutcome } from "../lib/ncaafProgressive";
import { ncaafPaperOutcome } from "../lib/ncaafStandalone";
import type { TotalGradeReceipt } from "../lib/ncaafCombined";
import { footballProjectionDisplay } from "../lib/footballProjectionDisplay";
import CoverProbability from "./CoverProbability";
import { TeamLogoName } from "./TeamLogoName";

type Row = Record<string,string>;
export function progressiveRow(r: Row) {
  if (r["Model Version"] === NCAAF_PROGRESSIVE) return r;
  if (r["Completed Projection JSON"] && (r.Completed === "TRUE" || /final/i.test(r.Status))) {
    try {
      const s = JSON.parse(r["Completed Projection JSON"]);
      if (s["Model Version"] === NCAAF_PROGRESSIVE && s["Game Date"] === r.Date &&
        (!r["Game Time"] || Date.parse(r["Game Time"]) === Date.parse(s["Source Game Time"])))
        return {...r,...s,"Game ID":r["Game ID"],"Home Team":r["Home Team"],"Away Team":r["Away Team"]};
    } catch { return undefined; }
  }
  return undefined;
}

export function checkedSpread(row: Row | undefined, date: string | undefined, unique: boolean) {
  if (!row || !unique || row.Date !== date || row["Model Version"] !== NCAAF_PROGRESSIVE
    || /delay|cancel|postpon|suspend/i.test(row.Status || "")
    || footballProjectionDisplay(row, "NCAAF") === row) return undefined;
  const info = JSON.parse(row["Market Tracking JSON"]);
  const tip = Number(info.baseline_forecast_record_id.split("|")[4]);
  if (row["Source Game Time"] && /(?:Z|[+-]\d\d:\d\d)$/.test(row["Game Time"])
      && Date.parse(row["Game Time"]) !== tip) return undefined;
  return {info, p:info.progressive, tip};
}

const points = (n: number) => Math.abs(n)>0 && Math.abs(n)<.005 ? "<0.01" : Math.abs(n).toFixed(2);
const clock = (stamp:string) => new Date(stamp).toLocaleTimeString("en-US",
  {timeZone:"America/New_York",hour:"numeric",minute:"2-digit"}) + " ET";

export default function NcaafProgressiveCard({row,decision,now,stale,time,status,grades}:{
  row:Row;decision:ReturnType<typeof checkedSpread>;now:number;stale:boolean;time:string;status:string;grades:boolean;
}) {
  const home = row["Home Team"], away = row["Away Team"];
  if (!decision) return grades ? null : <article className="nflAstra astraSlateTile"><strong>{away} at {home}</strong>
    <p role="status">Waiting for verified NCAAF inputs</p></article>;
  const {info,p,tip} = decision;
  const locked = p.status === "locked";
  const totalGrade:TotalGradeReceipt|null|undefined = p.totalGrade;
  const totalLocked = totalGrade?.status === "locked";
  const canBePending = !status && !stale && now < tip-900000
    && now >= Date.parse(info.published_at) && now - Date.parse(info.decision_as_of) <= 5400000;
  const pending = p.status === "pending" && canBePending;
  const totalPending = totalGrade?.status === "pending" && canBePending;
  const finalAway = row["Away Score"] || row["Actual Away"];
  const finalHome = row["Home Score"] || row["Actual Home"];
  const result = status === "Final" && now >= tip ? spreadOutcome(p.side,p.line,finalAway,finalHome) : undefined;
  const totalResult = totalLocked && status === "Final" && now >= tip
    ? ncaafPaperOutcome("Total",{tier:"B",status:"locked",side:totalGrade.side==="Over"?"over":"under",
      line:totalGrade.line,odds:totalGrade.odds ?? -110,edge:Math.abs(Number(row["Total Edge"]))},finalAway,finalHome) : undefined;
  const settled = result || totalResult;
  const odds = p.odds ?? -110;
  const confirmation = p.confirmation;
  const model2 = confirmation?.homeCover == null ? null : p.side === "home" ? confirmation.homeCover : 1-confirmation.homeCover;
  return <article className="nflAstra astraSlateTile" data-game-id={row["Game ID"]} data-primary={locked || pending || totalLocked || totalPending} aria-label={away+" at "+home}>
    <div className="nflAstraMeta"><span>{time}</span><span>{status || (info.final_pregame ? "Pregame lock" : "Preview")}</span></div>
    {info.pregame_recovery && <p className="nbaSmall">Recovered pregame lock · Quote {clock(info.decision_as_of)} · Saved {clock(info.published_at)}</p>}
    <div className="nflAstraScore"><span>Matchup</span><span>Projected</span>{settled && <span>Final</span>}</div>
    {[away,home].map((team,i)=><div key={team} className="nflAstraScore">
      <TeamLogoName sport="NCAAF" team={team} compact/>
      <strong>{Number(row[i ? "Projected Home" : "Projected Away"]).toFixed(1)}</strong>
      {settled && <strong>{i ? finalHome : finalAway}</strong>}
    </div>)}
    <div className="nflAstraMarkets">
      {(!grades || locked) && <section aria-label="Spread projection" style={grades && !totalLocked ? {gridColumn:"1 / -1"} : undefined}>
        <div className="nflAstraLabel">Spread{(locked || pending) && <span>{locked ? "Graded Play" : "Pending"}</span>}</div>
        <strong>{row["Spread Pick"]}</strong>
        <div className="ncaafAstraMarketMetrics">{points(p.edge)} pt edge{confirmation ? <>
          <span style={{display:"block"}}>Model 1: {(p.probability*100).toFixed(1)}%</span>
          <span style={{display:"block"}}>Model 2: {model2===null ? "Unavailable" : `${(model2*100).toFixed(1)}%`}</span>
        </> : <CoverProbability value={p.probability}/>}</div>
        {locked && <div>{odds>0?"+":""}{odds}{result && " · "+result}</div>}
      </section>}
      {(!grades || totalLocked) && <section aria-label="Total projection" style={grades && !locked ? {gridColumn:"1 / -1"} : undefined}>
        <div className="nflAstraLabel">Total{(totalLocked || totalPending) && <span>{totalLocked ? "Graded Play" : "Pending"}</span>}</div>
        <strong>{row["Total Pick"]}</strong>
        <div className="ncaafAstraMarketMetrics">{points(Number(row["Total Edge"]))} pt edge{totalGrade && row["Total Pick"] !== "No total edge" && <>
          <span style={{display:"block"}}>Model 1: {(totalGrade.model1*100).toFixed(1)}%</span>
          <span style={{display:"block"}}>Model 2: {(totalGrade.model2*100).toFixed(1)}%</span>
        </>}</div>
        {totalLocked && <div>{totalGrade.odds == null ? "−110 (grading reference)" : (totalGrade.odds>0?"+":"")+totalGrade.odds}{totalResult && " · "+totalResult}</div>}
      </section>}
    </div>
    <details><summary>Matchup details</summary>
      <p>Projected home margin {p.margin.toFixed(2)} · Team forecast {info.baseline_margin.toFixed(2)}</p>
      {p.lineTotal ? <p>Line-based total {p.lineTotal.projection.toFixed(2)} · Independent drive total {info.baseline_total.toFixed(2)}{!totalGrade && " · Projection only"}</p>
        : <p>Independent total {Number(row["Projected Total"]).toFixed(2)} · Projection only</p>}
      <p>Cover if decided {(p.probability*100).toFixed(2)}% · Estimated push {(p.push*100).toFixed(1)}%</p>
      <p>{p.evidence.count} paired spread observations · Quote {clock(info.decision_as_of)} · Saved {clock(info.published_at)}</p>
    </details>
  </article>;
}
