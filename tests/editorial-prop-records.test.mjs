import test from "node:test";import assert from "node:assert/strict";
import {editorialRecords} from "../lib/editorialPropRecords.ts";
import {nbaFinal,nflFinal} from "../scripts/editorial-prop-finals.mjs";
const f={eventId:"test",playerId:"1",market:"Points",grade:"A",start:"2026-11-30T18:00:00Z",reviewedAt:"2026-11-30T15:00:00Z"};
const q={...f,status:"reported-main",thesis:"Under",threshold:20,book:"Book",receipt:"first",observedAt:"2026-11-30T16:00:00Z",designation:"main"};
const final={...f,sport:"NBA",receipt:q.receipt,actual:19,checkedAt:"2026-11-30T21:00:00Z"};
const run=(quotes=[q],outs=[],results=[])=>editorialRecords("NBA",[f],quotes,outs,results)[0];
test("immutable first documented direction and price-independent result; superseded quotes do not count twice",()=>{
 const r=run([q,{...q,threshold:22,status:"verified-main",receipt:"second"}],[],[final]);
 assert.equal(r.status,"Win");assert.equal(r.basis,"Reported");assert.equal(r.quote.receipt,"first");
 assert.equal(run([q],[],[{...final,actual:20}]).status,"Push");assert.equal(run([q],[],[{...final,actual:21}]).status,"Loss");
 assert.throws(()=>run([q],[],[{...final,receipt:"other"}]));assert.throws(()=>run([q],[],[final,final]));
});
test("pending, exclusions and empty cohorts",()=>{
 assert.equal(run().status,"Pending");assert.equal(run([q],[f]).status,"Out");
 assert.equal(run([q],[],[{...final,actual:null,reason:"Did not play"}]).status,"Excluded");
 for(const patch of [{designation:"alt"},{status:"closed"},{book:""},{thesis:undefined},{observedAt:f.start},{playerId:"2"}])assert.equal(run([{...q,...patch}]).status,"No eligible line");
 assert.deepEqual(editorialRecords("NFL",[],[q],[],[]),[]);
});
test("official identity, final status, participation and exact fields are mandatory",()=>{
 const p={personId:1,firstName:"Test",familyName:"Guard",statistics:{minutes:"03:01",points:2,assists:1}};
 const g={gameId:"test",gameStatus:3,gameStatusText:"Final",period:4,gameTimeUTC:f.start,homeTeam:{teamTricode:"CHA",players:[p]},awayTeam:{teamTricode:"WAS",players:[]}};
 const html=g=>'<script id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{game:g}}})+'</script>';
 const row={...f,team:"CHA",home:"CHA",away:"WAS",player:"Test Guard",market:"Points + assists"};
 assert.equal(nbaFinal(html(g),row).actual,3);assert.throws(()=>nbaFinal(html({...g,gameStatus:2}),row));
 assert.throws(()=>nbaFinal(html(g),{...row,playerId:"2"}));assert.throws(()=>nbaFinal(html(g),{...row,market:"Rebounds"}));
 assert.throws(()=>nflFinal("",{header:{competitions:[]}},f,"test","1"));
});
test("NBA participation requires a positive box-score clock or league duration",()=>{
 const row={...f,team:"BOS",home:"BOS",away:"SAS",player:"Test Guard",market:"Made threes"};
 function read(minutes,comment){
  const player={personId:1,firstName:"Test",familyName:"Guard",comment,statistics:{minutes,threePointersMade:0}};
  const game={gameId:f.eventId,gameStatus:3,gameStatusText:"Final",period:4,gameTimeUTC:f.start,
   homeTeam:{teamTricode:"BOS",players:[player]},awayTeam:{teamTricode:"SAS",players:[]}};
  return nbaFinal('<script id="__NEXT_DATA__">'+JSON.stringify({props:{pageProps:{game}}})+'</script>',row);
 }
 for(const minutes of ["PT40M46.00S","PT0M00.01S","40:46","0:01"])
  assert.deepEqual(read(minutes),{actual:0},minutes);
 for(const minutes of ["0:00","PT0M00.00S","1:60","PT40M60.00S","PT40M46.S","PT40M","40:4","-1:10","PT40M46.00S extra","DNP","",undefined,null,42])
  assert.throws(()=>read(minutes),/participation unknown/,String(minutes));
 for(const comment of ["DNP - Coach's Decision","DND","NWT"])
  assert.deepEqual(read(undefined,comment),{actual:null,reason:"Did not play"});
});
test("hosted final matches archived ESPN identity and keeps reported basis",async()=>{
 const {espnNbaFinal}=await import("../scripts/editorial-prop-finals.mjs");
 const row={...f,player:"Fixture Guard",home:"CHA",away:"WAS",team:"CHA",espnEventId:"123",espnPlayerId:"234"};
 const player={athlete:{id:"234",uid:"s:40~l:46~a:234",displayName:row.player},didNotPlay:false,stats:["12","8"]};
 const box={header:{competitions:[{id:"123",date:f.start,status:{type:{completed:true,name:"STATUS_FINAL"}},competitors:[{homeAway:"away",team:{abbreviation:"WSH"}},{homeAway:"home",team:{abbreviation:"CHA"}}]}]},boxscore:{players:[{team:{abbreviation:"CHA"},statistics:[{keys:["minutes","points"],athletes:[player]}]}]}};
 assert.equal(espnNbaFinal(box,row).actual,8);assert.throws(()=>espnNbaFinal(box,{...row,espnPlayerId:"235"}));
});

test("receiving long requires a unique LONG or LNG in the exact receiving box",()=>{
  const f={eventId:"2026_12_CAR_TB",start:"2026-12-01T01:15:00Z",date:"2026-11-30",team:"CAR",player:"Test Receiver",market:"Longest Reception"};
  const slug="test-receiver",id="401873094";
  const html='<html><head><title>Test Receiver 2026 Logs Stats | NFL.com</title><link rel="canonical" href="https://www.nfl.com/players/test-receiver/stats/logs/2026/"></head><body><h2>Regular Season</h2><div><table><thead><tr>'+
    "WK|Game Date|OPP|RESULT|REC|YDS|AVG|LNG|TD|FUM|LOST".split("|").map(s=>"<th>"+s+"</th>").join("")+
    "</tr></thead><tbody><tr>"+["12","11/30/2026","@Buccaneers","W 38 - 20","2","20","10","14","0","0","0"].map(s=>"<td>"+s+"</td>").join("")+"</tr></tbody></table></div></body></html>";
  const c={id,date:f.start,status:{type:{completed:true,name:"STATUS_FINAL"}},competitors:[
    {homeAway:"home",team:{abbreviation:"TB",name:"Buccaneers"},score:"20"},{homeAway:"away",team:{abbreviation:"CAR"},score:"38"}]};
  function read(labels,stats,name="receiving"){
    const box={name,labels,athletes:[{athlete:{displayName:f.player},stats}]};
    return nflFinal(html,{header:{competitions:[c]},boxscore:{players:[{team:{abbreviation:"CAR"},statistics:[box]}]}},f,slug,id);
  }
  for(const label of ["LONG","LNG"])assert.equal(read(["YDS",label],["20","14"]).actual,14);
  for(const [labels,stats,section] of [
    [["LONG","LNG"],["14","15"]],[["LONG","LONG"],["14","14"]],[["YDS"],["14"]],
    [["LONG"],["14"],"rushing"],[["LONG"],["14/20"]],[["LONG"],[]],[["LONG"],["15"]]
  ])assert.throws(()=>read(labels,stats,section));
});
