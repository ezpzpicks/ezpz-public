import test from "node:test";
import assert from "node:assert/strict";
import {readReplay,practiceSchedule,validateReplayAppend} from "../lib/nflPracticeReplay.ts";
import {readFindings} from "../lib/nflEditorialFindings.ts";
import {readLedger} from "../lib/nflAnalystLedger.ts";
const r={mode:"retrospective-practice-replay",date:"2026-11-29",generatedAt:"2026-11-30T03:00:00Z",reviewer:"Fixture reviewer",historyThroughWeek:11,targetGamesExcluded:true,
 games:Object.entries(practiceSchedule).map(([eventId,kickoff])=>({eventId,kickoff,passReason:"Too few reconciled prior opportunities.",findings:[]}))};
const now=Date.parse(r.generatedAt);
test("practice archive is restricted to the complete scheduled slate",()=>{
  assert.equal(readReplay([r],now).games.length,10);
  for(const patch of [{mode:"selection"},{date:"2026-11-30"},{games:r.games.slice(1)},{games:Array(10).fill(r.games[0])},{targetGamesExcluded:false},{historyThroughWeek:12},{generatedAt:"2026-12-01T01:00:00Z"},{result:"W"}])
    assert.throws(()=>readReplay([{...r,...patch}],now));
  assert.throws(()=>readLedger([r],now));assert.throws(()=>readFindings([r],now));
  assert.throws(()=>validateReplayAppend([r],[],now));
});
test("archived rates require distinct receipt and as-of times, without side or settlement",()=>{
  const block={source:"https://example.org/prior",asOf:"2026-11-25T12:00:00Z",retrievedAt:r.generatedAt,metrics:[{label:"Catch rate",value:"70%",sample:"40 prior targets"}]};
  const f={playerId:"00-9999001",player:"Test Receiver",team:"NO",market:"Receptions",angle:"Short targets",grade:"B+",support:"Conditional",rank:1,why:"Caught 7 of 10 targets.",caveat:"Routes may change.",defense:block,usage:block};
  const withFinding=f=>({...r,games:[{eventId:r.games[0].eventId,kickoff:r.games[0].kickoff,findings:[f]},...r.games.slice(1)]});
  assert.equal(readReplay([withFinding(f)],now).games[0].findings.length,1);
  for(const patch of [{line:3.5},{odds:-110},{projection:4.5},{result:"Won"},{privateNotes:"x"},{usage:{...block,asOf:r.games[0].kickoff}},{defense:{...block,retrievedAt:"2027-01-01T00:00:00Z"}}])
    assert.throws(()=>readReplay([withFinding({...f,...patch})],now));
});
