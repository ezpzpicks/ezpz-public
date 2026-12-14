import { etDate } from "./nflPublicGrades";
import { projectionDigest as digest } from "./marketProjectionStore";
import { runTursoAtomicSql,runTursoSql,type TursoRow } from "./tursoStore";
import { checkEvent,demand,makeContext,parseSchedule,priorMarket,seedHistory,type Context,type Outcome,type ScheduleGame } from "./nflAstraHistory";

const dataset="nfl_astra_checkpoints_v1";
const clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const quote=(v:string)=>"'"+v.replaceAll("'","''")+"'";
const scope="sport='NFL' AND dataset="+quote(dataset);
const first="2026-12-15";
const scheduleUrl="https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv";
const iso=(t:number)=>new Date(t).toISOString();
const scheduleSource=(r:ScheduleGame)=>({key:r.key,id:r.id,day:r.day,season:r.season,week:r.week,
  type:r.type,home:r.home,away:r.away,tip:r.tip,neutral:r.neutral,div:r.div,homeRest:r.homeRest,awayRest:r.awayRest});
async function get(url:string,signal:AbortSignal){
  const r=await fetch(url,{cache:"no-store",signal:AbortSignal.any([signal,AbortSignal.timeout(9000)])});
  demand(r.ok,"NFL context source unavailable");
  return r.text();
}
async function scoreboard(date:string,signal:AbortSignal){
  const text=await get("https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates="+date.replaceAll("-","")+"&limit=1000",signal);
  const data=JSON.parse(text);
  demand(Array.isArray(data.events),"Incomplete ESPN day");
  return data.events;
}
function decode<T>(row:TursoRow):T {
  const value=JSON.parse(row.payload_json);
  demand(digest(value)===row.source_hash,"Checkpoint digest mismatch");
  return value;
}

export function checkpointInsert(kind:"Final"|"Context",day:string,key:string,value:object,lower:number,upper?:number) {
  const body=JSON.stringify(value),guard=scope+" AND market="+quote(kind)+" AND game_key="+quote(key);
  return "INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at) "+
    "SELECT 'NFL',"+quote(dataset)+",(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE "+scope+"),"+
    [day,key,key,kind,key,"",body,digest(value)].map(quote).join(",")+","+clock+","+clock+
    " WHERE "+clock+">="+quote(iso(lower))+(upper===undefined?"":" AND "+clock+"<"+quote(iso(upper)))+
    " AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE "+guard+")";
}
type FinalReceipt={game:ScheduleGame;outcome:Outcome;market:ReturnType<typeof priorMarket>;eventHash:string;reviewedAt:string};
type ContextReceipt={context:Context;reviewedAt:string;historyHash:string;scheduleHash:string;eventsHash:string};
export type DatedCheckpoint={day:Context;hash:string;frozenAt:string};
export async function readCheckpoint(date:string,signal?:AbortSignal):Promise<DatedCheckpoint|null>{
  if(date<first)return null;
  const [rows]=await runTursoSql(["SELECT date_key,game_key,payload_json,source_hash,imported_at FROM dataset_rows WHERE "+
    scope+" AND market='Context' AND date_key="+quote(date)],signal);
  if(!rows.length)return null;
  demand(rows.length===1,"Conflicting frozen NFL context");
  const r=rows[0],v=decode<ContextReceipt>(r),day=v.context;
  demand(day.date===date && r.game_key===date && day.games.length>0 && Number.isInteger(day.week) &&
    etDate(Date.parse(r.imported_at))===date && Date.parse(v.reviewedAt)<=Date.parse(r.imported_at) &&
    day.games.every(g=>Date.parse(g.tip)>Date.parse(r.imported_at)) && [v.historyHash,v.eventsHash,v.scheduleHash].every(s=>/^[a-f0-9]{64}$/.test(s)),
    "Invalid NFL context receipt");
  return {day,hash:r.source_hash,frozenAt:r.imported_at};
}
async function saveFinal(g:ScheduleGame,events:Awaited<ReturnType<typeof scoreboard>>,signal:AbortSignal,deadline:number){
  checkEvent(g,events,true);
  const tip=Date.parse(g.tip);
  // Bound reads by date, snapshot dataset, source/import window and exact kickoff game identity.
  // rows imported after kickoff cannot prove a pregame market, even if their text contains an older clock.
  const [rows]=await runTursoSql(["SELECT row_index,date_key,game_key,market,imported_at,payload_json FROM dataset_rows "+
    "INDEXED BY idx_dataset_rows_date WHERE sport='NFL' AND dataset='odds_snapshot' AND date_key="+quote(g.day)+
    " AND imported_at BETWEEN "+quote(iso(tip-90*60000))+" AND "+quote(iso(tip))+
    " AND market IN ('Spread','Total') ORDER BY row_index"],signal);
  const market=priorMarket(g,rows);
  const outcome={key:g.key,day:g.day,home:g.home,away:g.away,hs:g.hs!,as:g.as!,mm:market.mm};
  const value:FinalReceipt={game:g,outcome,market,eventHash:digest(events.find((e:{id:string})=>e.id===g.id)),reviewedAt:iso(Date.now())};
  await runTursoAtomicSql([checkpointInsert("Final",g.day,g.key,value,Date.parse(value.reviewedAt),deadline)],signal);
}
export async function refreshAstraCheckpoints(now:number,signal:AbortSignal,deadline:number){
  const date=etDate(now);
  if(date<first || process.env.VERCEL_ENV!=="production" || process.env.EZPZ_NFL_ASTRA_MODE!=="live" ||
     process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED==="1")return;
  // The supported NFL regular season spans September–January. Postseason has no approved fit.
  const month=Number(date.slice(5,7)); if(month>2 && month<8)return;
  const season=Number(date.slice(0,4))-(month<=2?1:0);
  const all=parseSchedule(await get(scheduleUrl,signal),season);
  const reg=all.filter(g=>g.type==="REG"),byKey=new Map(reg.map(g=>[g.key,g]));
  const history=season===2026?[...seedHistory]:[];
  const seen=new Set(history.map(r=>r.key));
  const [saved]=await runTursoSql(["SELECT date_key,game_key,payload_json,source_hash,imported_at FROM dataset_rows WHERE "+scope+
    " AND market='Final' AND game_key LIKE "+quote(season+"\\_%")+" ESCAPE '\\'"],signal);
  const refs:string[]=[];
  for(const row of saved){
    const v=decode<FinalReceipt>(row),g=byKey.get(row.game_key);
    demand(g && !seen.has(g.key) && v.outcome.key===g.key && digest(scheduleSource(v.game))===digest(scheduleSource(g)) &&
      v.outcome.hs===g.hs && v.outcome.as===g.as && v.outcome.mm===v.market.mm &&
      Date.parse(v.market.at)<=Date.parse(g.tip)-900000 && Date.parse(v.reviewedAt)>Date.parse(g.tip) &&
      Date.parse(row.imported_at)>=Date.parse(v.reviewedAt),"Historical NFL receipt conflict");
    seen.add(g.key);history.push(v.outcome);refs.push(row.source_hash);
  }
  const missing=reg.filter(g=>g.day<date && !seen.has(g.key) && g.hs!==null && g.as!==null);
  const cache=new Map<string,ReturnType<typeof scoreboard>>();
  const events=(day:string)=>{let result=cache.get(day);if(!result){result=scoreboard(day,signal);cache.set(day,result);}return result;};
  // Rotate on the existing five-minute cadence so a genuine gap cannot starve other finals.
  const offset=missing.length ? (Math.floor(now/300000)*3)%missing.length : 0;
  const batch=missing.slice(offset).concat(missing.slice(0,offset)).slice(0,3);
  for(const g of batch){
    signal.throwIfAborted();
    try {await saveFinal(g,await events(g.day),signal,deadline);}
    catch(error){console.warn("NFL Astra historical input held",g.key,error instanceof Error?error.message:"unavailable");}
  }
  if(!reg.some(g=>g.day===date) || await readCheckpoint(date,signal))return;
  const slate=await events(date),checked=Date.now();
  demand(etDate(checked)===date,"NFL day changed during review");
  const day=makeContext(date,all,history,slate,checked);
  if(!day)return;
  const value:ContextReceipt={context:day,reviewedAt:iso(checked),historyHash:digest([day.qSha256,refs.sort()]),
    scheduleHash:digest(all.filter(g=>g.week===day.week).map(scheduleSource)),eventsHash:digest(slate)};
  const firstTip=Math.min(...day.games.map(g=>Date.parse(g.tip)));
  await runTursoAtomicSql([checkpointInsert("Context",date,date,value,checked,Math.min(deadline,firstTip))],signal);
}
