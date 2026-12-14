import seed from "../data/nfl-astra-history-seed.json";
import { nflKickoffIso } from "./footballWeeklyMarket";
import { nflTrendTeamKey as team } from "./nflTrendIdentity";
import { etDate } from "./nflPublicGrades";
import { projectionTime } from "./marketProjectionTracking";
import { projectionDigest as digest } from "./marketProjectionStore";
import type { TursoRow } from "./tursoStore";
import type pilot from "../data/nfl-astra-week14.json";

export type ScheduleGame = {key:string; id:string; day:string; season:number; week:number; type:string;
  home:string; away:string; tip:string; neutral:number; div:number; homeRest:number; awayRest:number; hs:number|null; as:number|null};
export type Outcome = {key:string; day:string; home:string; away:string; hs:number; as:number; mm:number};
export type Context = typeof pilot;
export function demand(ok:unknown,reason:string):asserts ok { if(!ok)throw Error(reason); }
const number=(s:unknown)=>typeof s==="string" && s.trim()!=="" && Number.isFinite(Number(s)) ? Number(s) : NaN;
const score=(s:unknown)=>typeof s==="string" && /^\d+$/.test(s) ? Number(s) : null;
export const seedHistory:Outcome[]=seed.map(([key,day,home,away,hs,as,mm])=>({
  key:String(key),day:String(day),home:String(home),away:String(away),hs:Number(hs),as:Number(as),mm:Number(mm)
}));

// nflverse games.csv is an RFC-style CSV: quoted names can contain commas.
export function parseSchedule(csv:string,season:number):ScheduleGame[] {
  const fields=(s:string)=>Array.from((s+",").matchAll(/(?:"((?:[^"]|"")*)"|([^",]*)),/g),m=>m[1]?.replace(/""/g,'"')??m[2]);
  const [header,...lines]=csv.trimEnd().split(/\r?\n/);
  const keys=fields(header), out:ScheduleGame[]=[];
  for(const line of lines){
    if(!line.startsWith(season+"_"))continue;
    const v=fields(line); demand(v.length===keys.length,"Malformed schedule");
    const r=Object.fromEntries(keys.map((k,i)=>[k,v[i]]));
    const tip=nflKickoffIso(r.gameday,r.gametime);
    out.push({key:r.game_id,id:r.espn,day:r.gameday,season:number(r.season),week:number(r.week),type:r.game_type,
      home:r.home_team,away:r.away_team,tip,neutral:r.location==="Home"?0:r.location==="Neutral"?1:NaN,
      div:number(r.div_game),homeRest:number(r.home_rest),awayRest:number(r.away_rest),hs:score(r.home_score),as:score(r.away_score)});
  }
  demand(out.length>0 && new Set(out.map(g=>g.key)).size===out.length,"Incomplete or duplicate season schedule");
  const regular=out.filter(g=>g.type==="REG");
  const clubWeeks=new Map<string,Set<number>>();
  for(const g of regular){
    demand(g.season===season && Number.isInteger(g.week) && g.week>=1 && g.week<=18 &&
      g.key===[season,String(g.week).padStart(2,"0"),g.away,g.home].join("_") && g.away!==g.home,"Invalid regular-season identity");
    for(const club of [g.home,g.away]){
      const weeks=clubWeeks.get(club)??new Set<number>();
      demand(!weeks.has(g.week),"Duplicate team-week");
      weeks.add(g.week);clubWeeks.set(club,weeks);
    }
  }
  // Supported 17-game format. A truncated source must not silently shorten a lag window.
  demand(regular.length===272 && clubWeeks.size===32 && [...clubWeeks.values()].every(w=>w.size===17),"Incomplete NFL regular season");
  return out;
}

type EspnEvent={id:string;date:string;week:{number:number};season:{year:number;type:number};
  competitions:Array<{id:string;date:string;timeValid:boolean;neutralSite:boolean;
  status:{type:{name:string;completed:boolean};period:number};competitors:Array<{homeAway:string;team:{abbreviation:string};score:string}>}>};
export function checkEvent(g:ScheduleGame,events:EspnEvent[],final:boolean) {
  const matches=events.filter(e=>e.id===g.id);
  demand(matches.length===1 && /^\d+$/.test(g.id),"Missing unique ESPN event");
  const e=matches[0],c=e.competitions[0],s=c?.status;
  demand(e.season.year===g.season && e.season.type===2 && e.week.number===g.week && g.type==="REG" &&
    e.competitions.length===1 && c.id===g.id && c.timeValid===true && typeof c.neutralSite==="boolean" &&
    +c.neutralSite===g.neutral && [e.date,c.date].every(t=>Date.parse(t)===Date.parse(g.tip)) &&
    etDate(Date.parse(g.tip))===g.day && c.competitors.length===2,"Event identity or kickoff disagreement");
  for(const [side,club,points] of [["away",g.away,g.as],["home",g.home,g.hs]] as const){
    const rows=c.competitors.filter(r=>r.homeAway===side);
    demand(rows.length===1 && team(rows[0].team.abbreviation)===team(club) &&
      (final ? points!==null && score(rows[0].score)===points : score(rows[0].score)===0),"Participant or score disagreement");
  }
  demand(final ? s.type.completed===true && s.type.name==="STATUS_FINAL" && s.period>=4 :
    s.type.completed===false && s.type.name==="STATUS_SCHEDULED" && s.period===0,"Game state disagreement");
}

// Raw append rows carry their actual collection clock as well as provider observation.
// A postgame chart with a pregame-looking timestamp cannot establish earlier possession.
export function priorMarket(g:ScheduleGame,raw:TursoRow[]) {
  const tip=Date.parse(g.tip), cutoff=tip-15*60000;
  const batches=new Map<number,Map<string,{line:number;bets:number;money:number;odds:string;ref:string}>>();
  for(const row of raw){
    const r=JSON.parse(row.payload_json);
    if(r.Source!=="ScoresAndOdds" || team(r["Home Team"])!==team(g.home) || team(r["Away Team"])!==team(g.away))continue;
    const at=projectionTime(r["Snapshot Time ET"]),seen=Date.parse(row.imported_at);
    if(!(at<=cutoff && at>=tip-90*60000 && seen>=at && seen<=cutoff))continue;
    demand(r.Date===g.day && row.date_key===g.day && row.game_key===r["Game Key"] &&
      /^(?:Spread|Total)$/.test(r.Market) && r.Market===row.market &&
      (!/^\d{4}-/.test(r["Game Time"]) || Date.parse(r["Game Time"])===tip) &&
      Date.parse(nflKickoffIso(g.day,r["Game Time"]))===tip,"Historical market identity conflict");
    const side=r.Market==="Spread" ? team(r.Selection) : r.Selection;
    demand((r.Market==="Spread" ? [team(g.home),team(g.away)].includes(side) : ["Over","Under"].includes(side) && side===r.Side),
      "Historical quote side mismatch");
    const line=number(r.Line),bets=number(r["Bets %"]),money=number(r["Handle %"]);
    demand(Number.isFinite(line) && bets>=0 && bets<=100 && money>=0 && money<=100 && typeof r.Odds==="string" && (r.Odds==="" || /^[+−-]?\d+$/.test(r.Odds) && Math.abs(Number(r.Odds.replace("−","-")))>=100),"Incomplete historical quote");
    const batch=batches.get(at)??new Map(),old=batch.get(side);
    if(old)demand(old.line===line && old.bets===bets && old.money===money && old.odds===r.Odds,"Conflicting historical quote");
    else batch.set(side,{line,bets,money,odds:r.Odds,ref:digest([row.row_index,row.game_key,row.imported_at,row.payload_json])});
    batches.set(at,batch);
  }
  const captureKeys=new Set(raw.filter(row=>{const r=JSON.parse(row.payload_json);return r.Source==="ScoresAndOdds" && team(r["Home Team"])===team(g.home) && team(r["Away Team"])===team(g.away);}).map(row=>row.game_key));
  demand(captureKeys.size===1,"Conflicting archive game keys");
  const pairs=[...batches].filter(([,b])=>b.size===4).sort(([a],[b])=>a-b);
  demand(pairs.length>=2,"Insufficient original four-sided pregame captures");
  const [at,b]=pairs[pairs.length-1],h=b.get(team(g.home))!,a=b.get(team(g.away))!,o=b.get("Over")!,u=b.get("Under")!;
  demand(at>=tip-20*60000 && at===Math.max(...batches.keys()),"Missing fresh complete cutoff market");
  for(const [,pair] of pairs){
    const h=pair.get(team(g.home))!,a=pair.get(team(g.away))!,o=pair.get("Over")!,u=pair.get("Under")!;
    demand(h.line===-a.line && o.line===u.line && o.line>0 && [[h,a],[o,u]].every(([x,y])=>
      Math.abs(x.bets+y.bets-100)<=1 && Math.abs(x.money+y.money-100)<=1),"Unpaired original market");
  }
  return {mm:-h.line,at:new Date(at).toISOString(),source:"ScoresAndOdds",refs:[h.ref,a.ref,o.ref,u.ref],pairs:pairs.length};
}

export function makeContext(day:string,all:ScheduleGame[],history:Outcome[],events:EspnEvent[],now:number):Context|null {
  const slate=all.filter(g=>g.day===day);
  demand(slate.length===events.length && new Set(events.map(e=>e.id)).size===events.length &&
    slate.every(g=>events.some(e=>e.id===g.id)),"Slate coverage mismatch");
  if(!slate.length)return null;
  const {week,season}=slate[0];
  demand(slate.every(g=>g.type==="REG" && g.week===week && g.season===season && Date.parse(g.tip)>now),"Unsupported or started slate");
  const prior=all.filter(g=>g.type==="REG" && g.week<week).sort((a,b)=>a.day.localeCompare(b.day)||a.key.localeCompare(b.key));
  const cutoff=all.filter(g=>g.type==="REG" && g.week===week).map(g=>g.day).sort()[0];
  const indexed=new Map(history.map(r=>[r.key,r]));
  demand(indexed.size===history.length && prior.length>0,"Missing or conflicting prior history");
  const used=prior.map(g=>{
    const r=indexed.get(g.key);demand(r && r.day===g.day && r.home===g.home && r.away===g.away &&
      g.hs!==null && g.as!==null && g.hs===r.hs && g.as===r.as && g.day<cutoff && Number.isFinite(r.mm),"Missing verified prior game "+g.key);
    return r;
  });
  const games=slate.map(g=>{
    checkEvent(g,events,false);
    demand([0,1].includes(g.div) && Number.isInteger(g.homeRest) && Number.isInteger(g.awayRest),"Invalid rest or division");
    const lag:Record<string,number>={};
    for(const [club,weight,rest] of [[g.home,1,g.homeRest],[g.away,-1,g.awayRest]] as const){
      const recent=used.filter(r=>r.home===club||r.away===club).slice(-8);
      demand(recent.length===8 && (Date.parse(day)-Date.parse(recent[7].day))/86400000===rest,"Incomplete eight-game history or rest mismatch");
      for(const n of [3,8]){
        const sums=[0,0,0,0,0];
        for(const r of recent.slice(-n)){
          const side=r.home===club?1:-1,margin=(r.hs-r.as)*side,line=r.mm*side,error=margin-line;
          [margin,error,Math.sign(error),line,Math.abs(error)].forEach((x,i)=>sums[i]+=x);
        }
        ["margin","cover","ats","line","abs_margin"].forEach((k,i)=>lag[k+n]=(lag[k+n]??0)+(i===4?.5:weight)*sums[i]/n);
      }
    }
    return {id:g.id,home:g.home,away:g.away,tip:g.tip,neutral:g.neutral,div:g.div,home_rest:g.homeRest,away_rest:g.awayRest,
      lag:lag as Context["games"][number]["lag"]};
  });
  demand(new Set(games.flatMap(g=>[g.home,g.away])).size===2*games.length,"Duplicate slate team");
  return {date:day,season,week,cutoff,priorThrough:prior[prior.length-1].day,qSha256:digest(used),games};
}
