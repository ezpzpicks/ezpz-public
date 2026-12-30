import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {rankLocked, compareRank, tierFor} from '../lib/ncaamConfidenceRank.mjs';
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
