import test from "node:test";
import assert from "node:assert/strict";
import {movement,readObservations,validateObservationAppend} from "../lib/nflPropObservations.ts";
const start="2030-12-01T22:00:00Z",observedAt="2030-12-01T20:15:00Z",now=Date.parse(start)-1;
const focus=[{eventId:"2030_13_CAR_TB",playerId:"00-1234567",kickoff:start,finding:{market:"Receptions",reviewedAt:"2030-12-01T19:00:00Z"}}];
const common={eventId:focus[0].eventId,kickoff:start,observedAt,source:"https://example.org/receipt",receipt:"first"};
const m={...common,kind:"market",playerId:focus[0].playerId,market:"Receptions",designation:"main",book:"Fixture book",status:"verified-main",threshold:4.5,thesis:"Over"};
const next={...m,receipt:"second",threshold:5.5,observedAt:"2030-12-01T21:15:00Z"};
const w={...common,kind:"weather",venue:"Fixture Field",roof:"outdoor",issuedAt:"2030-12-01T19:05:00Z",validFrom:start,validUntil:"2030-12-01T23:00:00Z",windMph:9};
test("verified thresholds give opposing interpretations for Over and Under",()=>{
  for(const thesis of ["Over","Under"]) for(const threshold of [3.5,5.5]){
    const series=[{...m,thesis},{...next,threshold,thesis}];
    assert.deepEqual(movement(readObservations(series,focus,now)),{arrow:threshold>m.threshold?"↑":"↓",agrees:(threshold>m.threshold)===(thesis==="Over")});
  }
  for(const last of [{...next,book:"Elsewhere"},{...next,threshold:4.5,overOdds:-130},{...next,thesis:undefined},{...next,status:"reported-main"}]) assert.equal(movement([m,last]),null);
  assert.equal(movement([m]),null);
  assert.equal(movement([m,{...m,status:"closed"},next]),null);
});
test("reject wrong contracts, stale cached evidence and edits while preserving closures and odds-free rows",()=>{
  for(const patch of [{receipt:m.receipt},{designation:"alt"},{playerId:"unmatched"},{status:"closed"},{observedAt:start},{kickoff:observedAt},{privateNotes:"x"},{observedAt:"2030-12-01T18:59:00Z"}])
    assert.throws(()=>readObservations([m,{...next,...patch}],focus,now));
  assert.throws(()=>readObservations([{...m,capturedAt:observedAt},{...next,capturedAt:observedAt}],focus,now));
  assert.doesNotThrow(()=>readObservations([m,{...next,status:"unavailable",threshold:undefined}],focus,now));
  assert.throws(()=>validateObservationAppend([m],[next],focus,now));
  assert.throws(()=>validateObservationAppend([], [m],focus,Date.parse(start)));
});
test("forecast must cover kickoff and support optional impact",()=>{
  readObservations([w],focus,now);
  for(const patch of [{validUntil:start},{issuedAt:start},{precipPct:101},{impact:"Unsupported"},{privateNotes:"x"}]) assert.throws(()=>readObservations([{...w,...patch}],focus,now));
});
