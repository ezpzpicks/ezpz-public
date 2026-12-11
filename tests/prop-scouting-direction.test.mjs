import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {contractKey} from "../lib/editorialLineReview.ts";
import {readBoard} from "../lib/nbaPropEditorial.ts";
import {focusRows,readFindings} from "../lib/nflEditorialFindings.ts";
import {readObservations} from "../lib/nflPropObservations.ts";
import {scoutingPropDirection} from "../lib/propScoutingDirection.ts";
import {contractsWithMainLines} from "../lib/publicPropLines.ts";

const load = path=>JSON.parse(fs.readFileSync(new URL(path,import.meta.url)));
const quote = load("./fixtures/nba-props/quote.json");

test("Dec. 10 Sengun and Jefferson have an explicit Over lean and separate reported receipts",()=>{
  const nba = load("../data/nba-prop-editorial.json");
  const sengun = nba.find(f=>f.kind==="finding" && f.eventId==="0022601226" && f.playerId==="1630578" && f.market==="Points");
  const sengunQuote = nba.find(q=>q.kind==="market" && contractKey(q)===contractKey(sengun) && q.book==="DraftKings" && q.status==="reported-main" && q.threshold===20.5);
  const nbaQuotes = readBoard([sengun,sengunQuote],Date.parse(sengun.tip)-1).quotes;
  assert.equal(nbaQuotes[0].thesis,undefined);
  assert.equal(scoutingPropDirection(sengun.why,sengun.market,nbaQuotes),"Over");

  const jefferson = load("../data/nfl-editorial-findings.json").find(f=>f.eventId==="2026_14_MIN_NE" && f.playerId==="00-0036322" && f.market==="Receptions");
  const jeffersonQuote = load("../data/nfl-prop-observations.json").find(q=>q.kind==="market" && contractKey(q)===contractKey(jefferson) && q.book==="BetMGM" && q.status==="reported-main" && q.threshold===7.5);
  const beforeKickoff = Date.parse(jefferson.kickoff)-1;
  const nflQuotes = readObservations([jeffersonQuote],focusRows(readFindings([jefferson],beforeKickoff),[]),beforeKickoff);
  assert.equal(nflQuotes[0].thesis,undefined);
  assert.equal(scoutingPropDirection(jefferson.angle,jefferson.market,nflQuotes),"Over");
});

test("explicit Under language and a validated structured thesis supply a lean",()=>{
  const unsigned = {...quote,thesis:undefined};
  for (const finding of ["Made threes Under lean. Opponents allow 2.4 per game.","Under scouting angle.","Conditional Under lean.","Lean: Under"]) {
    assert.equal(scoutingPropDirection(finding,"Made threes",[unsigned]),"Under",finding);
  }
  assert.equal(scoutingPropDirection("The guard averaged 8 assists.","Assists",[quote]),"Over");
  assert.equal(scoutingPropDirection("The guard averaged 8 assists.","Assists",[{...quote,thesis:"Under"}]),"Under");
});

test("missing, generic, ambiguous, neutral, and conflicting directions fail closed",()=>{
  const noThesis = {...quote,thesis:undefined};
  for (const finding of ["","Over the last four starts, he averaged 8 assists.","Model projection is over 6.5.","Over 6.5 in four of five games.",
    "They considered an Over lean.","Assists Over/Under lean.","Over lean or Under, pending lineup news.","Assists Over lean and Under lean.",
    "Over lean. No side selected.","Neutral. Over lean."]) {
    assert.equal(scoutingPropDirection(finding,"Assists",[noThesis]),null,finding);
  }
  assert.equal(scoutingPropDirection("No directional lean.","Assists",[quote]),null);
  assert.equal(scoutingPropDirection("Under lean.","Assists",[quote]),null);
  assert.equal(scoutingPropDirection("Assists Over lean.","Assists",[quote,{...quote,book:"Second book",thesis:"Under"}]),null);
  for (const last of [{...quote,status:"closed",threshold:undefined},{...quote,status:"unavailable",threshold:undefined},{...quote,threshold:NaN}]) {
    assert.equal(scoutingPropDirection("The guard averaged 8 assists.","Assists",[last]),null);
  }
});

test("an explicit lean leaves the public card subject to the existing sourced-line gate",()=>{
  const finding = load("./fixtures/nba-props/finding.json");
  assert.equal(scoutingPropDirection("Assists Under lean.","Assists",[]),"Under");
  assert.equal(contractsWithMainLines([]).has(contractKey(finding)),false);
  assert.equal(contractsWithMainLines([quote]).has(contractKey(finding)),true);
});
