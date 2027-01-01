"use client";
import { nflAstraWindow, nflAstraRecoveryDue } from "../lib/nflAstraTiming";
import CoverProbability from "./CoverProbability";
import { NFL_ASTRA, NFL_ASTRA_HASH, nflAstraContextHash, qualifies } from "../lib/nflAstraPolicy";
import { TeamLogoName } from "./TeamLogoName";
import { displayFinalForRow } from "../lib/slateDisplayFinals";
import { useSlateDisplayFinals } from "./SlateDisplayFinals";
import { nflTrendTeamKey as team } from "../lib/nflTrendIdentity";
import { nflPendingForDisplay, type Card, type PendingCard, type Result, type ContextReceipt } from "./useNflGradeDecisions";

type Row=Record<string,string>;
const signed=(line:number)=>line>0?"+"+line:String(line);
const eastern=(t:string)=>new Date(t).toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"America/New_York"});
const points=(x:number)=>Math.abs(x)>0&&Math.abs(x)<.005?"<0.01":Math.abs(x).toFixed(2);

// The API has already verified the immutable pregame receipt. Recovery has a
// different save deadline from ordinary locks, but never a post-kickoff input.
function publishedTiming(c:Card) {
  const tip=Date.parse(c.tipoff), quote=Date.parse(c.confirmedAt), published=Date.parse(c.publishedAt);
  const window=nflAstraWindow(tip);
  if(c.source!=="Recovered pregame lock") return c.evidence?.archiveRecovered!==true &&
    published>=window.publishEarliest && quote<=published && published<=window.deadline;
  const seal=Date.parse(c.sealedAt||"");
  // Recovered publication can use either a recovered seal or an existing
  // ordinary seal. Preserve the original source and clocks in both cases.
  return nflAstraRecoveryDue(c.date,tip,published) && published<=Date.now() && quote<tip && quote<=seal && seal<=published
    && (c.evidence?.archiveRecovered===true
      ? nflAstraRecoveryDue(c.date,tip,seal)
      : quote>=window.earliest && seal<=window.decision);
}

export function matchesAstra(c:Card|PendingCard,r:Row,receipt?:ContextReceipt) {
  const saved="expiresAt" in c && c.displayOnly===true && c.savedDisplay===true;
  const time=String(r["Game Time"]||"").trim();
  const pinned=nflAstraContextHash(c.date);
  const fixtures=receipt?.games.filter(g=>g.id===c.gameId);
  const dynamicMatch=receipt?.date===c.date && /^[a-f0-9]{64}$/.test(receipt.hash) &&
    receipt.hash===c.contextHash && Date.parse(receipt.frozenAt)<=Date.parse(c.confirmedAt) &&
    Date.parse(c.confirmedAt)<Date.parse(c.tipoff) && fixtures?.length===1 &&
    Date.parse(fixtures[0].tip)===Date.parse(c.tipoff) && team(fixtures[0].home)===team(c.home) && team(fixtures[0].away)===team(c.away);
  return c.policy===NFL_ASTRA && c.hash===NFL_ASTRA_HASH && !!c.contextHash && (pinned ? c.contextHash===pinned : dynamicMatch)
    && c.date===r.Date && r["Game ID"]===c.gameId
    && team(c.home)===team(r["Home Team"]) && team(c.away)===team(r["Away Team"])
    && (/(?:Z|[+-]\d\d:\d\d)$/.test(time)?Date.parse(time)===Date.parse(c.tipoff):eastern(c.tipoff).toLowerCase()===time.toLowerCase())
    && /^[a-f0-9]{64}$/.test(c.proof||"") && c.evidence?.market?.source==="ScoresAndOdds"
    && c.evidence.market.paired>=2 && c.projections?.length===2
    && ("expiresAt" in c || c.evidence.builder?.phase!=="early" || c.evidence.builder.availabilityUnconfirmed===true)
    && ("expiresAt" in c ? c.expiresAt<=Date.parse(c.tipoff)-(c.displayOnly===true?0:900000) && c.expiresAt>Date.parse(c.confirmedAt)
      : publishedTiming(c))
    && c.projections[0].market==="Spread" && c.projections[1].market==="Total"
    && c.markets.length===c.projections.filter(p=>p.qualified).length && c.projections.every(p=>
      Number.isFinite(p.edge) && Number.isFinite(p.projection) && Number.isFinite(p.line)
      && p.probability>=.5 && p.probability<=1
      && p.qualified===(saved ? false : p.side!=="Pass" && qualifies(p.market,p.edge,p.probability))
      && (p.market==="Spread" ? p.side===(p.edge>0?c.home:p.edge<0?c.away:"Pass")
        && p.line===Math.sign(p.edge)*c.evidence!.homeLine : p.side===(p.edge>0?"Over":p.edge<0?"Under":"Pass")
        && p.line===c.evidence!.total)
      && (!p.qualified || c.markets.some(m=>m.market===p.market&&m.grade==="Primary"&&m.side===p.side&&m.edge===p.edge&&m.line===p.line)));
}

export default function NflAstraCard({row,time,status,view,error,now,stale,unique}:{
  row:Row;time:string;status:string;view:Result|null;error:boolean;now:number;stale:boolean;unique:boolean;
}){
  const final=displayFinalForRow(useSlateDisplayFinals(),row);
  const id=row["Game ID"],away=row["Away Team"],home=row["Home Team"];
  // Dated archives use native IDs. The independent final can bind that exact row to ESPN.
  // The normal receipt check still requires the original date, kickoff, ordered teams and evidence.
  const receiptRow=final ? {...row,"Game ID":final.sourceGameId} : row;
  const published=view?.decisions.filter(c=>c.gameId===receiptRow["Game ID"])||[];
  const pending=view?.enabled && !stale && !final && !status && row.Completed==="FALSE"
    && !/delay|cancel|postpon|live|suspend/i.test(row.Status||"")
    ?nflPendingForDisplay(view,now).filter(c=>c.gameId===id):[];
  const saved=view?.enabled && !final && !status && row.Completed==="FALSE" &&
    !/delay|cancel|postpon|live|suspend/i.test(row.Status||"")
    ? (view.displaySavedProjections||[]).filter(c=>c.gameId===id && c.displayOnly===true && c.savedDisplay===true &&
      c.expiresAt>now && now<Date.parse(c.tipoff) && Date.parse(c.confirmedAt)<=now):[];
  const choices=published.length?published:pending.length?pending:saved;
  const c=unique && choices.length===1 && matchesAstra(choices[0],receiptRow,view?.contextReceipt) ? choices[0] : undefined;
  const savedAstra=c && "expiresAt" in c && c.savedDisplay===true;
  const [s,t]=c?.projections||[];
  const unavailable=error?"Astra projections temporarily unavailable":!view?"Checking Astra pregame inputs…"
    :stale?"Waiting for fresh Astra game data":view.unavailable?.find(r=>r.gameId===id)?.reason||"No verified pregame projection";
  const finalAway=final?.awayScore??(row["Away Score"]||row["Actual Away"]);
  const finalHome=final?.homeScore??(row["Home Score"]||row["Actual Home"]);
  const hasFinal=(final||status==="Final") && finalAway!=null && finalHome!=null;
  return <article className="nflAstra" data-game-id={id} data-primary={!!c?.markets.length} aria-label={away+" at "+home}>
    <div className="nflAstraMeta"><span>{time}</span><span>{final?"Final":status||(c?view?.preview?"Preview":published.length?"Pregame lock":savedAstra?"Saved Astra projection":"Pending":"Awaiting inputs")}</span></div>
    <div className="nflAstraScore"><span>Matchup</span><span>Projected</span>{hasFinal&&<span>Final</span>}</div>
    {[away,home].map((club,i)=><div key={club} className="nflAstraScore">
      <TeamLogoName sport="NFL" team={club} compact/>
      <strong>{s&&t?((t.projection+(i?1:-1)*s.projection)/2).toFixed(1):"—"}</strong>
      {hasFinal&&<strong>{i?finalHome:finalAway}</strong>}
    </div>)}
    {c && c.evidence ? <>
      {!("expiresAt" in c) && c.source==="Recovered pregame lock" && <p className="nbaSmall">Recovered pregame lock · Quote {eastern(c.confirmedAt)} ET · Saved {eastern(c.publishedAt)} ET</p>}
      {c.evidence.builder.availabilityUnconfirmed===true && <p className="nbaSmall">Astra · Final market verified · Inactive report unconfirmed</p>}
      {"expiresAt" in c && c.displayOnly===true && <p className="nbaSmall">{savedAstra?"Saved Astra · Fresh quote pending":"Pending preview"} · Quote {eastern(c.confirmedAt)} ET · Not locked</p>}
      <div className="nflAstraMarkets">{c.projections!.map(p=><section key={p.market} aria-label={p.market+" projection"}>
        <div className="nflAstraLabel">{p.market}{p.qualified&&<span>{published.length ? "Graded Play" : "Pending"}</span>}</div>
        <strong>{p.side==="Pass"?"No side":p.side+" "+(p.market==="Spread"?signed(p.line):p.line)}</strong>
        <div>{points(p.edge)} pt edge{p.market === "Total" && p.side !== "Pass" && <CoverProbability value={p.probability}/>}</div>
      </section>)}</div>
      <details><summary>Matchup details</summary>
        <p>NFL Astra · {c.evidence.market.source} · {eastern(c.confirmedAt)} ET · {c.evidence.market.paired} paired observations</p>
        <p>{c.evidence.builder.phase==="early"?"Early":"Pregame"} build · {eastern(c.evidence.builder.build)} ET · Team cutoff {c.evidence.cutoff}</p>
        {c.projections!.map(p=><p key={p.market}>{p.market} · {p.side} {(100*p.probability).toFixed(2)}% if decided · Push {(100*p.push).toFixed(2)}%</p>)}
      </details>
    </>:<p role="status">{unavailable}</p>}
  </article>;
}
