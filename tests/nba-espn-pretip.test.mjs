import test from "node:test";
import assert from "node:assert/strict";
import {verifyEspn,fresh} from "../scripts/nba-espn-pretip.mjs";
const f={date:"2026-11-30",tip:"2026-12-01T00:00:00Z",eventId:"0022600999",espnEventId:"111",espnPlayerId:"222",home:"CHA",away:"WAS",team:"CHA",player:"Fixture Guard"};
const now=Date.parse(f.tip)-60000;
function fixture(){
  const competitors=["CHA","WSH"].map((abbreviation,i)=>({team:{id:String(i+1),abbreviation},homeAway:i?"away":"home",score:"0"}));
  const c={id:"111",date:f.tip,status:{period:0,type:{state:"pre",name:"STATUS_SCHEDULED",completed:false}},competitors};
  const league={id:"46",slug:"nba"},event={id:"111",date:f.tip,competitions:[c]},slate={events:[event],leagues:[league]};
  const detail={header:{league,id:"111",season:{year:2027,current:true},competitions:[structuredClone(c)]}};
  const roster={timestamp:new Date(now).toISOString(),season:{year:2027},team:competitors[0].team,athletes:[{id:"222",fullName:f.player,uid:"s:40~l:46~a:222"}]};
  const load=async path=>({"scoreboard?dates=20261130":slate,"summary?event=111":detail,"teams/1/roster":roster})[path];
  return {c,slate,detail,roster,load};
}
test("independent exact roster and scheduled matchup; summary period can be absent",async()=>{
  const x=fixture();delete x.detail.header.competitions[0].status.period;
  assert.match(await verifyEspn(f,x.load,()=>now),/athlete 222/);
});
test("missing or changed IDs, wrong dates, duplicate games, activity, stale data and crossed tip fail closed",async()=>{
  for(const patch of [{espnPlayerId:undefined},{espnEventId:"112"},{espnPlayerId:"223"},{date:"2026-12-01"},{home:"WAS",away:"CHA"}])
    await assert.rejects(verifyEspn({...f,...patch},fixture().load,()=>now));
  for(const alter of [x=>x.slate.leagues[0].id="47",x=>x.slate.events.push(x.slate.events[0]),x=>delete x.c.status.period,
    x=>delete x.c.competitors[0].score,x=>x.c.competitors[0].score="2",x=>x.detail.plays=[{}],x=>x.roster.team={id:"2",abbreviation:"WSH"},
    x=>x.roster.season.year=2026,x=>x.roster.athletes.push(x.roster.athletes[0]),x=>x.roster.athletes[0].uid="other",
    x=>x.roster.timestamp=new Date(now-600000).toISOString()]){
    const x=fixture();alter(x);await assert.rejects(verifyEspn(f,x.load,()=>now));
  }
  let n=0;await assert.rejects(verifyEspn(f,fixture().load,()=>++n<3?now:Date.parse(f.tip)));
  assert.throws(()=>fresh(null,now));
});
test("diacritic-only ESPN names require a unique match and the exact ID and UID",async()=>{
  for(const [official,espn] of [["Nikola Jokić","Nikola Jokic"],["Luka Dončić","Luka Doncic"],["Nikola Jokić","Nikola Jokić".normalize("NFD")]]){
    const x=fixture(),player=x.roster.athletes[0];player.fullName=espn;
    await verifyEspn({...f,player:official},x.load,()=>now);
    x.roster.athletes.push({...player,id:"333",uid:"s:40~l:46~a:333",fullName:official});
    await assert.rejects(verifyEspn({...f,player:official},x.load,()=>now),/athlete identity/);
  }
  for(const other of ["nikola Jokic","Nikola-Jokic","Nikola  Jokic","Jokic","Nikola Jokic Jr."]){
    const x=fixture();x.roster.athletes[0].fullName=other;
    await assert.rejects(verifyEspn({...f,player:"Nikola Jokić"},x.load,()=>now),/athlete identity/);
  }
});
