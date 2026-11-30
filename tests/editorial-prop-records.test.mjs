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
test("hosted final matches archived ESPN identity and keeps reported basis",async()=>{
 const {espnNbaFinal}=await import("../scripts/editorial-prop-finals.mjs");
 const row={...f,player:"Fixture Guard",home:"CHA",away:"WAS",team:"CHA",espnEventId:"123",espnPlayerId:"234"};
 const player={athlete:{id:"234",uid:"s:40~l:46~a:234",displayName:row.player},didNotPlay:false,stats:["12","8"]};
 const box={header:{competitions:[{id:"123",date:f.start,status:{type:{completed:true,name:"STATUS_FINAL"}},competitors:[{homeAway:"away",team:{abbreviation:"WSH"}},{homeAway:"home",team:{abbreviation:"CHA"}}]}]},boxscore:{players:[{team:{abbreviation:"CHA"},statistics:[{keys:["minutes","points"],athletes:[player]}]}]}};
 assert.equal(espnNbaFinal(box,row).actual,8);assert.throws(()=>espnNbaFinal(box,{...row,espnPlayerId:"235"}));
});
