import test from 'node:test';
import assert from 'node:assert/strict';
import {activeNbaScouting} from '../lib/nbaScoutingAvailability.ts';
const a={eventId:'0022600999',playerId:'999',date:'2026-11-30',player:'Test Player',team:'SAS',tip:'2026-12-01T01:00:00Z'};
const b={...a,playerId:'888'},c={...a,eventId:'0022600998'};
const rows=[a,b,c],quotes=rows.map(x=>({...x,threshold:12.5}));
const out={...a,sport:'NBA',status:'Out',reviewedAt:'2026-11-30T20:08:00Z',source:'https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-11-30_03_00PM.pdf'};
test('only exact subject and its quotes hidden, history untouched',()=>{
  const active=activeNbaScouting(rows,quotes,[out]);
  assert.deepEqual(active.findings,[b,c]);assert.deepEqual(active.quotes,quotes.slice(1));
  assert.equal(rows.length,3);assert.equal(quotes.length,3);
});
test('reject unsupported status, source, identity and post-tip action',()=>{
  for(const patch of [{status:'Questionable'},{status:'Probable'},{source:'https://example.com/report.pdf'},{team:'MIL'},{reviewedAt:a.tip}])
    assert.throws(()=>activeNbaScouting(rows,quotes,[{...out,...patch}]));
});
