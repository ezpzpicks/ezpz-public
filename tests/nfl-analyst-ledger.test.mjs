import assert from "node:assert/strict";
import test from "node:test";
import {readLedger,validateAppend} from "../lib/nflAnalystLedger.ts";
const time="2030-11-17T18:00:00Z", now=Date.parse(time)-20*60_000;
const contract={eventId:"2030_11_CLE_TB",playerId:"00-9999001",team:"CLE",side:"Over",line:3.5,market:"Receptions"};
const pick={...contract,kind:"selection",id:"analyst_fixture",date:"2030-11-17",home:"TB",away:"CLE",player:"Fixture Receiver",kickoff:time,
  decision:"reviewed-qualified",analyst:"ChatGPT",reviewer:"Fixture Reviewer",reviewedAt:"2030-11-17T17:30:00Z",why:"Caught 15 of 19 prior targets.",
  quote:{...contract,source:"https://example.org/line",observedAt:"2030-11-17T17:20:00Z",validUntil:time,kickoff:time},
  evidence:{sample:"Last 4 appearances, 19 targets",source:"https://example.org/usage",observedAt:"2030-11-16T12:00:00Z"}};
test("reviewed exact line and optional attributable odds",()=>{
  const [row]=readLedger([pick],now); assert.equal(row.status,"Pregame");assert.equal(row.odds,undefined);
  assert.equal(readLedger([{...pick,quote:{...pick.quote,book:"Fixture book",odds:-115}}],now)[0].odds,-115);
  for(const changes of [{odds:-115},{line:null},{market:"Receiving Yards"},{side:"Under"},{playerId:"00-9999999"},{kickoff:"2030-11-17T19:00:00Z"},{validUntil:pick.reviewedAt}])
    assert.throws(()=>readLedger([{...pick,quote:{...pick.quote,...changes}}],now));
  assert.throws(()=>readLedger([{...pick,decision:"model-only"}],now));
});
test("immutable contract and kickoff freeze",()=>{
  assert.throws(()=>validateAppend([pick],[],now));
  assert.throws(()=>validateAppend([pick],[{...pick,why:"Changed 3 facts"}],now));
  assert.throws(()=>validateAppend([], [pick],Date.parse(time)));
  assert.throws(()=>readLedger([pick,{...pick,id:"analyst_other"}],now));
  assert.equal(readLedger([pick],Date.parse(time))[0].status,"Awaiting result");
});
test("credited player stat and sourced result",()=>{
  const when=Date.parse(time)+6*3600000;
  const result={kind:"result",id:pick.id,eventId:pick.eventId,playerId:pick.playerId,market:pick.market,final:true,actual:4,source:"https://example.org/final",recordedAt:new Date(when).toISOString(),reviewer:"Fixture Reviewer"};
  assert.equal(readLedger([pick,result],when)[0].status,"Won");
  assert.equal(readLedger([pick,{...result,actual:3}],when)[0].status,"Lost");
  assert.equal(readLedger([{...pick,line:4,quote:{...pick.quote,line:4}},result],when)[0].status,"Push");
  assert.equal(readLedger([pick,{...result,actual:null,voidReason:"Confirmed no action under posted rules"}],when)[0].status,"Void");
  for(const bad of [{playerId:"00-9999999"},{actual:null},{final:false}]) assert.throws(()=>readLedger([pick,{...result,...bad}],when));
});
