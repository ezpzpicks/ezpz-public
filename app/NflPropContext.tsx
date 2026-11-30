"use client";
import {bookKey,movement,type Observation,type Market} from "../lib/nflPropObservations";
const stamp=(s:string)=>new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(s));
export function LineHistory({observations,eventId,playerId,market,successive=false}:{observations:Observation[];eventId:string;playerId:string;market:string;successive?:boolean}) {
  const books=new Map<string,Market[]>();
  for(const o of observations){
    if(o.kind!=="market" || o.eventId!==eventId || o.playerId!==playerId || o.market!==market) continue;
    const k=bookKey(o.book),s=books.get(k)??[];s.push(o);books.set(k,s);
  }
  if(!books.size) return null;
  const price=(n:number)=>n>0?"+"+n:String(n);
  const indicator=(series:Market[])=>{
    const move=movement(successive?series.slice(-2):series);
    return move && <b className={move.agrees?"agree":"oppose"} style={{color:move.agrees?"#87e8ac":"#ff9e9e"}}>{move.arrow} {move.agrees?"with":"against"} {series[series.length-1].thesis}</b>;
  };
  return <section aria-label="Book line history">{[...books].map(([k,s])=>{
    const last=s[s.length-1];
    function line(o:Market){return o.status==="closed"?"Market closed":o.status==="unavailable"?"Quote unavailable":`${o.threshold} · ${o.status==="reported-main"?"Reported main line":"Verified main line"}`;}
    return <div key={k} className="series"><div className="quote">
      <strong>{last.threshold!==undefined?<>{last.thesis && <small>{last.thesis} </small>}{last.threshold}</>:line(last)}</strong>
      <span>{last.book}</span>{last.status==="reported-main" && <em>Reported</em>}{indicator(s)}
      </div><details><summary>Line details<span className="sr"> for {last.book}</span></summary>
      <p>Movement shows market agreement with the scouting direction. Only recorded checks appear here.</p>
      <ul>{s.map((o,i)=><li key={o.receipt}><time dateTime={o.observedAt}>{stamp(o.observedAt)}</time> · {line(o)} {indicator(s.slice(0,i+1))}
        {o.overOdds!==undefined && ` · Over ${price(o.overOdds)}`}{o.underOdds!==undefined && ` · Under ${price(o.underOdds)}`}
        {o.capturedAt && ` · Source capture ${stamp(o.capturedAt)}`} · <a href={o.source}>Source</a></li>)}</ul>
    </details></div>;})}
    <style jsx>{`.series{margin-top:8px}.quote{display:flex;gap:5px 10px;align-items:center;flex-wrap:wrap;padding:7px 10px;border-left:3px solid var(--props-blue);background:linear-gradient(90deg,rgba(62,135,210,.14),transparent);border-radius:4px}.quote strong{color:var(--ez-text);font-size:1.75rem;font-weight:800;line-height:1.2;font-variant-numeric:tabular-nums}.quote small{font-size:.85rem}.quote span,.quote em{font-size:.78rem}.quote em{color:var(--ez-muted);font-style:normal}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}summary{cursor:pointer;min-height:44px;align-content:center}.agree{color:#87e8ac}.oppose{color:#ff9e9e}ul{padding-left:1.2em}li{margin:5px 0}a{text-decoration:underline}`}</style></section>;
}
