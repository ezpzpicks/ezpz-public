import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {contractKey} from "../lib/editorialLineReview.ts";
import {readBoard} from "../lib/nbaPropEditorial.ts";
import {readObservations} from "../lib/nflPropObservations.ts";
import {contractsWithMainLines} from "../lib/publicPropLines.ts";

const load = path => JSON.parse(fs.readFileSync(new URL(path,import.meta.url)));
const finding = load("./fixtures/nba-props/finding.json");
const nbaQuote = load("./fixtures/nba-props/quote.json");
const clock = Date.parse("2026-11-30T17:00:00Z");
const nflFocus = {eventId:"2026_13_CAR_TB",playerId:"00-1234567",kickoff:finding.tip,
  finding:{market:"Receptions",reviewedAt:finding.reviewedAt}};
const nflQuote = {kind:"market",eventId:nflFocus.eventId,playerId:nflFocus.playerId,kickoff:nflFocus.kickoff,
  market:"Receptions",designation:"main",book:"Fixture Book",status:"reported-main",threshold:0,
  source:"https://example.org/lined",observedAt:nbaQuote.observedAt,receipt:"nfl-main"};

test("the Dec. 10 recorded Sengun line qualifies without prices and leaves the unlined finding private",()=>{
  const ledger = load("../data/nba-prop-editorial.json");
  const date = "2026-12-10";
  const sengun = ledger.find(r=>r.kind==="finding" && r.date===date && r.playerId==="1630578" && r.market==="Points");
  const unlined = ledger.find(r=>r.kind==="finding" && r.date===date && r.playerId==="1631117" && r.market==="Rebounds");
  const quote = ledger.find(r=>r.kind==="market" && contractKey(r)===contractKey(sengun) && r.status==="reported-main" && r.threshold===20.5);
  const board = readBoard([sengun,unlined,quote],Date.parse(sengun.tip)-1);
  assert.deepEqual([...contractsWithMainLines(board.quotes)],[contractKey(sengun)]);
  assert.equal(board.quotes[0].overOdds,undefined);
  assert.ok(!contractsWithMainLines(board.quotes).has(contractKey(unlined)));
  assert.equal(board.findings.length,2);
});

test("the last receipt per exact contract and normalized book controls visibility",()=>{
  const open = {...nflQuote,threshold:4.5};
  const closed = {...open,book:"fixture book",receipt:"closed",status:"closed",threshold:undefined,observedAt:"2026-11-30T16:10:00Z"};
  const unavailable = {...closed,status:"unavailable"};
  const reopened = {...open,receipt:"reopened",threshold:0,observedAt:"2026-11-30T16:20:00Z"};
  const anotherBook = {...open,book:"Second Book",receipt:"independent"};
  const read = obs=>contractsWithMainLines(readObservations(obs,[nflFocus],clock));
  for (const halt of [closed,unavailable]) {
    assert.equal(read([open,halt]).size,0);
    assert.deepEqual([...read([open,anotherBook,halt])],[contractKey(open)]);
    assert.deepEqual([...read([open,halt,reopened])],[contractKey(open)]);
  }
  const keys=read([open]);
  for (const change of [{eventId:"other"},{playerId:"00-1234568"},{market:"Receiving Yards"}]) {
    assert.ok(!keys.has(contractKey({...open,...change})));
  }
});

test("each sport keeps its existing numeric validation, including legitimate zero thresholds",()=>{
  const nba = threshold=>readBoard([finding,{...nbaQuote,threshold}],clock).quotes;
  const nfl = threshold=>readObservations([{...nflQuote,threshold}],[nflFocus],clock);
  for (const invalid of [null,undefined,"0",NaN,Infinity]) {
    assert.throws(()=>nba(invalid));
    assert.throws(()=>nfl(invalid));
    assert.equal(contractsWithMainLines([{...nflQuote,threshold:invalid}]).size,0);
  }
  assert.throws(()=>nba(-1));
  assert.throws(()=>nfl(5001));
  assert.ok(contractsWithMainLines(nba(0)).has(contractKey(finding)));
  assert.ok(contractsWithMainLines(nfl(0)).has(contractKey(nflQuote)));
  assert.ok(contractsWithMainLines(nfl(-0.5)).has(contractKey(nflQuote)));
  assert.equal(contractsWithMainLines([{...nflQuote,designation:"alternate"}]).size,0);
});
