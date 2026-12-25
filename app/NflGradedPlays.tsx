"use client";
import { matchesAstra } from "./NflAstraCard";
import { useNflGradeDecisions,nflPendingForDisplay,type Card,type PendingCard } from "./useNflGradeDecisions";
import { usePendingGradeClock } from "./usePendingGradeClock";
import { nflTrendTeamKey } from "../lib/nflTrendIdentity";

const time=(stamp:string)=>new Date(stamp).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit",timeZoneName:"short"});
function displayClock(tip:string,display:string) {
  if(/(?:Z|[+-]\d\d:\d\d)$/.test(display)) return Date.parse(tip)===Date.parse(display);
  return new Date(tip).toLocaleTimeString("en-US",{timeZone:"America/New_York",hour:"numeric",minute:"2-digit"}).toLowerCase()===String(display||"").trim().toLowerCase();
}
export default function NflGradedPlays({date,slate,boardStale}:{date:string;slate:Record<string,string>[];boardStale:boolean}) {
  const {view,error}=useNflGradeDecisions(date);
  const matchesSlate=(c:Card|PendingCard)=>slate.some(g=>(!c.projections || (slate.filter(x=>x["Game ID"]===c.gameId).length===1 && matchesAstra(c,g,view?.contextReceipt))) && g.Date===c.date && g["Game ID"]===c.gameId && displayClock(c.tipoff,g["Game Time"])
    && nflTrendTeamKey(g["Away Team"])===nflTrendTeamKey(c.away) && nflTrendTeamKey(g["Home Team"])===nflTrendTeamKey(c.home)
    && (!("expiresAt" in c) || (g.Completed==="FALSE" && !/final|progress|live|cancel|postpon|suspend|delay/i.test(g.Status||""))));
  const decisions=view?.decisions||[], cards=decisions.filter(matchesSlate);
  const now=usePendingGradeClock([...(view?.pendingAdjustedGrades||[]),...(view?.displayPendingPreviews||[])]);
  const pending=nflPendingForDisplay(view,now).filter(c=>!boardStale && matchesSlate(c) && !decisions.some(d=>d.gameId===c.gameId));
  const grades=[...cards,...pending].sort((a,b)=>Date.parse(a.tipoff)-Date.parse(b.tipoff)).flatMap(c=>c.markets.map(m=>({c,m})));
  return <section className="panel" aria-label="NFL Graded Plays"><h2>NFL Graded Plays</h2><p>Full-game spreads and totals · {date}</p>
    {grades.map(({c,m})=><article className="astraGradeTile" data-primary={!("expiresAt" in c)} key={c.gameId+m.market}>
      {"expiresAt" in c && <strong className="basketballGradePending">Pending</strong>}{" "}
      <strong>{m.grade==="Primary"?("expiresAt" in c && c.displayOnly ? "Pending Grade":"Graded Play"):("expiresAt" in c ? "Provisional" : "Grade")+" "+m.grade} · {m.side} {m.market==="Spread" && m.line>0?"+":""}{m.line}</strong>
      <div>{c.away} at {c.home} · {m.market} · {Math.abs(m.edge).toFixed(2)}-point model edge</div>
      <small>{"expiresAt" in c ? (c.displayOnly?"Pending preview · Not locked · Quote ":"Line checked ")+time(c.confirmedAt) : c.source+" · Quote "+time(c.confirmedAt)+" · Graded "+time(c.publishedAt)}</small></article>)}
    {!grades.length && <p role="status">{error?"Grade receipts are temporarily unavailable.":!view?"Loading grade receipts…":!view.enabled?"Model grades are paused.":cards.length?"No spread or total reached a grade in the verified decisions.":"No verified NFL grade decision for this slate yet."}</p>}
  </section>;
}
