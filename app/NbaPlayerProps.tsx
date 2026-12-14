"use client";
import {useEffect,useState} from "react";
import {nflPropsDate,validNflPropsDate} from "../lib/nflPlayerProps";
import {WhyItFits,time} from "./PropEvidence";
import PlayerPortrait from "./PlayerPortrait";
import {LineHistory,PropLineStrip} from "./NflPropContext";
import type {Finding} from "../lib/nbaPropEditorial";
import type {Market} from "../lib/nflPropObservations";

export default function NbaPlayerProps() {
  const [date,setDate]=useState(()=>{
    const requested=typeof window==="undefined"?"":new URLSearchParams(window.location.search).get("date") || "";
    return validNflPropsDate(requested)?requested:nflPropsDate();
  });
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const update=()=>refresh(v=>v+1);
    const timer=window.setInterval(update,60000);
    window.addEventListener("refresh-nba-scouting",update);
    return ()=>{window.clearInterval(timer);window.removeEventListener("refresh-nba-scouting",update);};
  },[]);
  function changeDate(value:string) {
    if(!validNflPropsDate(value)) return;
    setDate(value);
    const url=new URL(window.location.href);
    url.searchParams.set("date",value);
    window.history.replaceState(null,"",url);
  }
  const [board,setBoard]=useState<{date:string;rows:(Finding & {image?:string;workPick?:{status:string;side:string;line:number;book:string;basis:string;actual?:number|null;source?:string}})[];observations:Market[]}|null>(null);
  const [failed,setFailed]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/nba-analyst-picks?date="+date,{signal:controller.signal,cache:"no-store"})
      .then(async response=>{
        const result=await response.json();
        if(!response.ok||!result.ok||result.date!==date||!Array.isArray(result.rows)||!Array.isArray(result.observations)||result.rows.some((f:Finding)=>f.date!==date)) throw Error();
        if(!controller.signal.aborted){setBoard(result);setFailed("");}
      }).catch(()=>{if(!controller.signal.aborted){setFailed(date);setBoard(null);}});
    return ()=>controller.abort();
  },[date,revision]);
  const rows=board?.date===date?board.rows:[];
  const games=new Map<string,typeof rows>();
  for(const f of rows) games.set(f.eventId,[...(games.get(f.eventId)??[]),f]);
  return <section aria-label="NBA player props">
    <header><h2>NBA Player Props</h2><label>Game date<input type="date" value={date} onChange={e=>changeDate(e.target.value)}/></label></header>
    <section aria-label="Matchup shortlist"><h3>What to focus on</h3>
      <p className="hint">Grades describe matchup fit. Work Picks are tracked at their original reported line.</p>
      {failed===date?<p role="alert">Scouting is unavailable.</p>:board?.date!==date?<p role="status">Loading scouting…</p>:!rows.length?<p>No player props with a sourced line for this date.</p>:
      [...games.values()].map(group=><section key={group[0].eventId} className="game">
        <h4>{group[0].away} at {group[0].home} <small>{time(group[0].tip)}</small></h4>
        <ol>{group.map(f=><li key={f.playerId+f.market} value={f.rank}><article>
          <header><PlayerPortrait sport="NBA" team={f.team} name={f.player} image={f.image}/><div className="identity"><strong>{f.player}</strong><span>{f.market}</span></div><b aria-label={"Matchup grade "+f.grade}>{f.grade}</b></header>
          {f.workPick?<div className="work-line"><PropLineStrip line={`${f.workPick.side} ${f.workPick.line}`} label="Work Pick"
            book={f.workPick.book} basis={f.workPick.basis}>
            <span className="work-result">{f.workPick.status}{f.workPick.actual!=null?<>{": "}<a href={f.workPick.source}>{f.workPick.actual}</a></>:null}</span>
          </PropLineStrip></div>:
          <LineHistory successive observations={board.observations} eventId={f.eventId} playerId={f.playerId} market={f.market} scouting={f.why}/>}
          <WhyItFits why={f.why} sample={f.sample} caveat={f.caveat} sections={[
            {title:"What "+(f.team===f.home?f.away:f.home)+" allows",block:f.defense},
            {title:f.player+" usage",block:f.usage}
          ]} sources={<p><a href={f.source}>Scouting reference</a> · Reviewed by {f.reviewer} · {time(f.reviewedAt)}</p>}/>
        </article></li>)}</ol></section>)}</section>
    <style jsx>{`section{--props-blue:#92c5ff;--props-cyan:#8cdeed;--props-amber:#edc78f;width:100%;max-width:100%;min-width:0;box-sizing:border-box}section[aria-label="NBA player props"]>header{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}h2{margin:0;color:var(--ez-text);font-size:clamp(1.65rem,3.8vw,2.35rem);font-weight:850;letter-spacing:-.035em;line-height:1.12;border-inline-start:4px solid var(--props-blue);padding-inline-start:10px}label{display:grid;gap:2px;color:var(--ez-muted);font-size:.75rem}input{min-height:44px;color:inherit;background:var(--ez-panel);border:1px solid var(--ez-border);border-radius:8px;padding:6px}section,ol,li,article{min-width:0;max-width:100%;box-sizing:border-box}section[aria-label="Matchup shortlist"]{width:100%;overflow-wrap:anywhere}.archive{border-left:2px solid #597b98;padding-left:10px}.archive>h4{text-transform:uppercase;letter-spacing:.045em}h3{margin:20px 0 4px;font-size:1.25rem;color:var(--props-blue);letter-spacing:-.015em}h4{font-size:1.16rem;line-height:1.35;color:var(--props-blue);font-weight:750}.hint,small{color:var(--ez-muted);font-weight:500}.hint{font-size:.84rem}.work-line{margin-top:8px}.work-result{color:var(--ez-muted);font-size:.78rem}.game h4{display:flex;gap:6px 12px;flex-wrap:wrap;align-items:center}ol{padding-left:1.65rem}li{margin:8px 0}li::marker{color:var(--ez-muted);font-weight:750}article{min-width:0;overflow-wrap:anywhere;border:1px solid var(--ez-border);border-radius:14px;padding:12px;background:var(--ez-panel)}header{display:flex;gap:10px;align-items:center}.identity{flex:1;min-width:0;display:grid;gap:2px}.identity strong{font-size:1.2rem;font-weight:780;line-height:1.2;letter-spacing:-.015em}.identity span{color:var(--props-cyan);font-size:.94rem;line-height:1.4}.labels{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.labels span,b{border:1px solid var(--ez-border);border-radius:8px;padding:3px 7px}.labels span{font-size:.77rem}b{color:#abefce}summary{min-height:44px;align-content:center;cursor:pointer}details p{margin:4px 0 10px}a{text-decoration:underline}small{font-size:.78rem}`}</style>
  </section>;
}
