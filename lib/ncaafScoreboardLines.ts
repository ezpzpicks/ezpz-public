import { collegeSourceId } from "./collegeSourceIdentity";
import { parseHTML } from "linkedom";
import { COLLEGE_FOOTBALL_TEAMS } from "./collegeFootballTeamAliases";
import { ncaafDisplayDate,ncaafLineAge,type NcaafLine } from "./ncaafScoreboardView";
import { ncaafKickoffEpoch,storedSnapshotEpoch } from "./footballWeeklyMarket";
type Row=Record<string,string>;
const SCOREBOARD="https://www.scoresandodds.com";
const key=(s:string)=>s?.toLowerCase().replace(/[^a-z0-9]/g,"")||"";
const aliases=new Map<string,Set<number>>();
COLLEGE_FOOTBALL_TEAMS.forEach((teams,i)=>teams.forEach(team=>{
  const k=key(team), ids=aliases.get(k)??new Set<number>();
  ids.add(i); aliases.set(k,ids);
}));
function sameTeam(a:string,b:string) {
  const aId=collegeSourceId("NCAAF",a),bId=collegeSourceId("NCAAF",b);
  if(aId || bId) return aId!==null && aId===bId;
  const x=key(a),y=key(b);
  const ax=aliases.get(x),by=aliases.get(y);
  return !!x && !!y && ax?.size===1 && by?.size===1 && [...ax][0]===[...by][0];
}
function number(value:unknown) {
  if (typeof value==="string" && value.trim()!=="") {
    const result=Number(value); if(Number.isFinite(result)) return result;
  }
  return NaN;
}
export function hasNcaafSplitPair(rows:Row[], game:Row, market:"Spread"|"Total", now:number) {
  const tip=Date.parse(game["Source Game Time"]);
  const pairs=rows.filter(r=>r.Date===(game.Date||game["Game Date"]) && r.Source==="ScoresAndOdds" && r.Market===market
    && /^(LIVE|FINAL_PREGAME)$/.test(r["Snapshot Status"]) && ncaafKickoffEpoch(r.Date,r["Game Time"])===tip
    && ((sameTeam(r["Away Team"],game["Away Team"]) && sameTeam(r["Home Team"],game["Home Team"]))
      || (game["Neutral Site"]==="TRUE" && sameTeam(r["Home Team"],game["Away Team"]) && sameTeam(r["Away Team"],game["Home Team"])))
    && storedSnapshotEpoch(r["Updated At"])<=now && now-storedSnapshotEpoch(r["Updated At"])<ncaafLineAge
    && ["Current Bets %","Current Handle %"].every(k=>number(r[k])>=0 && number(r[k])<=100));
  if(pairs.length!==2 || pairs[0]["Updated At"]!==pairs[1]["Updated At"]) return false;
  const [a,b]=pairs, x=number(a.Line),y=number(b.Line);
  if(market==="Total") return x>0 && x===y && [a.Side,b.Side].every(s=>/^(over|under)$/i.test(s))
    && a.Side.toLowerCase()!==b.Side.toLowerCase();
  return Math.abs(x+y)<1e-6 && ((sameTeam(a.Selection,game["Away Team"]) && sameTeam(b.Selection,game["Home Team"]))
    || (sameTeam(b.Selection,game["Away Team"]) && sameTeam(a.Selection,game["Home Team"])));
}
function one(scope:ParentNode, selector:string) {
  const els=scope.querySelectorAll(selector);
  return els.length===1?els[0]:undefined;
}
const spread=(x:string)=>/^pk$/i.test(x)?0:/^[+-]\d+(?:\.\d+)?$/.test(x)?Number(x):NaN;
const total=(x:string,side:string)=>x.toLowerCase().startsWith(side)?number(x.slice(1)):NaN;
export function parseNcaafScoreboard(html:string,date:string,slate:Row[],splits:Row[],now:number,observed:number) {
  const lines=new Map<string,NcaafLine|null>();
  if(!(observed<=now && now-observed<ncaafLineAge)) return [];
  const schedule=slate.filter(r=>(r.Date||r["Game Date"])===date && /^\d+$/.test(r["Game ID"])
    && r.Status==="STATUS_SCHEDULED" && r.Completed==="FALSE" && r["Time Valid"]==="TRUE");
  for(const card of parseHTML(html).document.querySelectorAll(".event-card[id^='ncaaf.'][data-live='2']")) {
    const providerId=card.id.match(/^ncaaf\.(\d+)$/)?.[1];
    const tip=Date.parse(one(card,".event-card-header [data-field='state']")?.getAttribute("data-value")||"");
    if(!providerId || !(tip>now) || 1000*Number(card.getAttribute("data-time"))!==tip || ncaafDisplayDate(tip)!==date) continue;
    const a=one(card,"tr.event-card-row[data-side='away']"),h=one(card,"tr.event-card-row[data-side='home']");
    if(!a || !h) continue;
    const away=one(a,".team-name a[aria-label]")?.getAttribute("aria-label")||"";
    const home=one(h,".team-name a[aria-label]")?.getAttribute("aria-label")||"";
    if(!away || !home || sameTeam(away,home)) continue;
    // Neutral-site listings can reverse home/away while representing the same
    // game. Match both school identities and the exact official clock first.
    const normal=(r:Row)=>sameTeam(away,r["Away Team"]) && sameTeam(home,r["Home Team"]);
    const reversed=(r:Row)=>r["Neutral Site"]==="TRUE" && sameTeam(home,r["Away Team"]) && sameTeam(away,r["Home Team"]);
    const matches=schedule.filter(r=>Date.parse(r["Source Game Time"])===tip && (normal(r)||reversed(r)));
    if(matches.length!==1) continue;
    const r=matches[0],id=r["Game ID"];
    if(lines.has(id)){lines.set(id,null);continue;}
    lines.set(id,null);
    const path=one(card,".event-card-buttons a[href^='/ncaaf/']")?.getAttribute("href")||"";
    if(!/^\/ncaaf\/[a-z0-9-]+$/.test(path)) continue;
    const value=(row:Element,market:string,side:string)=>(one(row,`td[data-field='current-${market}'][data-side='${side}'] .data-value`)?.textContent||"").trim().replaceAll("−","-");
    const as=spread(value(a,"spread","away")),hs=spread(value(h,"spread","home"));
    const o=total(value(a,"total","over"),"o"),u=total(value(h,"total","under"),"u");
    const found:NcaafLine={id,date,tip,observed,away:r["Away Team"],home:r["Home Team"],providerId,sourceUrl:SCOREBOARD+path};
    if(Math.abs(as+hs)<1e-6 && Math.abs(hs)<=100 && !hasNcaafSplitPair(splits,r,"Spread",now)) found.spread=normal(r)?hs:as;
    if(o>0 && o<150 && o===u && !hasNcaafSplitPair(splits,r,"Total",now)) found.total=o;
    if(found.spread!==undefined || found.total!==undefined) lines.set(id,found);
  }
  return [...lines.values()].filter((row):row is NcaafLine=>row!==null);
}
export async function readNcaafScoreboard(date:string,slate:Row[],splits:Row[]) {
  const response=await fetch(SCOREBOARD+`/ncaaf?date=${encodeURIComponent(date)}`,{
    next:{revalidate:120},redirect:"error",signal:AbortSignal.timeout(8000),
  });
  if(!response.ok || !response.headers.get("content-type")?.includes("text/html")) throw Error("Scoreboard unavailable");
  const html=await response.text(),now=Date.now();
  const age=Number(response.headers.get("age")||"0"),server=Date.parse(response.headers.get("date")||"");
  if(html.length>3_000_000 || !Number.isFinite(age) || age<0 || !Number.isFinite(server) || server>now+60_000) return [];
  return parseNcaafScoreboard(html,date,slate,splits,now,Math.min(now-age*1000,server));
}
