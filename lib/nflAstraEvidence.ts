import { finalMaximumLeadMs } from "./pregameFinalWindow";
import { inflateSync } from "node:zlib";
import pilot from "../data/nfl-astra-week14.json";
import monday from "../data/nfl-astra-2026-12-14.json";
import { nflAstraContextHash } from "./nflAstraPolicy";
import spread from "../data/nfl_independent_spread_v1.json";
import total from "../data/nfl_independent_total_v1.json";
import { nflTrendTeamKey as team } from "./nflTrendIdentity";
import { regression, treeTotal, astraGradeWindow as gradeWindow, isPregame, etDate, type EvidenceRow as Row } from "./nflPublicGrades";
import { nflKickoffIso } from "./footballWeeklyMarket";
import { projectionTime as clock } from "./marketProjectionTracking";
import { projectionDigest as digest } from "./marketProjectionStore";
import { pendingGradeExpiry } from "./pendingGradeExpiry";
import { NFL_ASTRA, NFL_ASTRA_HASH, scoreNflAstra, type Inputs } from "./nflAstra";

export const week = pilot;
export function contextForDate(date: string) {
  if (date === pilot.date) return pilot;
  if (date === monday.date) return monday;
}

export type Fixture=typeof week.games[number];
export const BUILDER="nfl-auto-rotowire-v1";
const S_HASH="55318ee1f7f7129f0dfa1f20554f7d92992517710a722276cb1dd971e698aac7";
const T_HASH="6ed186d300b8927dfda227102f1d1c864fc23b89a02b29e5c356e043718e614e";
const version=["nfl-v4.28-directional-variable-tiers-2026-10-08",spread.version,total.version,BUILDER].join("|");
const minute=60000;
const iso=(n:number)=>new Date(n).toISOString();
const close=(a:number,b:number)=>Number.isFinite(a)&&Math.abs(a-b)<1e-8;
const numeric=(x:unknown)=> (typeof x==="number"||typeof x==="string"&&x.trim()) && Number.isFinite(Number(x)) ? Number(x):NaN;
export function check(valid:unknown,reason:string):asserts valid {if(!valid)throw Error(reason);}
export const same=(g:Pick<Fixture,"away"|"home">,a:string,h:string)=>team(g.home)===team(h)&&team(g.away)===team(a);
export const one=<T>(rows:T[],error:string)=>{check(rows.length===1,error);return rows[0];};
export function eventMatches(g:Pick<Fixture,"id"|"away"|"home"|"tip"|"neutral">,event:Row,week:Pick<typeof pilot,"date">=pilot) {
  return event["Game ID"]===g.id && event.Date===week.date && same(g,event["Away Team"],event["Home Team"])
    && event["Time Valid"]==="TRUE" && clock(event["Source Game Time"])===clock(g.tip)
    && event["Neutral Site"]===(g.neutral?"TRUE":"FALSE") && event.Status==="STATUS_SCHEDULED"
    && event.Completed==="FALSE" && isPregame(event);
}
export function recoveryEventMatches(g:Pick<Fixture,"id"|"away"|"home"|"tip"|"neutral">,event:Row,week:Pick<typeof pilot,"date">=pilot) {
  return /^(STATUS_SCHEDULED|STATUS_IN_PROGRESS|STATUS_HALFTIME|STATUS_END_PERIOD|STATUS_FINAL)$/.test(event.Status||"")
    && event["Game ID"]===g.id && event.Date===week.date && same(g,event["Away Team"],event["Home Team"])
    && event["Time Valid"]==="TRUE" && clock(event["Source Game Time"])===clock(g.tip)
    && event["Neutral Site"]===(g.neutral?"TRUE":"FALSE");
}
export function readRun(raw:Row) {
  const packed=JSON.parse(raw.payload_json);
  return packed.codec==="zlib-base64" ? JSON.parse(inflateSync(Buffer.from(packed.data,"base64"),{maxOutputLength:16*1024*1024}).toString()) : packed;
}

function buildProof(g:Fixture,n:Row,run:Row,quote:number,final:boolean,week=pilot) {
  const b=clock(n["Build At"]),phase=n["Build Phase"],tip=clock(g.tip);
  check(n.Date===week.date && +n.Season===week.season && +n.Week===week.week && clock(n["Game Time"])===tip
    && same(g,n["Away Team"],n["Home Team"]) && isPregame(n) && n["Build Policy"]===BUILDER
    && n["Model Version"]===version && n["Game ID"]===[week.season,week.week,g.away,g.home].join("_"),
    "Native identity or version unavailable");
  check(b<=quote && etDate(b)===week.date && ((phase==="pregame" && b>=tip-90*minute)
    || (phase==="early" && b<tip-90*minute)), "Waiting for a timely native build");
  // The frozen independent components use team/week ratings and market features, not individual inactives.
  // A same-day verified early component can therefore be repriced with the genuine final market.
  // Do not represent the early receipt as confirmed availability or relax the remaining proof checks.
  const data=readRun(run),p=data.provenance,slate=data.slate;
  check(run.game_id===n["Game ID"] && run.policy===BUILDER && run.date_key===week.date && run.observed_at===n["Build At"]
    && (run.phase===phase || (phase==="early"&&run.phase==="early_models")) && /^[a-f0-9]{64}$/.test(run.input_hash)
    && run.input_hash===data.input_hash && ["Game ID","Date","Away Team","Home Team","Model Version","Spread Model JSON","Total Model JSON"]
      .every(k=>slate[k]===n[k]) && clock(slate["Game Time"])===tip && slate["Market Home Spread"]===numeric(n["Market Home Spread"])
    && slate["Market Total"]===numeric(n["Market Total"]), "Builder evidence mismatch");
  const recent=(s:string,minutes:number)=>clock(s)<=b && b-clock(s)<=minutes*minute;
  check(recent(p.weekly_input_observed_at,36*60) && p.weekly_input_key?.endsWith(":"+week.season+":"+week.week)
    && recent(p.depth_observed_at,15) && recent(p.game_market_observed_at,90), "Stale team, depth or market inputs");
  const pre=phase==="pregame";
  if(pre)check(p.inactives?.season==week.season && recent(p.inactives.observed_at,15),"Stale inactive list");
  const quarterbacks=[n["Away Team"],n["Home Team"]].map(t=>{
    const qb=one<Row>(data.lineups.filter((r:Row)=>r.Team===t&&r.Slot==="QB"&&r["Game ID"]===n["Game ID"]),"Missing QB depth");
    check(typeof qb.Player==="string" && !/^(?:TBD|UNKNOWN|NONE|NAN)?$/i.test(qb.Player.trim())
      && (!pre || Array.isArray(p.inactives.teams[t])),"Incomplete availability evidence");
    return {team:t,player:qb.Player};
  });
  return {build:n["Build At"],phase,source:BUILDER,version,hash:run.input_hash,runDigest:digest(run.payload_json),
    weekly:p.weekly_input_key,weeklyAt:p.weekly_input_observed_at,depthAt:p.depth_observed_at,quarterbacks,
    inactiveAt:pre?p.inactives.observed_at:null,nativeQuoteAt:p.game_market_observed_at,
     ...(!pre&&final?{availabilityUnconfirmed:true as const}:{})};
}

// The frozen daily NFL context already proves each team's last completed game
// and calendar rest against the current official fixture. Correct only those
// two model inputs when a native schedule row retained the former rest count.
// Native component replay still uses its original, immutable feature vector.
function verifiedRestCorrection(g:Fixture,s:Row,v:Row,week=pilot) {
  const nativeDiff=s.features?.rest_diff,nativeSum=v.features?.rest_sum;
  const expectedDiff=g.home_rest-g.away_rest,expectedSum=g.home_rest+g.away_rest;
  if(nativeDiff===expectedDiff&&nativeSum===expectedSum)return null;
  const home=(nativeSum+nativeDiff)/2,away=(nativeSum-nativeDiff)/2;
  const valid=(n:number)=>Number.isInteger(n)&&n>=1&&n<=20;
  check(week.date>="2026-12-31"&&week.games.some(f=>f.id===g.id&&f.home===g.home&&f.away===g.away
    &&clock(f.tip)===clock(g.tip)&&f.home_rest===g.home_rest&&f.away_rest===g.away_rest)
    &&valid(home)&&valid(away)&&valid(g.home_rest)&&valid(g.away_rest)
    &&Math.abs(expectedDiff)<=14&&expectedSum<=40,
  "Missing or inconsistent weekly model features");
  return {source:"verified frozen NFL schedule context",nativeHomeRest:home,nativeAwayRest:away,
    verifiedHomeRest:g.home_rest,verifiedAwayRest:g.away_rest};
}
function restCorrectionEvidence(g:Fixture,n:Row,week=pilot) {
  const correction=verifiedRestCorrection(g,JSON.parse(n["Spread Model JSON"]),JSON.parse(n["Total Model JSON"]),week);
  return correction?{restCorrection:correction}:{};
}

// Verify the stored component pair on its own lines and original rest values
// before evaluating on synchronized current lines and verified schedule rest.

export function reprice(g:Fixture,n:Row,mm:number,t:number,week=pilot) {
  const s=JSON.parse(n["Spread Model JSON"]),v=JSON.parse(n["Total Model JSON"]);
  const native=-numeric(n["Market Home Spread"]),line=numeric(n["Market Total"]);
  check(s.version===spread.version && v.version===total.version && s.parameter_hash===S_HASH && v.parameter_hash===T_HASH
    && [s,v].every(c=>c.ready===true && c.season===week.season && c.week===week.week && c.input_cutoff===week.cutoff
      && c.features.neutral===g.neutral && c.features.market_margin===native && c.features.absolute_line===Math.abs(native)
      && c.features.market_total_centered===line-45 && Object.values(c.features).every(Number.isFinite))
    && Object.keys(s.features).every(k=>!(k in v.features)||v.features[k]===s.features[k]),
    "Missing or inconsistent weekly model features");
  const correction=verifiedRestCorrection(g,s,v,week);
  const margin=(f:Row,h:number)=>Math.min(31,Math.max(-31,h+regression(spread,f)));
  const confirm=(f:Row,k:number)=>Math.min(75,Math.max(25,k+regression(total.regression,f)));
  check(close(s.margin,margin(s.features,native)) && close(v.tree_total,treeTotal(v.features,line))
    && close(v.regression_total,confirm(v.features,line)) && close(s.edge,s.margin-native)
    && close(v.edge,v.tree_total-line) && close(v.regression_edge,v.regression_total-line),"Native replay failed");
  const f:Inputs={...s.features,...v.features,market_margin:mm,absolute_line:Math.abs(mm),market_total_centered:t-45,
    ...(correction?{rest_diff:g.home_rest-g.away_rest,rest_sum:g.home_rest+g.away_rest}:{})};
  const x:Inputs={...g.lag,mm,t,week:week.week,div:g.div,neutral:g.neutral,home_rest:g.home_rest,away_rest:g.away_rest,
    bs:margin(f,mm)-mm,be:treeTotal(f,t)-t,re:confirm(f,t)-t,rest:f.rest_diff,busy:f.rest_sum,
    s_rate:f.off_scoring_diff-f.def_scoring_allowed_diff+f.hfa-mm,t_rate:(f.off_scoring_sum+f.def_scoring_allowed_sum)/2-t,
    s_pass:f.off_pass_epa_diff+f.def_pass_epa_edge_diff,t_pass:f.off_pass_epa_sum-f.def_pass_epa_edge_sum,
    s_run:f.off_rush_epa_diff+f.def_rush_epa_edge_diff,t_run:f.off_rush_epa_sum-f.def_rush_epa_edge_sum,
    s_pace:f.off_pace_diff,t_pace:f.off_pace_sum};
  check(Object.values(x).every(Number.isFinite),"Missing NFL feature");
  return x;
}

type Tick={at:number;line:number;bets:number;money:number;odds:string};
function tick(p:Row):Tick {
  return {at:clock(p.snapshotTime||p.updatedAt),line:numeric(p.line),bets:numeric(p.betsPct),money:numeric(p.moneyPct),odds:String(p.odds??"")};
}
function valid(p:Tick) {
  return Number.isFinite(p.at)&&Number.isFinite(p.line)&&p.money>=0&&p.money<=100&&p.bets>=0&&p.bets<=100;
}
function agrees(a:Tick,b:Tick,total:boolean){
  return valid(a)&&valid(b)&&a.at===b.at&&(total?a.line===b.line&&a.line>0:a.line===-b.line)
    && Math.abs(a.money+b.money-100)<=1 && Math.abs(a.bets+b.bets-100)<=1;
}

// Frozen Python flow.py calculation. Money and ticket changes refer to Over.
// No spread adjustment, cap, team switch or money-share gate.
export function nflTotalFlow(points:Tick[]) {
  const changes=points.slice(1).map((v,i)=>({at:v.at,price:v.line-points[i].line,
    cash:(v.money-points[i].money)/10,bets:(v.bets-points[i].bets)/10}));
  const anchor=changes.reduce((a,x)=>x.cash||x.bets?x.at:a,points[0].at);
  const sums=[0,0,0,0,0,0];
  for(const [i,{at,price,cash,bets}] of changes.entries()){
    const recency=.5**(Math.max(0,anchor-at)/7200000),pressure=cash||-bets;
    let response=price;
    if(pressure)for(let j=i+1;j<changes.length;j++){
      const next=changes[j];
      if(next.at>at+3600000||next.cash||next.bets)break;
      response+=next.price;
    }
    const aligned=Math.sign(pressure)*response,divergent=cash*bets<0,level=divergent ? .75 : .25;
    const weight=level+(1-level)*Math.min(1,Math.max(0,aligned)/2);
    const damp=aligned<0?1/(1+.25*Math.abs(response)):1;
    sums[0]+=price;sums[1]+=recency*cash*weight*damp;
    if(divergent)sums[2]+=recency*Math.sign(cash)*Math.min(Math.abs(cash),Math.abs(bets))*weight*damp;
    if(!cash)sums[3]-=recency*bets*weight*damp;
    if(cash){
      const same=Math.min(Math.max(0,aligned),Math.max(0,Math.sign(cash)*price));
      sums[4]+=recency*Math.sign(cash)*Math.min(Math.abs(cash),same);
      sums[5]+=recency*Math.sign(cash)*Math.min(Math.max(0,Math.abs(cash)-same),Math.max(0,aligned-same));
    }
  }
  const raw=sums.reduce((a,n,i)=>a+n*[1,2,1,.5,.5,.25][i],0);
  return {t_raw:raw,t_move:sums[0],t_adj:Math.abs(raw)>=1e-9?Math.sign(raw)*Math.max(1,Math.abs(raw)):0,
    o_money:points.at(-1)!.money,o_tickets:points.at(-1)!.bets};
}


const sideKey=(p:Row)=>p.market==="Total"?p.side:team(p.selectionTeam);
const sameQuote=(a:Tick,b:Tick)=>a.at===b.at && a.line===b.line && a.bets===b.bets && a.money===b.money;

// readWeeklyFootballMarket formats an explicitly unpriced side as -110 only
// after building its chart. Both charts retain the provider's actual price.
// A real -110 and a blank must remain distinguishable even when the UI agrees.
function verifyDisplay(row:Row,latest:Tick) {
  check(clock(row.updatedAt)===latest.at && sameQuote(tick(row),latest),"Market display clock, line or split conflict");
  const points=row.movementHistory;
  const last=Array.isArray(points) && points.at(-1);
  check(last && clock(last.snapshotTime)===latest.at && sameQuote(tick(last),latest)
    && last.odds===latest.odds,"Market display history conflict");
  check(latest.odds==="" ? row.odds==="-110" : row.odds===latest.odds,"Market display price conflict");
}
// A display-only preview can use a fresh raw quartet while the public board
// catches up, but both board copies must match one exact historical quartet.
// This never changes the stricter writer/decision proof.
export function displayPreviewExpiry(tip:number,observed:number) {
  // A genuine quote captured near the normal lock remains a timestamped,
  // provisional display through kickoff, regardless of publication status.
  if(observed>=tip-finalMaximumLeadMs(observed) && observed<tip) return tip;
  return Math.min(tip,observed+35*minute,Math.max(tip-90*minute,observed+10*minute));
}
export function marketProof(g:Fixture,raw:Row[],publicRows:Row[],weekly:Row[],now:number,final:boolean,week=pilot,displayOnly=false,savedOnly=false,archiveOnly=false) {
  check((!archiveOnly || final) && (!displayOnly || !final) && (!savedOnly || displayOnly),"Display preview cannot seal a grade");
  const filter=(r:Row)=>r.date===week.date && same(g,r.awayTeam,r.homeTeam)&&["Spread","Total"].includes(r.market);
  const pub=publicRows.filter(filter),display=weekly.filter(filter);
  const tip=clock(g.tip),w=gradeWindow(g.tip);
  check(raw.length===4 && (archiveOnly || (pub.length===4 && display.length===4)) && new Set(raw.map(r=>r["Game Key"])).size===1,"Waiting for paired market");
  const sides=raw.map(r=>{
    const p=JSON.parse(r["Details JSON"]),k=sideKey(p);
    const visible=archiveOnly?undefined:one(pub.filter(v=>sideKey(v)===k),"Missing public quote");
    const shown=archiveOnly?undefined:one(display.filter(v=>sideKey(v)===k),"Missing weekly quote");
    const latest=tick(p);
    check(r.Source==="ScoresAndOdds" && (archiveOnly||visible?.publicSplitSource==="ScoresAndOdds") && r.Date===week.date
      && same(g,r["Away Team"],r["Home Team"]) && clock(r["Game Time"])===tip && r["Game Key"] && r["Game Key"]===p.gameKey
      && r.Market===p.market && r.Selection===p.selection && r.Side===p.side,"Market provider identity conflict");
    check(r["Snapshot Status"]===p.snapshotStatus && r["Updated At"]===p.updatedAt
      && numeric(r.Line)===latest.line && typeof p.odds==="string" && r.Odds===p.odds
      && numeric(r["Current Bets %"])===latest.bets && numeric(r["Current Handle %"])===latest.money,
      "Market row and details conflict");
    check((archiveOnly?[p]:[p,visible!,shown!]).every(x=>filter(x)&&x.gameKey===p.gameKey&&x.market===p.market&&clock(x.gameTime)===tip
        && (p.market==="Total"?x.selection===x.side:team(x.selection)===k)
        && x.snapshotStatus===p.snapshotStatus
        && (x.snapshotStatus==="LIVE"?!x.frozenAt:x.snapshotStatus==="FINAL_PREGAME"&&clock(x.frozenAt)===latest.at)),
      "Market identity, kickoff or lock conflict");
    check(valid(latest)&&clock(p.updatedAt)===latest.at&&latest.at<=Math.min(now,archiveOnly||displayOnly?tip-1:w.decision)
      && (archiveOnly ? latest.at<tip : displayOnly ? now<(savedOnly?tip:displayPreviewExpiry(tip,latest.at)) : now<w.decision+1
        && (final?now>=w.earliest&&latest.at>=w.earliest:now<pendingGradeExpiry(tip,latest.at))),
      "Quote outside the pregame window");
    const ticks=new Map<number,Tick>();
    check(Array.isArray(p.movementHistory),"Market path unavailable");
    for(const point of p.movementHistory){
      const t=tick(point);
      check(Number.isFinite(t.at)&&t.at<=latest.at&&!ticks.has(t.at),"Conflicting market history");
      if(t.at===latest.at)check(point.odds===p.odds && clock(point.snapshotTime)===latest.at,"Market provider history conflict");
      ticks.set(t.at,t);
    }
    const observed=ticks.get(latest.at);
    check(observed && sameQuote(observed,latest),"Latest quote missing from history");
    const displayAt=displayOnly ? clock(visible!.updatedAt) : latest.at;
    const displayed=ticks.get(displayAt);
    check(displayed && displayAt<=latest.at && (!displayOnly || clock(shown!.updatedAt)===displayAt),"Market display clock, line or split conflict");
    if(!archiveOnly){verifyDisplay(visible!,displayed);verifyDisplay(shown!,displayed);}
    return {k,latest:observed,displayed,displayOdds:archiveOnly||displayOnly ? observed.odds||"-110" : visible!.odds,ticks,status:p.snapshotStatus};
  });
  const [home,away,over,under]=[team(g.home),team(g.away),"Over","Under"].map(key=>one(sides.filter(v=>v.k===key),"Missing side"));
  check(new Set(sides.map(p=>p.status)).size===1 && new Set(sides.map(p=>p.latest.at)).size===1
    && agrees(home.latest,away.latest,false)&&agrees(over.latest,under.latest,true),"Unpaired current quote");
  if(displayOnly)check(new Set(sides.map(p=>p.displayed.at)).size===1
    && agrees(home.displayed,away.displayed,false)&&agrees(over.displayed,under.displayed,true),"Unpaired display quote");
  const totals=[...over.ticks.values()].filter(t=>{
    const u=under.ticks.get(t.at);
    // prepare.marketdata traces the total back to its own first paired quote.
    // Its historical tolerance is 1.01. Current and four-way pairs require 1.
    return u && valid(t) && valid(u) && t.line===u.line && t.line>0
      && Math.abs(t.money+u.money-100)<=1.01 && Math.abs(t.bets+u.bets-100)<=1.01;
  }).sort((a,b)=>a.at-b.at);
  const count=totals.filter(t=>{
    const h=home.ticks.get(t.at),a=away.ticks.get(t.at);return h&&a&&agrees(h,a,false)&&agrees(t,under.ticks.get(t.at)!,true);
  }).length;
  check(count>=2,"Insufficient four-side history");
  const at=home.latest.at;
  const path=totals.map(o=>{
    const u=under.ticks.get(o.at)!;
    return [o.at,o.line,o.bets,o.money,u.bets,u.money];
  });
  return {at,mm:-home.latest.line,t:over.latest.line,flow:nflTotalFlow(totals),
    evidence:{source:"ScoresAndOdds",status:home.status,gameKey:raw[0]["Game Key"],paired:count,
      totalTicks:totals.length,historyHash:digest(path),path,current:sides.map(s=>({key:s.k,...s.latest,odds:s.latest.odds||null,displayOdds:s.displayOdds||null}))}};
}

export function primaryMarkets(projections:ReturnType<typeof scoreNflAstra>){
  return projections.filter(v=>v.qualified).map(({market,side,line,edge})=>({market,side,line,edge,grade:"Primary" as const}));
}
export function assemble(g:Fixture,n:Row,run:Row,raw:Row[],board:Row,event:Row,now:number,final:boolean,week=pilot,contextHash=nflAstraContextHash(week.date),displayOnly=false,savedOnly=false){
  check(contextHash && /^[a-f0-9]{64}$/.test(contextHash),"Missing frozen context hash");
  check(eventMatches(g,event,week),"ESPN kickoff or game status unverified");
  check(board?.ok && board.today===week.date && board.sport==="NFL" && !board.stale && !board.publicBoard?.sourceStale
    && board.draftKings?.displayMode==="LIVE" && !board.draftKings.stale && board.footballWeeklyMarket?.ok
    && board.footballWeeklyMarket.sport==="NFL","Board unavailable or stale");
  const b=one<Row>(board.slateToday.filter((v:Row)=>v["Game ID"]===g.id||same(g,v["Away Team"],v["Home Team"])),"Slate identity unavailable");
  check(b["Game ID"]===g.id && b.Date===week.date && b.Completed==="FALSE" && isPregame(b)
    && same(g,b["Away Team"],b["Home Team"]) && clock(nflKickoffIso(week.date,b["Game Time"]))===clock(g.tip)
    && ["Build At","Spread Model JSON","Total Model JSON"].every(k=>b[k]===n[k]),"Board and native build disagree");
  const q=marketProof(g,raw,board.trendPlays,board.footballWeeklyMarket.trendPlays,now,final,week,displayOnly,savedOnly);
  const builder=buildProof(g,n,run,q.at,final,week);
  const x={...reprice(g,n,q.mm,q.t,week),...q.flow};
  const projections=scoreNflAstra(x,n["Away Team"],n["Home Team"]);
  const markets=primaryMarkets(projections);
  return {gameId:g.id,nativeId:n["Game ID"],date:week.date,away:n["Away Team"],home:n["Home Team"],tipoff:iso(clock(g.tip)),
    policy:NFL_ASTRA,hash:NFL_ASTRA_HASH,contextHash,confirmedAt:iso(q.at),projections,markets,
    evidence:{builder,market:q.evidence,features:x,cutoff:week.cutoff,priorThrough:week.priorThrough,
      homeLine:-q.mm,total:q.t,componentHashes:[S_HASH,T_HASH],event,...restCorrectionEvidence(g,n,week)}};
}
export type Packet=ReturnType<typeof assemble>;

/** Explicit archived-input model recovery. Current live board/status/scores
 * are not used in the model. The caller proves all five source payloads were
 * durably committed before kickoff, and retains the actual fixture identity. */
export function assembleArchived(g:Fixture,n:Row,run:Row,raw:Row[],event:Row,now:number,week=pilot,contextHash=nflAstraContextHash(week.date)){
  check(contextHash&&/^[a-f0-9]{64}$/.test(contextHash)&&recoveryEventMatches(g,event,week),"Archived fixture identity unavailable");
  const q=marketProof(g,raw,[],[],now,true,week,false,false,true);
  const builder=buildProof(g,n,run,q.at,true,week);
  const x={...reprice(g,n,q.mm,q.t,week),...q.flow},projections=scoreNflAstra(x,n["Away Team"],n["Home Team"]);
  return {gameId:g.id,nativeId:n["Game ID"],date:week.date,away:n["Away Team"],home:n["Home Team"],tipoff:iso(clock(g.tip)),
    policy:NFL_ASTRA,hash:NFL_ASTRA_HASH,contextHash,confirmedAt:iso(q.at),projections,markets:primaryMarkets(projections),
    evidence:{builder,market:q.evidence,features:x,cutoff:week.cutoff,priorThrough:week.priorThrough,homeLine:-q.mm,total:q.t,
      componentHashes:[S_HASH,T_HASH],event,archiveRecovered:true,...restCorrectionEvidence(g,n,week)}};
}
