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
  assert.deepEqual(officialWorkProps([d],rows,after),[]);
  const receipt={kind:"production-readback",id:officialPropId(d),observedAt:new Date(before).toISOString()};
  assert.throws(()=>officialWorkProps([d,{...receipt,observedAt:row.start}],rows,after));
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

for (const sport of ["NBA","NFL"]) test(sport+" late tracking requires separate post-start publication and a pinned pregame decision",()=>{
  const rows=loadRecords(sport,[]);
  const row=rows.find(r=>r.quote?.receipt===(sport==="NFL"?"reported-astra63-dec13-0037248-93.5":"reported-astra63-dec13-1631095-13.5"));
  const q=row.quote, start=Date.parse(row.start);
  const [away,home]=sport==="NFL"?row.eventId.split("_").slice(2):[row.away,row.home];
  const d={kind:"late-work-ezpz-prop",sport,date:row.date,eventId:row.eventId,away,home,start:row.start,
    playerId:row.playerId,player:row.player,market:row.market,side:q.thesis,line:q.threshold,receipt:q.receipt,
    book:q.book,basis:row.basis,source:q.source,decidedAt:sport==="NFL"?"2026-12-14T01:07:26.629346Z":new Date(start-1000).toISOString(),
    message:"https://chatgpt.com/c/fixture?messageId=explicit-final"};
  const read=(events,clock=start+10000,status="Pending")=>officialWorkProps(events,[{...row,status}],clock,"late");
  assert.throws(()=>read([d],start-1));
  assert.deepEqual(officialWorkProps([d],rows,start+1),[]);
  assert.deepEqual(read([]),[]);
  const [pick]=read([d]);
  assert.equal(pick.pickCategory,"tracking-only"); assert.equal(pick.publishedAt,null);assert.equal(pick.eligibleForPosting,false);
  const seen={kind:"late-production-readback",id:pick.id,observedAt:new Date(start+5000).toISOString()};
  for (const [status,result] of Object.entries({Pending:"PENDING",Out:"VOID",Excluded:"VOID",Win:"W",Loss:"L",Push:"P"})) {
    const [tracked]=read([d,seen],start+10000,status);
    assert.equal(tracked.result,result);assert.equal(tracked.publishedAt,seen.observedAt);
  }
  for(const change of [{line:q.threshold+1},{book:"Other"},{side:"Pass"},{decidedAt:row.start},{receipt:"other"}]) assert.throws(()=>read([{...d,...change}]));
  for(const extra of [d,{...d,kind:"final-work-ezpz-prop"},{...seen,kind:"production-readback"},{...seen,observedAt:new Date(start-1).toISOString()}]) assert.throws(()=>read([d,extra]));
  assert.throws(()=>read([d,seen,seen]));
});
