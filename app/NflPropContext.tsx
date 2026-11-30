"use client";
import {bookKey,movement,type Observation,type Market,type Weather} from "../lib/nflPropObservations";
const stamp=(s:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(s));
export function GameWeather({observations,eventId}:{observations:Observation[];eventId:string}) {
  const w=observations.filter((r):r is Weather=>r.kind==="weather" && r.eventId===eventId).at(-1);
  if(!w) return <p>Kickoff forecast unavailable.</p>;
  const inside=w.roof==="closed" || w.roof==="dome";
  const measures=inside?[]:[w.temperatureF!==undefined && `${w.temperatureF}°F`,w.windMph!==undefined && `Wind ${w.windMph} mph${w.windDirection?" "+w.windDirection:""}`,w.gustMph!==undefined && `Gusts ${w.gustMph} mph`,w.precipPct!==undefined && `${w.precipPct}% precipitation chance`].filter(Boolean);
  return <aside aria-label="Kickoff weather"><strong>Kickoff weather</strong><p>{w.venue} · {w.roof==="closed"?"Closed roof":w.roof==="dome"?"Indoor dome":w.roof==="unknown"?"Roof status unconfirmed":w.roof==="open"?"Open roof":"Outdoor stadium"}</p>
    {measures.length>0 && <p>{measures.join(" · ")}</p>}
    {w.impact && <p>{w.impact} <a href={w.impactSource}>Impact reference</a></p>}
    <small><a href={w.source}>Forecast</a> issued {stamp(w.issuedAt)} · Kickoff {stamp(w.kickoff)}</small>
  </aside>;
}
export function LineHistory({observations,eventId,playerId,market}:{observations:Observation[];eventId:string;playerId:string;market:string}) {
  const books=new Map<string,Market[]>();
  for(const o of observations){
    if(o.kind!=="market" || o.eventId!==eventId || o.playerId!==playerId || o.market!==market) continue;
    const k=bookKey(o.book),s=books.get(k)??[];s.push(o);books.set(k,s);
  }
  if(!books.size) return null;
  const price=(n:number)=>n>0?"+"+n:String(n);
  const indicator=(series:Market[])=>{
    const move=movement(series);
    return move && <b className={move.agrees?"agree":"oppose"} style={{color:move.agrees?"#87e8ac":"#ff9e9e"}}>{move.arrow} {move.agrees?"with":"against"} {series[series.length-1].thesis}</b>;
  };
  return <section aria-label="Book line history">{[...books].map(([k,s])=>{
    const last=s[s.length-1];
    function line(o:Market){return o.status==="closed"?"Market closed":o.status==="unavailable"?"Quote unavailable":`${o.threshold} · ${o.status==="reported-main"?"Reported main line":"Verified main line"}`;}
    return <details key={k}><summary>{last.book} · {line(last)} {indicator(s)} <small>· {stamp(last.observedAt)}</small></summary>
      <p>Movement shows market agreement with the scouting direction. Only recorded checks appear here.</p>
      <ul>{s.map((o,i)=><li key={o.receipt}><time dateTime={o.observedAt}>{stamp(o.observedAt)}</time> · {line(o)} {indicator(s.slice(0,i+1))}
        {o.overOdds!==undefined && ` · Over ${price(o.overOdds)}`}{o.underOdds!==undefined && ` · Under ${price(o.underOdds)}`}
        {o.capturedAt && ` · Source capture ${stamp(o.capturedAt)}`} · <a href={o.source}>Source</a></li>)}</ul>
    </details>;})}
    <style jsx>{`summary{cursor:pointer;min-height:44px;align-content:center}.agree{color:#87e8ac}.oppose{color:#ff9e9e}ul{padding-left:1.2em}li{margin:5px 0}a{text-decoration:underline}`}</style></section>;
}
