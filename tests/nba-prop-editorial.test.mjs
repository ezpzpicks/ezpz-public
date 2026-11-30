import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {appendCheck,readBoard} from "../lib/nbaPropEditorial.ts";
const fixture=n=>JSON.parse(fs.readFileSync(new URL("./fixtures/nba-props/"+n+".json",import.meta.url)));
const f=fixture("finding"),q=fixture("quote"),now=Date.parse("2026-11-30T17:00:00Z");
test("unpriced focus precedes attributable quote; immutable after tip",()=>{
  assert.equal(readBoard([f],now).quotes.length,0);
  assert.equal(appendCheck([f],[f,q],now).quotes.length,1);
  assert.throws(()=>appendCheck([f],[{...f,grade:"A+"}],now));
  assert.throws(()=>appendCheck([],[f],Date.parse(f.tip)));
  assert.equal(readBoard([f,q],Date.parse(f.tip)).quotes.length,1);
});
test("strict contract, order, evidence and capture",()=>{
  for(const row of [{...q,designation:"alt"},{...q,market:"Points + assists"},{...q,capturedAt:undefined},{...q,observedAt:f.reviewedAt},{...q,status:"closed"},{...q,privateNote:"fixture"}]) assert.throws(()=>readBoard([f,row],now));
  assert.throws(()=>readBoard([q,f],now));
  assert.throws(()=>readBoard([f,q,{...q,receipt:"again",observedAt:"2026-11-30T16:00:00Z"}],now));
  assert.throws(()=>readBoard([{...f,team:"LAL"}],now));
});
