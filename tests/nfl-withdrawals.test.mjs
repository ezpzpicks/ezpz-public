import assert from "node:assert/strict";
import test from "node:test";
import {officialOut} from "../scripts/nfl-withdrawal.mjs";
import {activeEditorial,withdrawnSubjects,injuryReportUrl} from "../lib/nflScoutingAvailability.ts";
import {focusRows} from "../lib/nflEditorialFindings.ts";
const f={eventId:"2026_12_CAR_TB",team:"TB",player:"Fixture Receiver",playerId:"00-9999999",kickoff:"2026-12-01T01:15:00Z",date:"2026-11-30",market:"Receptions",reviewedAt:"2026-11-30T11:00:00Z"};
const source=injuryReportUrl(f.eventId),playerProfile="/players/fixture-receiver/";
const receipt={sport:"NFL",status:"Out",source,playerProfile,...f,reviewedAt:"2026-11-30T12:00:00Z"};
delete receipt.market;
const now=Date.parse("2026-11-30T13:00:00Z");
const html=`<link rel="canonical" href="${source}"><h2>MONDAY, NOVEMBER 30TH</h2><section class="nfl-o-injury-report__unit">
<span class="nfl-c-matchup-strip__date-time">8:15 PM</span><span class="nfl-c-matchup-strip__date-timezone">EST</span>
<span class="nfl-c-matchup-strip__team-abbreviation">CAR</span><a class="nfl-c-matchup-strip__team-fullname">Panthers</a>
<span class="nfl-c-matchup-strip__team-abbreviation">TB</span><a class="nfl-c-matchup-strip__team-fullname">Buccaneers</a>
<div class="nfl-t-stats__title">Buccaneers</div><div><table><thead><tr>${["Player","Position","Injuries","Practice Status","Game Status"].map(c=>"<th>"+c+"</th>").join("")}</tr></thead>
<tbody><tr><td><a href="${playerProfile}">Fixture Receiver</a></td><td>WR</td><td>Foot</td><td>Limited</td><td>Out</td></tr></tbody></table></div></section>`;
test("official event, day, kickoff, team and unique full-name game designation",()=>{
  assert.equal(officialOut(html,f),playerProfile);
  for(const [from,to] of [["8:15","8:14"],["30TH","29TH"],["CAR</span>","TB</span>"],["Game Status","Status"],["Out","Questionable"],["Out","Doubtful"],["Out","Probable"],["Out",""],["www.nfl.com","example.com"],["Fixture Receiver","Fixture Receiver Jr."],["</tbody>",'<tr><td><a>Fixture Receiver</a></td></tr></tbody>']])
    assert.throws(()=>officialOut(html.replace(from,to),f));
});
test("filter scouting and attached markets only; preserve linked official selection and weather",()=>{
 const other={...f,player:"Other Receiver",playerId:"00-9999998"}, later={...f,eventId:"2026_13_TB_CAR"};
 const history=[f,other,later],market={...f,kind:"market"},weather={kind:"weather",eventId:f.eventId,kickoff:f.kickoff};
 const observations=[market,weather,{...market,playerId:other.playerId},{...market,eventId:later.eventId}];
 const hidden=withdrawnSubjects([receipt],history,now);
 const active=activeEditorial(history,observations,hidden);
 assert.deepEqual(active.findings,[other,later]);assert.deepEqual(active.observations,observations.slice(1));
 const pick={...f,side:"Over",line:5.5,result:"pending"};
 const row=focusRows(active.findings,[pick]).find(r=>r.pick);
 assert.equal(row.finding,undefined);assert.deepEqual(row.pick,pick);
 assert.equal(history.length,3);assert.equal(observations.length,4);
 for(const patch of [{sport:"NBA"},{date:"2026-12-01"},{status:"Probable"},{playerId:"00-9999998"},{reviewedAt:f.kickoff}])
  assert.throws(()=>withdrawnSubjects([{...receipt,...patch}],history,now));
});
