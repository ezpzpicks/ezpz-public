import test from "node:test";
import assert from "node:assert/strict";
import {settledUnits,pinnedPropPrice,summarizePerformance} from "../lib/recordPerformance.ts";
import {loadRecords} from "../scripts/editorial-record-data.mjs";
import {officialWorkProps} from "../lib/officialWorkProps.ts";
import {readFileSync} from "node:fs";

test("one-unit net at exact pinned odds; pending, push and void handled",()=>{
  assert.equal(settledUnits("W",-125),.8);
  assert.equal(settledUnits("W",125),1.25);
  assert.equal(settledUnits("L",null),-1);
  assert.equal(settledUnits("P",null),0);
  assert.equal(settledUnits("VOID",null),0);
  assert.equal(settledUnits("Pending",-110),null);
  assert.equal(settledUnits("W",null),null);
  assert.equal(pinnedPropPrice({thesis:"Under",overOdds:-130,underOdds:120}),120);
  assert.equal(pinnedPropPrice({thesis:"Over",underOdds:120}),null);
  const s=summarizePerformance([{outcome:"W",odds:125},{outcome:"L"},{outcome:"P"},{outcome:"VOID"},{outcome:"Pending"}]);
  assert.equal(s.units,.25);assert.equal(s.risk,3);assert.equal(s.pending,1);assert.equal(s.voids,1);assert.equal(s.estimated,0);
  assert.equal(s.roi,.25/3*100);assert.equal(s.winPct,50);
});
test("legacy unpriced winner estimates explicit, but unpriced loss is exact",()=>{
  const s=summarizePerformance([{outcome:"W"},{outcome:"L"}]);
  assert.equal(s.estimated,1);assert.equal(s.units,100/110-1);
  const empty=summarizePerformance([{outcome:"Pending"}]);
  assert.equal(empty.units,0);assert.equal(empty.roi,null);assert.equal(empty.winPct,null);
  const standard=summarizePerformance([{outcome:"W",odds:150}],true);
  assert.equal(standard.units,100/110);assert.equal(standard.estimated,0);
});
test("real archived NBA/NFL official prop receipts preserve selected-side prices",()=>{
  const events=JSON.parse(readFileSync(new URL("../data/official-work-props.json",import.meta.url)));
  for(const sport of ["NBA","NFL"]){
    const scoped=events.filter(e=>e.kind==="production-readback"?e.id.startsWith("work-prop/"+sport+"/"):e.sport===sport);
    const rows=officialWorkProps(scoped,loadRecords(sport),Date.parse("2026-12-26T04:30:00Z"));
    assert(rows.length>0);
    const priced=rows.filter(r=>r.odds!==null);
    assert(priced.length>0 && priced.every(r=>r.netUnits===settledUnits(r.result,r.odds)));
    if(sport==="NBA"){
      assert.equal(rows.find(r=>r.player==="Dyson Daniels").odds,-108);
      assert.equal(rows.find(r=>r.player==="Darius Acuff Jr.").odds,null);
    }
  }
});
