import test from "node:test";
import assert from "node:assert/strict";
import {loadRecords} from "../scripts/editorial-record-data.mjs";
import {officialWorkProps,officialPropId} from "../lib/officialWorkProps.ts";
import {editorialRecords} from "../lib/editorialPropRecords.ts";

for(const sport of ["NBA","NFL"]) test(sport+" exact explicit official receipt and public clock",()=>{
  const rows=loadRecords(sport,[]);
  const row=sport==="NBA"?rows.find(r=>r.quote?.receipt==="reported-astra63-dec13-1631095-13.5"):rows.find(r=>r.quote?.receipt==="reported-astra63-dec13-0037248-93.5");
  assert.ok(row?.quote);
  const {quote:q}=row;
  const [away,home]=sport==="NBA"?[row.away,row.home]:row.eventId.split("_").slice(2);
  const before=Date.parse(row.start)-10000;
  const d={kind:"final-work-ezpz-prop",sport,date:row.date,eventId:row.eventId,away,home,start:row.start,playerId:row.playerId,
    player:row.player,market:row.market,side:q.thesis,line:q.threshold,book:q.book,basis:row.basis,receipt:q.receipt,source:q.source,
    message:"https://chatgpt.com/c/fixture?messageId=test-final",decidedAt:new Date(before-1000).toISOString()};
  assert.deepEqual(officialWorkProps([],rows,before),[]);
  const [pick]=officialWorkProps([d],rows,before);
  assert.equal(pick.result,"PENDING");assert.equal(pick.odds,null);
  if(sport==="NBA")assert.deepEqual([d.eventId,d.playerId,d.line,d.side,d.book],["0022600352","1631095",13.5,"Over","DraftKings"]);
  for(const patch of [{line:d.line+1},{eventId:"wrong"},{side:"Pass"},{book:"another"},{receipt:"wrong"},{market:"unsupported"},
    {side:d.side==="Over"?"Under":"Over"},{home:away},{message:""},{kind:"scouting"},{decidedAt:row.start}])
    assert.throws(()=>officialWorkProps([{...d,...patch}],rows,before));
  assert.throws(()=>officialWorkProps([d,d],rows,before));
  const after=Date.parse(row.start)+10000;
  assert.equal(officialWorkProps([d],rows,after).length,1);
  const deadline=Date.parse(row.start)+300000;
  for(const at of [Date.parse(row.start), deadline]) {
    const stamp={kind:"production-readback",id:officialPropId(d),observedAt:new Date(at).toISOString()};
    assert.equal(officialWorkProps([d],rows,at).length,1);
    assert.equal(officialWorkProps([d,stamp],rows,deadline+1000)[0].publishedAt,stamp.observedAt);
  }
  assert.deepEqual(officialWorkProps([d],rows,deadline+1),[]);
  assert.throws(()=>officialWorkProps([d,{kind:"production-readback",id:officialPropId(d),observedAt:new Date(deadline+1).toISOString()}],rows,deadline+1000));
  const receipt={kind:"production-readback",id:officialPropId(d),observedAt:new Date(before).toISOString()};
  assert.throws(()=>officialWorkProps([d,receipt,receipt],rows,after));
  for(const [actual,expected] of [[undefined,"PENDING"],[null,"VOID"],[Math.floor(d.line)-1,d.side==="Under"?"W":"L"],[Math.ceil(d.line)+1,d.side==="Over"?"W":"L"]]){
    const finals=actual===undefined?[]:[{...row,sport,receipt:q.receipt,actual,reason:actual===null?"Did not play":undefined,checkedAt:new Date(after).toISOString()}];
    const [settled]=editorialRecords(sport,[row],[q],[],finals);
    assert.equal(officialWorkProps([d,receipt],[settled],after)[0].result,expected);
  }
  const whole={...d,line:12},wholeRow={...row,quote:{...q,threshold:12}};
  const [push]=editorialRecords(sport,[wholeRow],[wholeRow.quote],[],[{...row,sport,receipt:q.receipt,actual:12,checkedAt:new Date(after).toISOString()}]);
  assert.equal(officialWorkProps([whole,receipt],[push],after)[0].result,"P");
  assert.throws(()=>editorialRecords(sport,[row],[q],[],[{...row,sport,receipt:"other",actual:14,checkedAt:new Date(after).toISOString()}]));
});

import { recoverWitness, witnessName } from "../scripts/official-work-witness.mjs";
test("delayed confirmation authenticates the exact production observation",async()=>{
  const event={witnessRun:"123",observedAt:"2026-12-14T01:25:00.000Z"};
  const pick={id:"fixture",receipt:"receipt-1",line:93.5,side:"Over",book:"FanDuel",approvedAt:"2026-12-14T01:07:26.629346Z"};
  const repository={full_name:"ezpzpicks/ezpz-public"};
  const run={id:123,repository,head_repository:repository,path:".github/workflows/official-work-public-witness.yml",
    head_branch:"main",event:"workflow_dispatch",conclusion:"success",run_attempt:1,run_started_at:"2026-12-14T01:24:58Z",updated_at:"2026-12-14T01:25:06Z"};
  const artifact={name:witnessName(event,pick),expired:false};
  const api=(change={},art=artifact)=>async url=>({ok:true,json:async()=>url.endsWith("/artifacts")?{total_count:1,artifacts:[art]}:{...run,...change}});
  await recoverWitness(event,pick,api());
  for(const change of [{head_branch:"feature"},{event:"pull_request"},{run_attempt:2},{conclusion:"failure"},{path:"other.yml"}])
    await assert.rejects(recoverWitness(event,pick,api(change)));
  await assert.rejects(recoverWitness({...event,observedAt:"2026-12-14T01:24:59.000Z"},pick,api()));
  await assert.rejects(recoverWitness(event,{...pick,line:94.5},api()));
  await assert.rejects(recoverWitness(event,pick,api({},{...artifact,expired:true})));
});

import "./record-performance.test.mjs";
