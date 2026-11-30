import {execFile} from "node:child_process";
import {promisify} from "node:util";
const run=promisify(execFile);
// NBA franchise IDs run consecutively from Atlanta to Charlotte in this order.
const clubs="ATL BOS CLE NOP CHI DAL DEN GSW HOU LAC LAL MIA MIL MIN BKN NYK ORL IND PHI PHX POR SAC SAS OKC TOR UTA MEM WAS DET CHA".split(" ");
const teamId=code=>1610612737+clubs.indexOf(code);
function requireFact(ok,message){if(!ok) throw Error("NBA pre-tip verification: "+message);}
function officialTime(s){return typeof s==="string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(s)?Date.parse(s):NaN;}
async function page(path){
  const url="https://www.nba.com/"+path;
  const {stdout}=await run("curl",["--silent","--show-error","--fail","--max-time","20","--proto","=https","--write-out","\n%{http_code}",url],{maxBuffer:16*1024*1024});
  requireFact(stdout.endsWith("\n200"),"official page unavailable");
  const scripts=[...stdout.matchAll(/<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/gi)];
  requireFact(scripts.length===1,"missing or ambiguous official page record");
  return JSON.parse(scripts[0][1]);
}
function list(value){requireFact(Array.isArray(value),"invalid player/action list");return value;}
function playerRow(p){
  requireFact(p && typeof p==="object","invalid game player");
  const id=String(p.personId??p.playerId??""),name=p.name??p.playerName??[p.firstName,p.familyName].filter(Boolean).join(" ");
  requireFact(/^\d+$/.test(id)&&typeof name==="string"&&name.trim(),"malformed game player");
  return {id,name,raw:p};
}
function eligible(p){
  return ![p.status,p.playerStatus,p.notPlayingReason,p.notPlayingDescription,p.availability,p.STATUS,p.PLAYER_STATUS,p.AVAILABILITY].some(v=>v!=null&&/inactive|unavailable|did not play|\bDNP\b|\bout\b/i.test(String(v))) && p.active!==false && p.isActive!==false && p.inactive!==true && p.INACTIVE!==true;
}
function match(players,f){
  const hits=players.filter(p=>p.id===f.playerId||p.name===f.player);
  requireFact(hits.length===1&&hits[0].id===f.playerId&&hits[0].name===f.player&&eligible(hits[0].raw),"missing, ambiguous, inactive or conflicting player identity");
}
export async function verifyPretip(f,load=page,clock=Date.now){
  const start=officialTime(f.tip);
  requireFact(/^\d{10}$/.test(f.eventId)&&/^\d+$/.test(f.playerId)&&clubs.includes(f.home)&&clubs.includes(f.away)&&f.home!==f.away&&[f.home,f.away].includes(f.team)&&clock()<start,"invalid contract or tip freeze");
  const slug=f.away.toLowerCase()+"-vs-"+f.home.toLowerCase()+"-"+f.eventId;
  const path="game/"+slug,d=await load(path),p=d?.props?.pageProps,g=p?.game;
  requireFact(JSON.stringify(d?.query?.props)===JSON.stringify([slug])&&g?.gameId===f.eventId&&g.gameStatus===1&&g.period===0&&(g.gameState===undefined||String(g.gameState)==="1")&&officialTime(g.gameTimeUTC)===start,"game key, scheduled state or UTC tip mismatch");
  requireFact(p.playByPlay?.gameId===f.eventId&&list(p.playByPlay.actions).length===0,"game actions or mismatched play-by-play");
  let registered=false,gameRoster=false,team;
  for(const side of ["home","away"]){
    const t=g[side+"Team"],tricode=f[side];
    requireFact(t?.teamTricode===tricode&&t.teamId===teamId(tricode)&&g[side+"TeamId"]===t.teamId&&/^[a-z0-9-]+$/.test(t.teamSlug),"ordered team mismatch");
    if(tricode===f.team)team=t;
    requireFact(t.players!==undefined||g[side+"TeamPlayers"]!==undefined,"unrecognized game roster structure");
    for(const raw of [t.players,g[side+"TeamPlayers"]]){
      if(raw===undefined)continue;
      const players=list(raw).map(playerRow);
      if(!players.length)continue;
      gameRoster=true;
      if(tricode===f.team){match(players,f);registered=true;}
      else requireFact(!players.some(p=>p.id===f.playerId||p.name===f.player),"opposing roster conflict");
    }
    if(t.inactives!==undefined)requireFact(!list(t.inactives).map(playerRow).some(p=>p.id===f.playerId||p.name===f.player),"listed inactive");
  }
  let evidence="game-specific roster";
  if(!registered){
    requireFact(!gameRoster,"incomplete game-specific roster");
    const id=team.teamId,slug=team.teamSlug,keys=[String(id),slug,"roster"];
    const d=await load("team/"+keys.join("/")),t=d?.props?.pageProps?.team,info=t?.info;
    const year=2000+Number(f.eventId.slice(3,5)),season=year+"-"+String(year+1).slice(-2);
    requireFact(JSON.stringify(d?.query?.props)===JSON.stringify(keys)&&String(t?.id)===String(id)&&t.slug===slug&&info?.TEAM_ID===id&&info.TEAM_ABBREVIATION===f.team&&info.TEAM_SLUG===slug&&info.SEASON_YEAR===season&&t.scheduleSeason===season,"team roster key or season mismatch");
    const rows=list(t.roster).map(r=>{
      requireFact(r.TeamID===id&&r.SEASON===String(year)&&r.LeagueID==="00"&&Number.isInteger(r.PLAYER_ID)&&typeof r.PLAYER==="string"&&r.PLAYER.trim(),"malformed or mixed-season team roster");
      return {id:String(r.PLAYER_ID),name:r.PLAYER,raw:r};
    });
    match(rows,f);evidence="current-season team membership; game availability unconfirmed";
  }
  requireFact(clock()<start,"tip passed during verification");
  return evidence;
}
