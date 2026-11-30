"use client";
import {useEffect,useState} from "react";
import {nflPropsDate,validNflPropsDate} from "../lib/nflPlayerProps";
import NflAnalystPicks from "./NflAnalystPicks";

export default function NflPlayerProps() {
  const [date,setDate]=useState(()=>{
    const requested=typeof window==="undefined"?"":new URLSearchParams(window.location.search).get("date") || "";
    return validNflPropsDate(requested)?requested:nflPropsDate();
  });
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    const update=()=>refresh(v=>v+1);
    const timer=window.setInterval(update,60000);
    window.addEventListener("refresh-nfl-scouting",update);
    return ()=>{window.clearInterval(timer);window.removeEventListener("refresh-nfl-scouting",update);};
  },[]);
  function changeDate(value:string) {
    if(!validNflPropsDate(value)) return;
    setDate(value);
    const url=new URL(window.location.href);
    url.searchParams.set("date",value);
    window.history.replaceState(null,"",url);
  }
  return <section aria-label="NFL player props">
    <header><h2>NFL Player Props</h2><label>Game date<input type="date" value={date} onChange={e=>changeDate(e.target.value)}/></label></header>
    <NflAnalystPicks key={date} date={date} revision={revision}/>
    <style jsx>{`section{--props-blue:#92c5ff;--props-cyan:#8cdeed;--props-amber:#edc78f;width:100%;max-width:100%;min-width:0;box-sizing:border-box}header{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}h2{margin:0;color:var(--ez-text);font-size:clamp(1.65rem,3.8vw,2.35rem);font-weight:850;letter-spacing:-.035em;line-height:1.12;border-inline-start:4px solid var(--props-blue);padding-inline-start:10px}label{display:grid;gap:2px;color:var(--ez-muted);font-size:.75rem}input{min-height:44px;color:inherit;background:var(--ez-panel);border:1px solid var(--ez-border);border-radius:8px;padding:6px}`}</style>
  </section>;
}
