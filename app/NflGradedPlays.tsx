"use client";
import { useEffect,useState } from "react";
import type { NflGradeMarket } from "../lib/nflPublicGrades";
import { nflTrendTeamKey } from "../lib/nflTrendIdentity";

type Card={gameId:string;away:string;home:string;date:string;tipoff:string;source:string;publishedAt:string;confirmedAt:string;markets:NflGradeMarket[]};
type Result={date:string;decisions:Card[];enabled:boolean};
const time=(stamp:string)=>new Date(stamp).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
function displayClock(tip:string,display:string) {
  if(/(?:Z|[+-]\d\d:\d\d)$/.test(display)) return Date.parse(tip)===Date.parse(display);
  return new Date(tip).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit"}).toLowerCase()===String(display||"").trim().toLowerCase();
}
export default function NflGradedPlays({date,slate}:{date:string;slate:Record<string,string>[]}) {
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
  const cards=(view?.decisions||[]).filter(c=>slate.some(g=>g.Date===c.date && g["Game ID"]===c.gameId && displayClock(c.tipoff,g["Game Time"])
    && nflTrendTeamKey(g["Away Team"])===nflTrendTeamKey(c.away) && nflTrendTeamKey(g["Home Team"])===nflTrendTeamKey(c.home)));
  const grades=cards.flatMap(c=>c.markets.map(m=>({c,m})));
  return <section className="panel" aria-label="NFL Graded Plays"><h2>NFL Graded Plays</h2><p>Full-game spreads and totals · {date}</p>
    {grades.map(({c,m})=><article className="card" key={c.gameId+m.market}><strong>Grade {m.grade} · {m.side} {m.market==="Spread" && m.line>0?"+":""}{m.line}</strong>
      <div>{c.away} at {c.home} · {m.market} · {Math.abs(m.edge).toFixed(2)}-point model edge</div><small>{c.source} · Quote {time(c.confirmedAt)} · Graded {time(c.publishedAt)}</small></article>)}
    {!grades.length && <p role="status">{error?"Grade receipts are temporarily unavailable.":!view?"Loading grade receipts…":!view.enabled?"Model grades are paused.":cards.length?"No spread or total reached a grade in the verified decisions.":"No verified NFL grade decision for this slate yet."}</p>}
  </section>;
}
