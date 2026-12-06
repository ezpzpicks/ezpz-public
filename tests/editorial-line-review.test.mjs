import test from "node:test";
import assert from "node:assert/strict";
import {contractKey,heldContracts} from "../lib/editorialLineReview.ts";
for(const sport of ["nba","nfl"]) test(sport+" only exact changed contracts pass and later resume",()=>{
  const f={eventId:sport==="nba"?"0022600999":"2026_13_DET_ATL",playerId:sport==="nba"?"123":"00-0000123",market:sport==="nba"?"Assists":"Receiving Yards",date:"2026-12-06",
    [sport==="nba"?"tip":"kickoff"]:"2026-12-06T23:00:00Z"};
  const stamp=n=>"2026-12-06T"+n+":00:00Z";
  const quote=(n,threshold)=>({...f,designation:"main",book:"Example",receipt:"q"+n,capturedAt:stamp(n),observedAt:stamp(n),status:"reported-main",threshold,source:"https://example.org"});
  const quotes=[quote(12,4.5),quote(13,5.5),quote(15,4.5)];
  const row={eventId:f.eventId,playerId:f.playerId,market:f.market,date:f.date,book:"Example",previousReceipt:"q12",currentReceipt:"q13",reviewer:"Editor",reviewedAt:stamp(14),reason:"Review of changed threshold",action:"pass"};
  const restore={...row,previousReceipt:"q13",currentReceipt:"q15",reviewedAt:stamp(16),action:"reactivate"};
  const check=(rows,qs,n,clock=17)=>heldContracts(rows,[f],qs,n,Date.parse(stamp(clock)));
  const active=check([row],quotes.slice(0,2),0);
  assert(active.has(contractKey(f)));assert(!active.has(contractKey({...f,market:"Other"})));
  assert(check([row],quotes).has(contractKey(f)));
  assert.equal(check([row,restore],quotes,1).size,0);
  for(const invalid of [{book:"Other"},{currentReceipt:"q12"},{market:"Other"},{reviewer:""},{action:"reactivate"}])
    assert.throws(()=>check([{...row,...invalid}],quotes.slice(0,2),0));
  for(const patch of [{threshold:4.5},{status:"closed"},{capturedAt:stamp(12)},{designation:"alternate"}])
    assert.throws(()=>check([row],[quotes[0],{...quotes[1],...patch}],0));
  assert.throws(()=>check([row],quotes,0));assert.throws(()=>check([row],quotes.slice(0,2),0,23));
  assert.throws(()=>check([row,{...restore,currentReceipt:"q13"}],quotes,1));
});
