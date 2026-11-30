"use client";
import {useEffect,useState} from "react";
import PlayerPortrait from "./PlayerPortrait";
import type {Pick} from "../lib/nflAnalystLedger";
function time(s:string) {
  return new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(s));
}
export default function NflAnalystPicks({date,revision}:{date:string;revision:number}) {
  const [rows,setRows]=useState<Pick[]|null>(null),[failed,setFailed]=useState(false);
  const [game,setGame]=useState(""),[market,setMarket]=useState(""),[book,setBook]=useState("");
  const filtered=(rows ?? []).filter(p=>(!game || p.game===game) && (!market || p.market===market) && (!book || (p.book ?? "No quoted price")===book));
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/nfl-analyst-picks?date="+encodeURIComponent(date),{cache:"no-store",signal:controller.signal})
      .then(async response=>{
        const body=await response.json();
        if(!response.ok || body.ok!==true || body.date!==date || !Array.isArray(body.picks) || body.picks.some((p:Pick)=>p.date!==date)) throw Error();
        if(!controller.signal.aborted){setRows(body.picks);setFailed(false);}
      }).catch(()=>{if(!controller.signal.aborted){setRows(null);setFailed(true);}});
    return ()=>controller.abort();
  },[date,revision]);
  return <section aria-label="Analyst Picks"><h2>Analyst Picks</h2>
    {failed?<p role="alert">Analyst picks are unavailable.</p>:rows===null?<p role="status">Loading analyst picks…</p>:!rows.length?<p>No reviewed analyst picks for this date.</p>:
    <><div className="filters">{[{label:"Games",all:"All games",items:rows.map(r=>r.game),value:game,set:setGame},
      {label:"Markets",all:"All markets",items:rows.map(r=>r.market),value:market,set:setMarket},
      {label:"Books",all:"All books",items:rows.map(r=>r.book ?? "No quoted price"),value:book,set:setBook}].map(f=>
        <select key={f.label} aria-label={f.label} value={f.value} onChange={e=>f.set(e.target.value)}><option value="">{f.all}</option>
          {[...new Set(f.items)].sort().map(v=><option key={v}>{v}</option>)}</select>)}</div>
    {!filtered.length && <p>No reviewed picks match these filters.</p>}
    <div className="cards">{filtered.map(p=><article key={p.id}>
      <header><div className="identity"><PlayerPortrait name={p.player} id={p.playerId}/><h3>{p.player}</h3></div><span>{p.status}</span></header>
      <strong>{p.side} {p.line} · {p.market}</strong>
      {p.odds!==undefined && <div>{p.odds>0?"+":""}{p.odds} · {p.book}</div>}
      <p>{p.game} · {time(p.kickoff)}</p>
      <h4>Why it fits</h4><p>{p.why}</p>
      <details><summary>Inside the matchup</summary><p>{p.evidence.sample}</p></details>
      <footer>Selected by {p.analyst} · Reviewed by {p.reviewer} · {time(p.reviewedAt)}
        <div><a href={p.source}>Line reference</a> · {time(p.quotedAt)}</div>
        <div><a href={p.evidence.source}>Scouting reference</a> · {time(p.evidence.observedAt)}</div>
        {p.resultSource && <div><a href={p.resultSource}>Result reference</a> · {p.actual==null?p.voidReason:`Final stat ${p.actual}`} · {p.resultReviewer} · {time(p.resultAt!)}</div>}
      </footer>
    </article>)}</div></>}
    <style jsx>{`
      .filters{display:flex;gap:6px;margin:10px 0;flex-wrap:wrap}.filters select{min-height:44px;max-width:100%;color:inherit;background:var(--ez-panel);border:1px solid var(--ez-border);border-radius:9px;padding:5px 8px}.identity{display:flex;align-items:center;gap:10px}.cards article{background:linear-gradient(145deg,var(--ez-panel),var(--ez-panel-2))}header span{border:1px solid var(--ez-border);padding:4px 8px;border-radius:8px}h2,h3,h4{margin:0}h2{margin-bottom:12px}.cards{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,270px),1fr))}
      article{min-width:0;overflow-wrap:anywhere;padding:16px;border:1px solid var(--ez-border);border-radius:18px;background:var(--ez-panel)}
      header{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:8px}header span,footer{color:var(--ez-muted);font-size:.78rem}
      summary{min-height:44px;align-content:center;cursor:pointer}strong{color:#9ccaff;font-size:1.25rem}p,footer{line-height:1.5}footer{padding-top:10px;border-top:1px solid var(--ez-border)}a{text-decoration:underline}
    `}</style>
  </section>;
}
