"use client";
import {useEffect,useState,type ReactNode} from "react";
import {LineHistory} from "./NflPropContext";
import type {Observation} from "../lib/nflPropObservations";
import type {Replay} from "../lib/nflPracticeReplay";
import type {Focus,EvidenceBlock} from "../lib/nflEditorialFindings";
import PlayerPortrait from "./PlayerPortrait";
function angleLabel(player:string,angle:string) {
  const prefix=player+" ";
  if(!angle.toLowerCase().startsWith(prefix.toLowerCase())) return angle;
  const label=angle.slice(prefix.length);
  return label.charAt(0).toUpperCase()+label.slice(1);
}
function time(stamp:string) {
  return new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(stamp));
}
type EvidenceSection = {title:string; block:EvidenceBlock; retrievedAt?:string};

function WhyItFits({why,sample,sections=[],caveat,sources}:{
  why:string; sample?:string; sections?:EvidenceSection[]; caveat?:string; sources?:ReactNode;
}) {
  return <details className="analysis"><summary>Why it fits</summary>
    <div className="reading">
      <p className="rationale">{why}</p>
      {sample && <p className="sample">{sample}</p>}
      {sections.map(({title,block})=><section key={title}>
        <h5>{title}</h5>
        <dl>{block.metrics.map((metric,i)=><div key={i}>
          <dt>{metric.label}</dt><dd><strong>{metric.value}</strong>
            {metric.rank!==undefined && <span> · #{metric.rank} of {metric.outOf}</span>}
            <small>{metric.sample}</small></dd>
        </div>)}</dl>
      </section>)}
      {caveat && <section className="risk"><h5>What could hurt it</h5><p>{caveat}</p></section>}
      <details className="references"><summary>Sources and review</summary>
        {sections.map(({title,block,retrievedAt})=><p key={title}><a href={block.source}>{title} source</a><br/>
          {retrievedAt?"Evidence through ":"Observed "}{time(block.observedAt)}{retrievedAt && <><br/>Retrieved {time(retrievedAt)}</>}</p>)}
        {sources}
      </details>
    </div>
    <style jsx>{`
      summary{min-height:44px;align-content:center;cursor:pointer}
      summary:focus-visible,a:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      .reading{max-width:68ch;font-size:1rem;line-height:1.55;overflow-wrap:anywhere;padding-bottom:4px}
      .reading p{margin:0}.sample,dd small,.references{color:var(--ez-muted)}
      .sample,dd small{font-size:.9rem}.reading .sample{margin-top:8px}
      section,.references{border-top:1px solid var(--ez-border);margin-top:16px;padding-top:12px}
      .analysis>summary{color:var(--props-blue);font-weight:700}
      h5{color:var(--props-blue);font-size:1.15rem;font-weight:760;line-height:1.4;margin:0 0 8px}dl,dt,dd{margin:0}
      section+section:not(.risk) h5{color:var(--props-cyan)}
      .risk h5{color:var(--props-amber)}
      dd strong{font-size:1.14rem;line-height:1.4;font-weight:730;font-variant-numeric:tabular-nums;color:var(--ez-text)}
      dl>div+div{margin-top:12px}dd small{display:block}dd span{font-size:.9rem}
      .references{font-size:.9rem;padding-top:0}.references p,.references :global(p){margin:0 0 10px}
      a,.references :global(a){color:inherit;text-decoration:underline;text-underline-offset:2px}
    `}</style>
  </details>;
}
export default function NflAnalystPicks({date,revision}:{date:string;revision:number}) {
  const [observations,setObservations]=useState<Observation[]>([]);
  const [archive,setArchive]=useState<{replay:Replay;images:Record<string,string>}|null>(null);
  const [rows,setRows]=useState<Focus[]|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/nfl-analyst-picks?date="+encodeURIComponent(date),{cache:"no-store",signal:controller.signal})
      .then(async response=>{
        const body=await response.json();
        if(!response.ok || !body.ok || body.date!==date || !Array.isArray(body.rows) ||
          body.rows.some((r:Focus)=>(r.finding?.date??r.pick?.date)!==date)) throw Error();
        if(!controller.signal.aborted){setRows(body.rows);setObservations(body.observations??[]);setArchive(body.replay?{replay:body.replay,images:body.replayImages??{}}:null);setFailed(false);}
      }).catch(()=>{if(!controller.signal.aborted){setRows(null);setArchive(null);setFailed(true);}});
    return ()=>controller.abort();
  },[date,revision]);
  const groups=new Map<string,Focus[]>();
  for(const row of rows??[]) {
    const group=groups.get(row.eventId);
    if(group) group.push(row); else groups.set(row.eventId,[row]);
  }
  return <section aria-label="Matchup shortlist"><h3>What to focus on</h3>
    <p className="hint">Grades describe matchup fit. Scouting angles become official only when labeled Analyst Pick.</p>
    {archive && <section className="archive" aria-label="Retrospective practice replay">
      <h4>Retrospective practice replay</h4><p>Slate {archive.replay.date} · Generated {time(archive.replay.generatedAt)} · Reviewed by {archive.replay.reviewer}</p>
      <p>This reconstruction uses pregame evidence. The workflow first recorded these angles after kickoff. Practice angles have no pick record or settlement.</p>
      {[...archive.replay.games].sort((a,b)=>Date.parse(a.kickoff)-Date.parse(b.kickoff) || a.eventId.localeCompare(b.eventId)).map(g=><section key={g.eventId}><h4>{g.eventId.split("_").slice(2).join(" at ")} <small>{time(g.kickoff)}</small></h4>
      {g.passReason?<p>Reviewed · {g.passReason}</p>:<ol>{[...g.findings].sort((a,b)=>a.rank-b.rank).map(f=><li key={f.rank} value={f.rank}><article>
      <header><PlayerPortrait team={f.team} name={f.player} id={f.playerId} image={archive.images[g.eventId+"|"+f.playerId]}/><div className="identity"><strong>{f.player}</strong><span>{angleLabel(f.player,f.angle)}</span></div><b aria-label={"Matchup grade "+f.grade}>{f.grade}</b></header>
      <div className="labels"><span>{f.support}</span><span>Practice angle</span></div><WhyItFits why={f.why} caveat={f.caveat} sections={[
        {title:"What "+g.eventId.split("_").slice(2).find(t=>t!==f.team)+" allows",block:{...f.defense,observedAt:f.defense.asOf},retrievedAt:f.defense.retrievedAt},
        {title:f.player+" usage",block:{...f.usage,observedAt:f.usage.asOf},retrievedAt:f.usage.retrievedAt}
      ]}/></article></li>)}</ol>}</section>)}</section>}
    {archive && !!rows?.length && <h4>Pregame editorial record</h4>}
    {failed?<p role="alert">Scouting is unavailable.</p>:rows===null?<p role="status">Loading scouting…</p>:!rows.length?(archive?null:<p>No reviewed matchup findings or picks for this date.</p>):
    [...groups.entries()].map(([event,group])=><section className="game" key={event}>
      <h4>{event.split("_").slice(2).join(" at ")} <small>{time(group[0].kickoff)}</small></h4>
      <ol>{group.map(({finding:f,pick:p,player,playerId,image,team})=><li key={f?.id??p!.id} value={f?.rank}>
        <article><header><PlayerPortrait team={team} id={playerId} name={player} image={image}/>
          <div className="identity"><strong>{player}</strong><span>{angleLabel(player,f?.angle??p!.market)}</span></div>
          {f ? <b aria-label={"Matchup grade "+f.grade}>{f.grade}</b> : <small>Ungraded</small>}</header>
          {p && <p>Analyst Pick · {p.side} {p.line} {p.market}{p.odds!==undefined?` · ${p.odds>0?"+":""}${p.odds} at ${p.book}`:""}</p>}
          {!p && !observations.some(o=>o.kind==="market" && o.eventId===event && o.playerId===playerId && o.market===f?.market) && <small>No confirmed line</small>}
          <LineHistory observations={observations} eventId={event} playerId={playerId} market={f?.market??p!.market}/>
          <WhyItFits why={f?.why??p!.why} sample={f?.sample??p!.evidence.sample} caveat={f?.caveat}
            sections={f?[
              {title:"What "+event.split("_").slice(2).find(t=>t!==f.team)+" allows",block:f.defense},
              {title:player+" usage",block:f.usage}
            ]:[]} sources={<>
            {f && <p><a href={f.source}>Scouting reference</a> · {time(f.observedAt)}<br/>Reviewed by {f.reviewer} · {time(f.reviewedAt)}</p>}
            {p && <><p>{p.status} · Selected by {p.analyst} · Reviewed by {p.reviewer} · {time(p.reviewedAt)}</p>
            <p><a href={p.source}>Line reference</a> · {time(p.quotedAt)}<br/><a href={p.evidence.source}>Selection evidence</a> · {time(p.evidence.observedAt)}</p>
            {p.resultSource && <p><a href={p.resultSource}>Result reference</a> · {p.actual==null?p.voidReason:`Final stat ${p.actual}`} · {p.resultReviewer} · {time(p.resultAt!)}</p>}</>}
          </>}/>
        </article></li>)}</ol></section>)}
    <style jsx>{`section,ol,li,article{min-width:0;max-width:100%;box-sizing:border-box}section[aria-label="Matchup shortlist"]{width:100%;overflow-wrap:anywhere}.archive{border-left:2px solid #597b98;padding-left:10px}.archive>h4{text-transform:uppercase;letter-spacing:.045em}h3{margin:20px 0 4px;font-size:1.25rem;color:var(--props-blue);letter-spacing:-.015em}h4{font-size:1.16rem;line-height:1.35;color:var(--props-blue);font-weight:750}.hint,small{color:var(--ez-muted);font-weight:500}.hint{font-size:.84rem}.game h4{display:flex;gap:6px 12px;flex-wrap:wrap;align-items:center}ol{padding-left:1.65rem}li{margin:8px 0}li::marker{color:var(--ez-muted);font-weight:750}article{min-width:0;overflow-wrap:anywhere;border:1px solid var(--ez-border);border-radius:14px;padding:12px;background:var(--ez-panel)}header{display:flex;gap:10px;align-items:center}.identity{flex:1;min-width:0;display:grid;gap:2px}.identity strong{font-size:1.2rem;font-weight:780;line-height:1.2;letter-spacing:-.015em}.identity span{color:var(--props-cyan);font-size:.94rem;line-height:1.4}.labels{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.labels span,b{border:1px solid var(--ez-border);border-radius:8px;padding:3px 7px}.labels span{font-size:.77rem}b{color:#abefce}summary{min-height:44px;align-content:center;cursor:pointer}details p{margin:4px 0 10px}a{text-decoration:underline}small{font-size:.78rem}`}</style>
  </section>;
}
