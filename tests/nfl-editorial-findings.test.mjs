import test from "node:test";
import assert from "node:assert/strict";
import {focusRows,readFindings,validateFindingAppend} from "../lib/nflEditorialFindings.ts";
import {readLedger} from "../lib/nflAnalystLedger.ts";
const kickoff="2030-11-17T18:00:00Z",now=Date.parse(kickoff)-600000;
const f={kind:"finding",id:"finding_mock",date:"2030-11-17",eventId:"2030_11_CLE_TB",team:"CLE",playerId:"00-9999001",player:"Test Receiver",kickoff,market:"Receptions",
  angle:"Short-area catches",grade:"A-",support:"Conditional",rank:1,why:"Caught 18 of 24 short targets.",sample:"Previous 8 games",caveat:"Route allocation may change.",source:"https://example.org/usage",observedAt:"2030-11-17T15:00:00Z",reviewedAt:"2030-11-17T16:00:00Z",reviewer:"Fixture reviewer"};
Object.assign(f,{defense:{source:f.source,observedAt:f.observedAt,metrics:[{label:"WR catch rate allowed",value:"70%",sample:"100 prior WR targets",rank:6,outOf:32}]},usage:{source:f.source,observedAt:f.observedAt,metrics:[{label:"Short catch rate",value:"75%",sample:"24 targets"}]}});
const contract={eventId:f.eventId,team:f.team,playerId:f.playerId,market:f.market,side:"Over",line:3.5};
const selection={...contract,kind:"selection",id:"analyst_mock",date:f.date,away:"CLE",home:"TB",kickoff,player:f.player,decision:"reviewed-qualified",analyst:"ChatGPT",
  reviewer:f.reviewer,reviewedAt:f.reviewedAt,why:f.why,quote:{...contract,kickoff,observedAt:f.observedAt,validUntil:kickoff,source:"https://example.org/line"},
  evidence:{sample:f.sample,source:f.source,observedAt:f.observedAt}};
test("one contract can progress from watch to an attributed selection, or display a legacy selection alone",()=>{
  const picks=readLedger([selection],now);
  assert.equal(focusRows(readFindings([f],now),[])[0].pick,undefined);
  const linked=focusRows([f],picks); assert.equal(linked.length,1);assert.equal(linked[0].pick.line,3.5);
  assert.equal(focusRows([],picks)[0].finding,undefined);
  assert.throws(()=>focusRows([f],[{...picks[0],team:"TB"}]));
  assert.throws(()=>readLedger([f],now));
});
test("only bounded, pregame, attributed, public scouting can be added",()=>{
  validateFindingAppend([], [f], now);
  for(const patch of [{defense:{...f.defense,privateNotes:"x"}},{usage:{...f.usage,metrics:[]}},{grade:"95%"},{rank:13},{side:"Over"},{privateNotes:"do not publish"},{date:"2030-11-18"},{team:"LV"},{sample:"small"},{source:"file:///tmp/x"},{observedAt:kickoff}])
    assert.throws(()=>readFindings([{...f,...patch}],now));
  assert.throws(()=>validateFindingAppend([], [f],Date.parse(kickoff)));
  assert.throws(()=>validateFindingAppend([f],[{...f,grade:"B"}],now));
  assert.throws(()=>readFindings([f,{...f,id:"finding_other"}],now));
});
