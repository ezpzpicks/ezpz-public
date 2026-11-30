"use client";
import {useEffect,useRef,useState,type ReactNode} from "react";
type Entry={eventId:string;playerId:string;player:string;date:string;market:string;grade:string;basis:string;status:string;
 quote?:{source:string;side:string;line:number;book:string;observedAt:string};final?:{actual:number|null;source:string;reason?:string}};
function PropRecords({sport}:{sport:string}){
 const [rows,setRows]=useState<Entry[]|null>(null),[failed,setFailed]=useState(false);
 const [market,setMarket]=useState(""),[grade,setGrade]=useState("");
 useEffect(()=>{
  const ctrl=new AbortController();
  fetch("/api/editorial-prop-records?sport="+sport,{signal:ctrl.signal}).then(async r=>{
   if(!r.ok)throw Error();const data=await r.json();if(!data.ok||data.sport!==sport)throw Error();setRows(data.rows);
  }).catch(()=>{if(!ctrl.signal.aborted)setFailed(true)});return ()=>ctrl.abort();
 },[sport]);
 const filtered=(rows??[]).filter(r=>(!market||r.market===market)&&(!grade||r.grade===grade));
 return <section className="prRecords" aria-label="Editorial player prop records"><h2>Player Props records</h2>
 <p>Live scouting · first eligible pregame main line per finding</p>
 {failed?<p role="alert">Prop records unavailable.</p>:!rows?<p role="status">Loading prop records…</p>:<>
 <div className="prFilters">{([["Market type","market",market,setMarket],["Matchup grade","grade",grade,setGrade]] as const).map(([label,key,value,set])=>
 <label key={key}>{label}<select value={value} onChange={e=>set(e.target.value)}><option value="">All {key==="grade"?"grades":"markets"}</option>
 {[...new Set(rows.map(r=>r[key]))].sort().map(v=><option key={v}>{v}</option>)}</select></label>)}</div>
 <div className="prGroups" aria-live="polite">{["Verified","Reported"].map(basis=>{
 const group=filtered.filter(r=>r.basis===basis),count=(status:string)=>group.filter(r=>r.status===status).length;
 const w=count("Win"),l=count("Loss"),p=count("Push");
 return <section key={basis}><h3>{basis==="Reported"?"Reported-only lines":"Book-verified lines"}</h3><strong>{w}–{l}–{p}</strong> W–L–P
 <p>{w+l+p} graded · {count("Pending")} pending · {group.length-w-l-p-count("Pending")} excluded</p>
 {w+l>0 && <small>{(100*w/(w+l)).toFixed(1)}% wins from {w+l} decisions</small>}</section>})}</div>
 {filtered.some(r=>r.basis==="Unlined")&&<p>{filtered.filter(r=>r.basis==="Unlined").length} without an eligible line</p>}
 <details><summary>Scouting history ({filtered.length})</summary>{filtered.length?filtered.map(r=><article key={[r.eventId,r.playerId,r.market].join("|")}>
 <strong>{r.player}</strong> · {r.grade}<p>{r.date} · {r.market} · {r.status}</p>
 {r.quote&&<p>{r.quote.side} {r.quote.line} · {r.quote.book} · {r.basis} <a href={r.quote.source}>Pregame source</a><small>Observed {new Date(r.quote.observedAt).toISOString().replace("T"," ").slice(0,16)} UTC</small></p>}
 {r.final&&<p>{r.final.reason??"Final stat "+r.final.actual} · <a href={r.final.source}>Official result</a></p>}</article>):<p>No matching scouting records.</p>}</details>
 </>}</section>;
}
export default function RecordsSurface({sport,official,children}:{sport:string;official:ReactNode;children:ReactNode}){
 const root=useRef<HTMLDivElement>(null);
 useEffect(()=>{
 const el=root.current;if(!el)return;
 const label=()=>el.querySelectorAll("table").forEach(t=>{
 const headers=Array.from(t.tHead?.rows[t.tHead.rows.length-1]?.cells??[]).map(c=>c.textContent?.trim()??"");
 if(!headers.length)return;
 for(const body of Array.from(t.tBodies))for(const row of Array.from(body.rows))for(const [i,cell] of Array.from(row.cells).entries())cell.dataset.recordLabel=headers[i]??"";
 });
 label();const observer=new MutationObserver(label);observer.observe(el,{subtree:true,childList:true,characterData:true});return ()=>observer.disconnect();
 },[]);
 return <div ref={root} className="recordsSurface">{official}{(sport==="NBA"||sport==="NFL")&&<PropRecords key={sport} sport={sport}/>}
 {children}</div>;
}
