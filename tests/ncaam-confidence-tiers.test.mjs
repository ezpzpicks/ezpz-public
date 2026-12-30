import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {rankLocked, rankPending, compareRank, tierFor} from '../lib/ncaamConfidenceRank.mjs';
const {dates,expected}=JSON.parse(fs.readFileSync(new URL('./fixtures/ncaam-confidence-v1.json',import.meta.url)));
const actual=dates.flatMap(({rows})=>rows.map(({receipt,fixture})=>rankLocked(receipt,fixture)).sort(compareRank));
test('Work frozen Python reference: exact 35 receipt levels, selections, unrounded scores and tier order',()=>{
  assert.equal(actual.length,35);
  assert.equal(expected.length,35);
  actual.forEach((r,i)=>{
    const [id,market,tier,score]=expected[i];
    assert.equal(r.id,id);assert.equal(r.market,market);assert.equal(r.tier,tier);assert(Math.abs(r.pointScore-score)<1e-10);
  });
});
test('rank is outcome-independent; invalid seals, policy, identity, pending and unqualified receipts excluded',()=>{
 for(const {rows} of dates)for(const {receipt:v,fixture:f} of rows){
   const original=rankLocked(v,f);
   const quote=v.policy==='ncaam-progressive-v2'?v.evaluation.quoteAt:v.quoteAt;
   assert.equal(rankLocked({...v,sealedAt:new Date(Date.parse(quote)-1).toISOString()},f),null);
   assert.equal(rankLocked({...v,sealedAt:new Date(Date.parse(v.tipoff)-419999).toISOString()},f),null);
   for(const rejected of [{...v,grade:null},{...v,sealedAt:null},{...v,policy:'different'},{...v,sealedAt:v.tipoff},{...v,gameId:'mismatch'},{...v,date:'2026-12-19'},{...v,awayId:'wrong'}])
     assert.equal(rankLocked(rejected,f),null);
   assert.equal(rankLocked(v,{...f,'Game Time':'2026-12-01T00:00:00Z'}),null);
   if(v.policy==='ncaam-progressive-v2'){
     assert.equal(rankLocked({...v,state:'Preview'},f),null);
     assert.equal(rankLocked({...v,evaluation:{...v.evaluation,score:{...v.evaluation.score,classification:'Watch'}}},f),null);
     assert.equal(rankLocked({...v,evaluation:{...v.evaluation,score:{...v.evaluation.score,tickets:v.evaluation.score.money}}},f),null);
   } else {
     assert.equal(rankLocked({...v,grade:'B−'},f),null);
     assert.equal(rankLocked({...v,edge:-v.edge},f),null);
   }
   assert.deepEqual(original,rankLocked({...v,result:'L'},f));
 }
 assert.equal(tierFor(11/21,'S'),null);
 assert.equal(tierFor(NaN,'S'),null);
 assert.equal(tierFor(1,'T'),null);
});

test('Richmond current pending grade ranks from exact Model 1 and expires before tip',()=>{
 const {fixture:f,receipt:v,observedAt}=JSON.parse(fs.readFileSync(new URL('./fixtures/ncaam-confidence-pending-richmond.json',import.meta.url)));
 const now=Date.parse(observedAt);
 const r=rankPending(v,f,now);
 assert.equal(r.tier,'Silver');
 assert.equal(r.side,'Away');assert.equal(r.line,8.5);
 assert.equal(r.probability,1-v.evaluation.score.marketHome);
 assert.equal(rankLocked(v,f),null);
 const altered=(score)=>({...v,evaluation:{...v.evaluation,score:{...v.evaluation.score,...score}}});
 assert.equal(rankPending(altered({marketHome:.43,letter:'A'}),f,now).tier,'Diamond');
 for(const invalid of [altered({classification:'Below threshold'}),altered({tickets:34}),altered({line:7.5}),altered({combinedHome:null}),
   {...v,policy:'legacy'}, {...v,state:'Locked'}, {...v,gameId:'1'}, {...v,evaluation:{...v.evaluation,recordId:null}}, {...v,evaluation:{...v.evaluation,quoteAt:v.tipoff}}])
   assert.equal(rankPending(invalid,f,now),null);
 assert.equal(rankPending(v,{...f,Status:'STATUS_IN_PROGRESS'},now),null);
 assert.equal(rankPending(v,f,Date.parse(v.tipoff)),null);
 assert.equal(rankPending(v,{...f,'Game Time':'2026-12-31T00:30Z'},now),null);
});
