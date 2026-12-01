"use client";
import { useEffect,useState } from "react";
import type { NflGradeMarket } from "../lib/nflPublicGrades";
import { nflTrendTeamKey } from "../lib/nflTrendIdentity";

type Card={gameId:string;away:string;home:string;date:string;tipoff:string;source:string;publishedAt:string;confirmedAt:string;markets:NflGradeMarket[]};
type PendingCard=Omit<Card,"publishedAt"|"source"> & {expiresAt:number};
type Result={date:string;decisions:Card[];pendingAdjustedGrades?:PendingCard[];enabled:boolean};
const time=(stamp:string)=>new Date(stamp).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
function displayClock(tip:string,display:string) {
  if(/(?:Z|[+-]\d\d:\d\d)$/.test(display)) return Date.parse(tip)===Date.parse(display);
  return new Date(tip).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit"}).toLowerCase()===String(display||"").trim().toLowerCase();
}
export default function NflGradedPlays({date,slate,boardStale}:{date:string;slate:Record<string,string>[];boardStale:boolean}) {
  const [result,setResult]=useState<Result|null>(null),[error,setError]=useState(false);
  useEffect(()=>{
    const control=new AbortController(); let timer:ReturnType<typeof setTimeout>;
    setResult(null);setError(false);
    async function read(){
      try{
        const res=await fetch("/api/nfl-graded-plays?date="+encodeURIComponent(date),{cache:"no-store",signal:control.signal});
        if(!res.ok) throw Error();
        const data=await res.json();
        if(!control.signal.aborted){setResult(data);setError(false);}
      }catch{if(!control.signal.aborted){setResult(null);setError(true);}}
      if(!control.signal.aborted) timer=setTimeout(read,60000);
    }
    void read();return ()=>{control.abort();clearTimeout(timer);};
  },[date]);
  const view=result?.date===date?result:null;
  const matchesSlate=(c:Card|PendingCard)=>slate.some(g=>g.Date===c.date && g["Game ID"]===c.gameId && displayClock(c.tipoff,g["Game Time"])
    && nflTrendTeamKey(g["Away Team"])===nflTrendTeamKey(c.away) && nflTrendTeamKey(g["Home Team"])===nflTrendTeamKey(c.home)
    && (!("expiresAt" in c) || (g.Completed==="FALSE" && !/final|progress|live|cancel|postpon|suspend|delay/i.test(g.Status||""))));
  const decisions=view?.decisions||[], cards=decisions.filter(matchesSlate);
  const [,tick]=useState(0), now=Date.now();
  const pending=(view?.pendingAdjustedGrades||[]).filter(c=>!boardStale && view?.enabled && c.expiresAt>now && matchesSlate(c) && !decisions.some(d=>d.gameId===c.gameId));
  const expiry=Math.min(...pending.map(c=>c.expiresAt));
  useEffect(()=>{
    if (!Number.isFinite(expiry)) return;
    const update=()=>tick(n=>n+1);
    const timer=window.setTimeout(update,Math.max(0,expiry-Date.now())+1);
    document.addEventListener("visibilitychange",update);
    return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",update);};
  },[expiry]);
  const grades=[...cards,...pending].sort((a,b)=>Date.parse(a.tipoff)-Date.parse(b.tipoff)).flatMap(c=>c.markets.map(m=>({c,m})));
  return <section className="panel" aria-label="NFL Graded Plays"><h2>NFL Graded Plays</h2><p>Full-game spreads and totals · {date}</p>
    {grades.map(({c,m})=><article className="card" key={c.gameId+m.market}>
      {"expiresAt" in c && <strong className="basketballGradePending">Pending</strong>}{" "}
      <strong>{"expiresAt" in c ? "Provisional" : "Grade"} {m.grade} · {m.side} {m.market==="Spread" && m.line>0?"+":""}{m.line}</strong>
      <div>{c.away} at {c.home} · {m.market} · {Math.abs(m.edge).toFixed(2)}-point model edge</div>
      <small>{"expiresAt" in c ? "Line checked "+time(c.confirmedAt) : c.source+" · Quote "+time(c.confirmedAt)+" · Graded "+time(c.publishedAt)}</small></article>)}
    {!grades.length && <p role="status">{error?"Grade receipts are temporarily unavailable.":!view?"Loading grade receipts…":!view.enabled?"Model grades are paused.":cards.length?"No spread or total reached a grade in the verified decisions.":"No verified NFL grade decision for this slate yet."}</p>}
  </section>;
}
