"use client";
import {useEffect,useState} from "react";
import {LineHistory} from "./NflPropContext";
import type {Observation} from "../lib/nflPropObservations";
import type {Replay} from "../lib/nflPracticeReplay";
import type {Focus} from "../lib/nflEditorialFindings";
import {WhyItFits,time} from "./PropEvidence";
import PlayerPortrait from "./PlayerPortrait";
// The immutable 12:41 p.m. Work batch was made before kickoff but added to the site later.
// Keep it in display only: it must never enter the pregame picks or settlement ledgers.
const lateWorkDec13 = [
  {
    "matchup": "TB at BAL",
    "picks": [
      {
        "team": "TB",
        "player": "Emeka Egbuka",
        "side": "Over",
        "line": 3.5,
        "market": "receptions",
        "grade": "A−",
        "book": "DraftKings",
        "why": "Baltimore allows 9.31 yards per target to wide receivers. Egbuka averaged 7.5 targets over 10 games; Chris Godwin was inactive."
      }
    ]
  },
  {
    "matchup": "NO at CAR",
    "picks": [
      {
        "team": "CAR",
        "player": "Chuba Hubbard",
        "side": "Over",
        "line": 84.5,
        "market": "rushing yards",
        "grade": "A−",
        "book": "FanDuel",
        "why": "New Orleans allows opposing backs 106.8 rushing yards per game. Work expected 21–24 carries."
      }
    ]
  },
  {
    "matchup": "CHI at MIA",
    "picks": [
      {
        "team": "CHI",
        "player": "Rome Odunze",
        "side": "Over",
        "line": 3.5,
        "market": "receptions",
        "grade": "B+",
        "book": "DraftKings",
        "why": "Odunze had at least four catches in each of his previous five games. Colston Loveland was inactive."
      }
    ]
  },
  {
    "matchup": "KC at CIN",
    "picks": [
      {
        "team": "KC",
        "player": "Travis Kelce",
        "side": "Over",
        "line": 3.5,
        "market": "receptions",
        "grade": "B+",
        "book": "DraftKings",
        "why": "Cincinnati allows 5.5 tight end catches per game. Kelce played 91% of snaps in his previous game."
      },
      {
        "team": "CIN",
        "player": "Joe Burrow",
        "side": "Under",
        "line": 275.5,
        "market": "passing yards",
        "grade": "B",
        "book": "FanDuel",
        "why": "Kansas City allows 201 passing yards per game and 6.1 yards per attempt; high comeback volume is the main risk."
      }
    ]
  },
  {
    "matchup": "TEN at DET",
    "picks": [
      {
        "team": "DET",
        "player": "Amon-Ra St. Brown",
        "side": "Over",
        "line": 85.5,
        "market": "receiving yards",
        "grade": "B+",
        "book": "FanDuel",
        "why": "Tennessee allows 202.9 receiving yards per game to opposing wide receivers. St. Brown had 116 targets through 12 games."
      }
    ]
  },
  {
    "matchup": "IND at PHI",
    "picks": [
      {
        "team": "PHI",
        "player": "DeVonta Smith",
        "side": "Over",
        "line": 69.5,
        "market": "receiving yards",
        "grade": "B",
        "book": "FanDuel",
        "why": "Indianapolis allows 9.26 yards per target to receivers. Dallas Goedert was inactive."
      }
    ]
  },
  {
    "matchup": "ATL at CLE",
    "picks": [
      {
        "team": "CLE",
        "player": "Jerry Jeudy",
        "side": "Over",
        "line": 1.5,
        "market": "receptions",
        "grade": "B−",
        "book": "DraftKings",
        "why": "Jeudy reached two catches in four of his previous five games, but his playing time remains a risk."
      }
    ]
  }
];
const lateWorkAddedAt = "2026-12-13T18:09:10.976Z";
const lateWorkKickoff = "2026-12-13T18:00:00Z";
function angleLabel(player:string,angle:string) {
  const prefix=player+" ";
  if(!angle.toLowerCase().startsWith(prefix.toLowerCase())) return angle;
  const label=angle.slice(prefix.length);
  return label.charAt(0).toUpperCase()+label.slice(1);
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
  const datedLate = date === "2026-12-13" && Date.now() >= Date.parse(lateWorkAddedAt) ? lateWorkDec13 : [];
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
    {failed?<p role="alert">Scouting is unavailable.</p>:rows===null?<p role="status">Loading scouting…</p>:!rows.length?(archive || datedLate.length ?null:<p>No player props with a sourced line for this date.</p>):
    [...groups.entries()].map(([event,group])=><section className="game" key={event}>
      <h4>{event.split("_").slice(2).join(" at ")} <small>{time(group[0].kickoff)}</small></h4>
      <ol>{group.map(({finding:f,pick:p,player,playerId,image,team})=><li key={f?.id??p!.id} value={f?.rank}>
        <article><header><PlayerPortrait team={team} id={playerId} name={player} image={image}/>
          <div className="identity"><strong>{player}</strong><span>{angleLabel(player,f?.angle??p!.market)}</span></div>
          {f ? <b aria-label={"Matchup grade "+f.grade}>{f.grade}</b> : <small>Ungraded</small>}</header>
          {p && <p>Analyst Pick · {p.side} {p.line} {p.market}{p.odds!==undefined?` · ${p.odds>0?"+":""}${p.odds} at ${p.book}`:""}</p>}
          <LineHistory observations={observations} eventId={event} playerId={playerId} market={f?.market??p!.market}
            scouting={!p && f ? angleLabel(player,f.angle) : undefined}/>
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

    {datedLate.map(group=><section className="game" key={group.matchup}>
      <h4>{group.matchup} <small>{time(lateWorkKickoff)}</small></h4>
      <ol>{group.picks.map(p=><li key={p.player}><article>
        <header><PlayerPortrait team={p.team} name={p.player}/><div className="identity"><strong>{p.player}</strong><span>{p.side} {p.line} {p.market}</span></div>
          <b aria-label={"Matchup grade "+p.grade}>{p.grade}</b></header>
        <p className="hint">{p.book} · Reported</p>
        <WhyItFits why={p.why} sections={[]} sources={<p>Astra 6.3’s 12:41 p.m. ET pregame report. Added to this board after kickoff; not part of the pregame record.</p>}/>
      </article></li>)}</ol>
    </section>)}
    <style jsx>{`section,ol,li,article{min-width:0;max-width:100%;box-sizing:border-box}section[aria-label="Matchup shortlist"]{width:100%;overflow-wrap:anywhere}.archive{border-left:2px solid #597b98;padding-left:10px}.archive>h4{text-transform:uppercase;letter-spacing:.045em}h3{margin:20px 0 4px;font-size:1.25rem;color:var(--props-blue);letter-spacing:-.015em}h4{font-size:1.16rem;line-height:1.35;color:var(--props-blue);font-weight:750}.hint,small{color:var(--ez-muted);font-weight:500}.hint{font-size:.84rem}.game h4{display:flex;gap:6px 12px;flex-wrap:wrap;align-items:center}ol{padding-left:1.65rem}li{margin:8px 0}li::marker{color:var(--ez-muted);font-weight:750}article{min-width:0;overflow-wrap:anywhere;border:1px solid var(--ez-border);border-radius:14px;padding:12px;background:var(--ez-panel)}header{display:flex;gap:10px;align-items:center}.identity{flex:1;min-width:0;display:grid;gap:2px}.identity strong{font-size:1.2rem;font-weight:780;line-height:1.2;letter-spacing:-.015em}.identity span{color:var(--props-cyan);font-size:.94rem;line-height:1.4}.labels{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.labels span,b{border:1px solid var(--ez-border);border-radius:8px;padding:3px 7px}.labels span{font-size:.77rem}b{color:#abefce}summary{min-height:44px;align-content:center;cursor:pointer}details p{margin:4px 0 10px}a{text-decoration:underline}small{font-size:.78rem}`}</style>
  </section>;
}
