"use client";
import ConfidenceTierBadge from "./ConfidenceTierBadge";
import { confidenceTiers, type ConfidenceRank } from "../lib/confidenceTiers";
import { useEffect, useState, type ReactNode } from "react";
import { summarizePerformance, performanceUnit } from "../lib/recordPerformance";
import { recordResult } from "../lib/currentRecordEra";
import { lateWorkDate, lateWorkRecordRows, type LateResult } from "../lib/nflLateWorkProps";

type ResultRow = {id:string;date:string;game?:string;selection:string;market:string;grade?:string;result:string;basis?:string;odds?:number|null;netUnits?:number|null;confidenceTier?:ConfidenceRank};

export function LeagueResults({rows,empty,standard=false}:{rows:ResultRow[];empty:string;standard?:boolean}) {
  const results=rows.map(row=>({...row,outcome:recordResult(row.result)}));
  const {wins:w,losses:l,pushes:p,pending,voids,units,roi,winPct,estimated}=summarizePerformance(results,standard);
  const label={W:"Win",L:"Loss",P:"Push",VOID:"Void",Pending:"Pending"} as const;

  return <>
    <div className="officialRecordSummary" aria-label="Results summary">
      <div><span>Record</span><strong>{w}–{l}–{p}</strong></div>
      <div><span>Win rate</span><strong>{winPct===null ? "N/A" : winPct.toFixed(1)+"%"}</strong></div>
      <div><span>{estimated?"Est. units":"Units"}</span><strong>{units>=0?"+":""}{units.toFixed(2)}u</strong></div>
      <div><span>{estimated?"Est. ROI":"ROI"}</span><strong>{roi===null?"N/A":(roi>=0?"+":"")+roi.toFixed(1)+"%"}</strong></div>
      <div><span>Pending</span><strong>{pending}</strong></div>
      {voids>0 && <div><span>Void</span><strong>{voids}</strong></div>}
    </div>
    <p className="currentRecordNote">1 unit risk per pick. {standard?"Graded plays use simulated -110.":"Recorded prop prices used where available."}{estimated? ` Estimated at -110 for ${estimated} winning pick(s) with no recorded price.`:""}</p>
    {!rows.length ? <p className="currentRecordNote">{empty}</p> : <details className="officialHistory"><summary>Results ({results.length})</summary>
      {[...results].sort((a,b)=>b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).map(r=>
        <article className="officialRecordCard" key={r.id}>
          <div><strong>{r.selection}</strong>{r.confidenceTier && <ConfidenceTierBadge tier={r.confidenceTier.tier}/>}<p>{r.date} · {[r.game,r.market,r.confidenceTier ? undefined : r.grade,r.basis].filter(Boolean).join(" · ")}</p></div>
          <div className="officialRecordOutcome"><span className="officialResult" data-result={r.outcome==="Pending"?"PENDING":r.outcome}>{label[r.outcome]}</span>{(() => {const v=performanceUnit(r,standard);return v.units===null?null:<small>{v.estimated?"Est. ":""}{v.units>0?"+":""}{v.units.toFixed(2)}u</small>})()}</div>
        </article>)}
    </details>}
  </>;
}

export function ConfidenceTierRecords({rows}:{rows:ResultRow[]}) {
  const eligible = rows.filter(r=>r.confidenceTier);
  const pct=(value:number|null,signed=false)=>value===null?"N/A":(signed && value>=0?"+":"")+value.toFixed(1)+"%";
  return <section className="confidenceTierRecords" aria-label="Graded Plays by confidence tier">
    <h4>Confidence tier records</h4>
    <p className="currentRecordNote">Current NCAAM model from Dec. 20. Historical tiers are derived from verified pregame locks. One unit risk at simulated −110; pending results are excluded from ROI.</p>
    <div className="confidenceTierGrid">{confidenceTiers.map(({tier})=>{
      const group=eligible.filter(r=>r.confidenceTier?.tier===tier);
      const s=summarizePerformance(group.map(r=>({outcome:recordResult(r.result)})),true);
      return <article className="confidenceTierRecord" key={tier} aria-label={tier+" tier record"}>
        <ConfidenceTierBadge tier={tier}/>
        <dl><div><dt>Record</dt><dd>{s.wins}–{s.losses}–{s.pushes}</dd></div>
        <div><dt>Win rate</dt><dd>{pct(s.winPct)}</dd></div>
        <div><dt>Units</dt><dd>{s.units>=0?"+":""}{s.units.toFixed(2)}u</dd></div>
        <div><dt>ROI</dt><dd>{pct(s.roi,true)}</dd></div>
        <div><dt>Pending</dt><dd>{s.pending}</dd></div></dl>
      </article>;
    })}</div>
    {!eligible.length && <p className="currentRecordNote">No verified tiered grades yet.</p>}
  </section>;
}

function RecordsList({sport,type,empty}:{sport:string;type:"grades"|"props";empty:string}) {
  const supported=type!=="props" || sport==="NBA" || sport==="NFL";
  const [rows,setRows]=useState<ResultRow[]|null>(null),[error,setError]=useState(false),[attempt,retry]=useState(0);
  useEffect(()=>{
    if(!supported)return;
    const ctrl=new AbortController();
    const route=type==="grades" ? "/api/current-graded-records?sport=" : "/api/editorial-prop-records?scope=work&sport=";
    setRows(null);setError(false);
    fetch(route+encodeURIComponent(sport),{signal:ctrl.signal,cache:"no-store"}).then(async response=>{
      const body=await response.json();
      if(!response.ok || body.ok!==true || body.sport!==sport || !Array.isArray(body.rows)) throw Error("Records unavailable");
      if(!ctrl.signal.aborted)setRows(body.rows);
    }).catch(()=>{if(!ctrl.signal.aborted)setError(true)});
    return ()=>ctrl.abort();
  },[sport,type,attempt,supported]);
  if(!supported)return <p className="currentRecordNote">No Work player props for {sport}.</p>;
  if(error)return <p className="currentRecordNote" role="alert">Results unavailable. <button type="button" onClick={()=>retry(n=>n+1)}>Try again</button></p>;
  if(!rows)return <p className="currentRecordNote" role="status">Loading results…</p>;
  return <><LeagueResults rows={rows} empty={empty} standard={type==="grades"}/>{sport==="NCAAM" && type==="grades" && <ConfidenceTierRecords rows={rows}/>}</>;
}

function LateWorkPropRecords() {
  const [results,setResults]=useState<Record<string,LateResult>|null>(null),[error,setError]=useState(false),[attempt,retry]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    setError(false);
    fetch("/api/late-work-prop-results?date="+lateWorkDate,{signal:ctrl.signal,cache:"no-store"}).then(async response=>{
      const body=await response.json();
      if(!response.ok || body.ok!==true || body.date!==lateWorkDate || !body.results ||
        typeof body.results!=="object" || Array.isArray(body.results)) throw Error("Late-tracked results unavailable");
      if(!ctrl.signal.aborted)setResults(body.results);
    }).catch(()=>{if(!ctrl.signal.aborted)setError(true)});
    return ()=>ctrl.abort();
  },[attempt]);
  return <section aria-label="Late-tracked Work props">
    <h4>Late-tracked Work props</h4>
    <p className="currentRecordNote">Work made these picks before kickoff. They were posted late and are tracked separately from the regular record.</p>
    {error && <p className="currentRecordNote" role="alert">Results unavailable. <button type="button" onClick={()=>retry(n=>n+1)}>Try again</button></p>}
    {results && <LeagueResults rows={lateWorkRecordRows(results)} empty="No late-tracked Work props yet."/>}
    {!results && !error && <p className="currentRecordNote" role="status">Loading late-tracked results…</p>}
  </section>;
}

export default function RecordsSurface({sport,official}:{sport:string;official:ReactNode}) {
  return <div className="recordsSurface" aria-label={`${sport} Records`}>
    <div className="nbaIntro"><h2>{sport} Records</h2><p className="currentRecordNote">{sport==="NCAAM" ? "Current model and its EZPZ picks since Dec. 20 only." : "Current models and Work picks only."}</p></div>
    <section className="currentRecordSection" aria-label="EZPZ Picks"><h3>EZPZ Picks</h3>{official}</section>
    <section className="currentRecordSection" aria-label="Graded Plays"><h3>Graded Plays</h3>
      <RecordsList key={sport+":grades"} sport={sport} type="grades" empty="No graded plays from the current model yet."/>
    </section>
    <section className="currentRecordSection" aria-label="Player Props"><h3>Player Props</h3>
      <RecordsList key={sport+":props"} sport={sport} type="props" empty="No Work player props recorded yet."/>
      {sport==="NFL" && <LateWorkPropRecords/>}
    </section>
  </div>;
}
