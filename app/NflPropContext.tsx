"use client";
import type {ReactNode} from "react";
import {bookKey,movement,type Observation,type Market} from "../lib/nflPropObservations";
import {scoutingPropDirection} from "../lib/propScoutingDirection";
import {isOpenMainPropLine} from "../lib/publicPropLines";
const stamp=(s:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(s));
export function PropLineStrip({line,label,book,basis,children}:{line:ReactNode;label?:string;book:string;basis?:string;children?:ReactNode}) {
  return <div className="quote">
    <strong>{line}</strong>
    {label && <span className="scouting-side">{label}</span>}
    <span className="book"><span>{book}</span>{basis && <em>{basis}</em>}</span>
    {children}
    <style jsx>{`.quote{display:flex;gap:5px 10px;align-items:center;flex-wrap:wrap;padding:7px 10px;border-left:3px solid var(--props-blue);background:linear-gradient(90deg,rgba(62,135,210,.14),transparent);border-radius:4px}.quote strong{color:var(--ez-text);font-size:1.75rem;font-weight:800;line-height:1.2;font-variant-numeric:tabular-nums}.quote span,.quote em{font-size:.78rem}.scouting-side{color:var(--props-cyan);font-weight:700}.book{display:inline-flex;gap:6px;align-items:baseline;flex-wrap:wrap}.quote em{color:var(--ez-muted);font-style:normal}`}</style>
  </div>;
}
export function LineHistory({observations,eventId,playerId,market,successive=false,scouting}:{observations:Observation[];eventId:string;playerId:string;market:string;successive?:boolean;scouting?:string}) {
  const books=new Map<string,Market[]>();
  for(const o of observations){
    if(o.kind!=="market" || o.eventId!==eventId || o.playerId!==playerId || o.market!==market) continue;
    const k=bookKey(o.book),s=books.get(k)??[];s.push(o);books.set(k,s);
  }
  if(!books.size) return null;
  const direction=scouting===undefined?null:scoutingPropDirection(scouting,market,[...books.values()].map(series=>series[series.length-1]));
  const scoutingLabel=direction?"Scouting "+direction+" lean":"No side selected";
  const price=(n:number)=>n>0?"+"+n:String(n);
  const indicator=(series:Market[])=>{
    const move=movement(successive?series.slice(-2):series);
    return move && <b className={move.agrees?"agree":"oppose"} style={{color:move.agrees?"#87e8ac":"#ff9e9e"}}>{move.arrow} {move.agrees?"with":"against"} {series[series.length-1].thesis}</b>;
  };
  return <section aria-label="Book line history">{[...books].map(([k,s])=>{
    const last=s[s.length-1];
    const open=isOpenMainPropLine(last);
    function line(o:Market){return isOpenMainPropLine(o)?`${o.threshold} · ${o.status==="reported-main"?"Reported main line":"Verified main line"}`:o.status==="closed"?"Market closed":"Quote unavailable";}
    return <div key={k} className="series"><PropLineStrip line={open?last.threshold:line(last)}
      label={open && scouting!==undefined?scoutingLabel:undefined} book={last.book} basis={last.status==="reported-main"?"Reported":undefined}>
      {(scouting===undefined || direction===last.thesis) && indicator(s)}
      </PropLineStrip><details><summary>Line details<span className="sr"> for {last.book}</span></summary>
      <p>Movement shows market agreement with the scouting direction. Only recorded checks appear here.</p>
      <ul>{s.map((o,i)=><li key={o.receipt}><time dateTime={o.observedAt}>{stamp(o.observedAt)}</time> · {line(o)} {indicator(s.slice(0,i+1))}
        {o.overOdds!==undefined && ` · Over ${price(o.overOdds)}`}{o.underOdds!==undefined && ` · Under ${price(o.underOdds)}`}
        {o.capturedAt && ` · Source capture ${stamp(o.capturedAt)}`} · <a href={o.source}>Source</a></li>)}</ul>
    </details></div>;})}
    <style jsx>{`.series{margin-top:8px}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}summary{cursor:pointer;min-height:44px;align-content:center}.agree{color:#87e8ac}.oppose{color:#ff9e9e}ul{padding-left:1.2em}li{margin:5px 0}a{text-decoration:underline}`}</style></section>;
}
