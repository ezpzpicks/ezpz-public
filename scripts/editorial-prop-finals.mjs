import {parseHTML} from "linkedom";
import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,renameSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {loadRecords} from "./editorial-record-data.mjs";
const file=new URL("../data/editorial-prop-finals.json",import.meta.url);
const need=(ok,msg)=>{if(!ok)throw Error(msg)};
const one=(arr,msg)=>{need(arr.length===1,msg);return arr[0]};
const get=url=>execFileSync("curl",["--fail","--silent","--show-error","--proto","=https","--max-time","30",url],{encoding:"utf8",maxBuffer:24*1024*1024});
const txt=n=>n.textContent.trim();
const norm=s=>s.normalize("NFD").replace(/\p{M}/gu,"");
export function nbaFinal(html,f){
  const d=parseHTML(html).document;
  const g=JSON.parse(txt(one([...d.querySelectorAll("script#__NEXT_DATA__")],"missing game record"))).props.pageProps.game;
  need(g.gameId===f.eventId && g.gameStatus===3 && /^Final\b/i.test(g.gameStatusText) && g.period>=4 &&
    Date.parse(g.gameTimeUTC)===Date.parse(f.start) && g.homeTeam.teamTricode===f.home && g.awayTeam.teamTricode===f.away,"wrong game or not final");
  const t=f.team===f.home?g.homeTeam:g.awayTeam;
  const p=one(t.players.filter(p=>String(p.personId)===f.playerId || norm(p.firstName+" "+p.familyName)===norm(f.player)),"missing or ambiguous NBA athlete");
  need(String(p.personId)===f.playerId && norm(p.firstName+" "+p.familyName)===norm(f.player),"NBA identity mismatch");
  if(/^(DNP|DND|NWT)\b/i.test(p.comment||""))return {actual:null,reason:"Did not play"};
  const minutes=p.statistics?.minutes;
  const validClock=typeof minutes==="string" && (/^\d+:[0-5]\d$/.test(minutes) ||
    /^PT\d+M[0-5]\d(?:\.\d+)?S$/.test(minutes));
  need(validClock && /[1-9]/.test(minutes),"participation unknown");
  const fields={points:"points",rebounds:"reboundsTotal",assists:"assists","made threes":"threePointersMade"};
  const stats=f.market.toLowerCase().split(" + ").map(k=>p.statistics[fields[k]]);
  need(stats.every(n=>Number.isInteger(n)&&n>=0),"missing exact NBA statistic");
  return {actual:stats.reduce((a,b)=>a+b,0)};
}
const groups={
 "Rushing Yards":["rushing","YDS"],"Longest Rush":["rushing","LNG"],"Rushing Attempts":["rushing","CAR"],
 "Receiving Yards":["receiving","YDS"],"Longest Reception":["receiving","LNG"],"Receptions":["receiving","REC"],
 "Passing Yards":["passing","YDS"],"Passing Attempts":["passing","C/ATT"],"Passing Completions":["passing","C/ATT"]
};
export function nflFinal(html,summary,f,slug,espnGame){
  const c=one(summary.header.competitions,"missing exact game"),[year,week,away,home]=f.eventId.split("_");
  const canon=t=>({LAR:"LA",WSH:"WAS",JAC:"JAX"}[t]||t);
  const side=k=>one(c.competitors.filter(x=>x.homeAway===k),"ambiguous team");
  need(c.id===espnGame && c.status.type.completed===true && c.status.type.name==="STATUS_FINAL" && Date.parse(c.date)===Date.parse(f.start) &&
    canon(side("away").team.abbreviation)===away && canon(side("home").team.abbreviation)===home,"NFL game not final or identity mismatch");
  const own=f.team===home?"home":"away",op=own==="home"?"away":"home";
  const group=one(summary.boxscore.players.filter(x=>canon(x.team.abbreviation)===f.team),"missing player team");
  const [family,label]=groups[f.market]||[];
  const box=one(group.statistics.filter(s=>s.name===family),"unsupported NFL stat");
  // NFL.com omits the suffix for this verified Buffalo athlete. Match only the
  // anchored GSIS/ESPN identity and canonical league slug; do not strip suffixes.
  const cookIdentity=f.playerId==="00-0037248" || f.player==="James Cook III" || slug==="james-cook";
  if(cookIdentity)need(f.playerId==="00-0037248" && f.player==="James Cook III" && f.team==="BUF" &&
    [away,home].includes("BUF") && slug==="james-cook","James Cook identity mismatch");
  const a=one(box.athletes.filter(a=>a.athlete.displayName===f.player ||
    (cookIdentity && a.athlete.id==="4379399")),"ambiguous ESPN player");
  if(cookIdentity)need(a.athlete.displayName===f.player && a.athlete.id==="4379399" &&
    a.athlete.uid==="s:20~l:28~a:4379399","James Cook ESPN identity mismatch");
  const longestReception=f.market==="Longest Reception";
  const idx=longestReception
    ? one(box.labels.flatMap((name,i)=>name==="LONG" || name==="LNG"?[i]:[]),"missing or ambiguous receiving long column")
    : box.labels.indexOf(label);
  need(idx>=0 && box.labels.lastIndexOf(box.labels[idx])===idx && !a.didNotPlay,"absent exact stat or DNP");
  if(longestReception)need(a.stats.length===box.labels.length && /^-?\d+$/.test(a.stats[idx]) &&
    Number.isSafeInteger(Number(a.stats[idx])),"invalid receiving long value");
  const parts=String(a.stats[idx]).split("/");
  const value=label==="C/ATT"?parts[f.market==="Passing Attempts"?1:0]:parts[0];
  need(/^-?\d+$/.test(value),"unknown exact stat");
  const d=parseHTML(html).document,url="https://www.nfl.com/players/"+slug+"/stats/logs/"+year+"/";
  need(d.querySelector('link[rel=canonical]')?.getAttribute("href")===url && d.title===(cookIdentity?"James Cook":f.player)+" "+year+" Logs Stats | NFL.com","wrong official athlete");
  const table=one([...d.querySelectorAll("table")].filter(t=>t.parentElement.previousElementSibling?.textContent.trim()==="Regular Season"),"unsupported season scope");
  const hdr=[...table.querySelectorAll("thead th")].map(txt).join("|");
  const schemas={
    "WK|Game Date|OPP|RESULT|COMP|ATT|YDS|AVG|TD|INT|SCK|SCKY|RATE|ATT|YDS|AVG|TD|FUM|LOST":{"Passing Completions":4,"Passing Attempts":5,"Passing Yards":6,"Rushing Attempts":13,"Rushing Yards":14},
    "WK|Game Date|OPP|RESULT|ATT|YDS|AVG|LNG|TD|REC|YDS|AVG|LNG|TD|FUM|LOST":{"Rushing Attempts":4,"Rushing Yards":5,"Longest Rush":7,"Receptions":9,"Receiving Yards":10,"Longest Reception":12},
    "WK|Game Date|OPP|RESULT|REC|YDS|AVG|LNG|TD|ATT|YDS|AVG|LNG|TD|FUM|LOST":{"Receptions":4,"Receiving Yards":5,"Longest Reception":7,"Rushing Attempts":9,"Rushing Yards":10,"Longest Rush":12},
    "WK|Game Date|OPP|RESULT|REC|YDS|AVG|LNG|TD|FUM|LOST":{"Receptions":4,"Receiving Yards":5,"Longest Reception":7}
  };
  const col=schemas[hdr]?.[f.market];need(col!==undefined,"unsupported official NFL table layout or stat");
  const [y,m,day]=f.date.split("-");
  const row=one([...table.querySelectorAll("tbody tr")].map(r=>[...r.querySelectorAll("td")].map(txt)).filter(r=>
    r[0]===String(+week)&&r[1]===m+"/"+day+"/"+y&&r[2]===(own==="away"?"@":"")+side(op).team.name),"wrong official game row");
  const score=row[3].match(/^[WLT] (\d+)\s*-\s*(\d+)$/);
  need(score && score[1]===String(side(own).score) && score[2]===String(side(op).score),"official final score mismatch");
  if(f.market.startsWith("Longest")){
    const volume=schemas[hdr][family==="receiving"?"Receptions":"Rushing Attempts"];
    need(/^\d+$/.test(row[volume])&&Number(row[volume])>0,"no confirmed opportunity");
  }
  need(/^-?\d+$/.test(row[col]) && Number(row[col])===Number(value),"official and independent stat mismatch");
  return {actual:Number(value)};
}
export function espnNbaFinal(summary,f){
  const game=one(summary.header.competitions,"ambiguous ESPN game");
  need(game.id===f.espnEventId && game.status?.type?.completed===true && game.status.type.name==="STATUS_FINAL" &&
    Date.parse(game.date)===Date.parse(f.start),"wrong ESPN final");
  const canon=s=>({NY:"NYK",NO:"NOP",SA:"SAS",GS:"GSW",UTAH:"UTA",WSH:"WAS"}[s]||s);
  for(const side of ["home","away"])need(canon(one(game.competitors.filter(x=>x.homeAway===side),"team side").team.abbreviation)===f[side],"ESPN matchup mismatch");
  const group=one(summary.boxscore.players.filter(t=>canon(t.team.abbreviation)===f.team),"ESPN team mismatch");
  const stats=one(group.statistics,"ambiguous stats");
  const a=one(stats.athletes.filter(a=>a.athlete.id===f.espnPlayerId || norm(a.athlete.displayName)===norm(f.player)),"ambiguous ESPN athlete");
  need(a.athlete.uid==="s:40~l:46~a:"+f.espnPlayerId && a.athlete.id===f.espnPlayerId && norm(a.athlete.displayName)===norm(f.player),"ESPN identity mismatch");
  if(a.didNotPlay===true)return {actual:null,reason:"Did not play"};
  const at=k=>{const i=stats.keys.indexOf(k);need(i>=0 && stats.keys.lastIndexOf(k)===i,"missing ESPN field");return a.stats[i]};
  need(a.didNotPlay===false && Number(at("minutes"))>0,"ESPN participation unknown");
  const parts=f.market.toLowerCase().split(" + ").map(k=>{
    let v=k==="made threes"?at("threePointFieldGoalsMade-threePointFieldGoalsAttempted").split("-")[0]:at(k);
    need(/^\d+$/.test(v),"unknown ESPN stat");return Number(v);
  });
  return {actual:parts.reduce((a,b)=>a+b,0)};
}
function result(row,slug,espnGame,hosted=false){
  need(Date.now()>Date.parse(row.start) && row.quote && row.status==="Pending","ineligible or already final");
  let source,gameSource,stat;
  if(row.sport==="NBA"){
    source="https://www.nba.com/game/"+row.away.toLowerCase()+"-vs-"+row.home.toLowerCase()+"-"+row.eventId+"/box-score";
    gameSource="https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event="+row.espnEventId;
    const corroboration=espnNbaFinal(JSON.parse(get(gameSource)),row);
    if(hosted)stat=corroboration;
    else {
      stat=nbaFinal(get(source),row);
      need(stat.actual===corroboration.actual,"league and independent final disagree");
    }
  }else{
    need(/^[a-z0-9-]+$/.test(slug)&&/^\d{9}$/.test(espnGame),"provide official player slug and ESPN event ID");
    source="https://www.nfl.com/players/"+slug+"/stats/logs/"+row.eventId.slice(0,4)+"/";
    gameSource="https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event="+espnGame;
    stat=nflFinal(get(source),JSON.parse(get(gameSource)),row,slug,espnGame);
  }
  const {sport,eventId,playerId,market}=row;
  return {sport,eventId,playerId,market,receipt:row.quote.receipt,...stat,source,gameSource,checkedAt:new Date().toISOString()};
}
function run([mode,arg,event,player,market,slug,espn]){
 const rows=JSON.parse(readFileSync(file));
 if(mode==="check" || mode==="check-hosted"){
  const previous=JSON.parse(readFileSync(arg));
  need(rows.length>=previous.length && previous.every((r,i)=>JSON.stringify(r)===JSON.stringify(rows[i])),"historical finals changed");
  for(const r of rows.slice(previous.length)){
    const f=one(loadRecords(r.sport,[]).filter(x=>x.eventId===r.eventId && x.playerId===r.playerId && x.market===r.market),"missing pinned subject");
    const verified=result(f,r.source.match(/\/players\/([a-z0-9-]+)\//)?.[1],r.gameSource.split("event=")[1],mode==="check-hosted");
    const {checkedAt,...fields}=r;delete verified.checkedAt;
    need(Date.parse(checkedAt)>Date.parse(f.start)&&Date.parse(checkedAt)<=Date.now() && Object.keys(fields).length===Object.keys(verified).length && Object.entries(verified).every(([k,v])=>fields[k]===v),"unverified final");
  }
 }else{
  need(mode==="append","use append SPORT EVENT PLAYER MARKET [NFL_SLUG ESPN_GAME] or check PREVIOUS_JSON");
  const row=one(loadRecords(arg).filter(f=>f.eventId===event && f.playerId===player && f.market===market),"unknown subject");
  if(row.final){console.log("Already recorded");return;}
  const next=[...rows,result(row,slug,espn)];
  const tmp=new URL("./.prop-finals-"+process.pid,file);
  writeFileSync(tmp,JSON.stringify(next,null,2)+"\n",{flag:"wx"});renameSync(tmp,file);
 }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)run(process.argv.slice(2));
