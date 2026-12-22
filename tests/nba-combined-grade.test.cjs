const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const load = require("./load-typescript.cjs");
const { evaluateNbaCombinedSpread: evaluate } = load(path.join(__dirname, "../lib/nbaCombinedSpreadDecision.ts"));
const { passesCombinedGrade } = load(path.join(__dirname, "../lib/nbaCombinedSpreadGrade.ts"));
const base = { quoteValid: true, homeHandicap: 2.5, firstHomeHandicap: 1.5, reportsPaired: true,
  availability: { pending: -25, cleared: -25, ruledOut: 0, adjustedPending: -45.32542006, adjustedCleared: -45.32542006 },
  rating: { margin: 8, awayGames: 5, homeGames: 5 } };
const prices = (home,away) => ({ home: { odds: home, priceSource: "DraftKings" }, away: { odds: away, priceSource: "DraftKings" } });
test("uses the frozen away price, preserves availability priority, never falls through just because the price fails", () => {
  let x = evaluate(base, prices(-200,-116));
  assert.equal(x.grading.grade,"Primary");
  assert.equal(x.grading.line,-2.5);
  assert.equal(x.grading.direction,-1);
  assert.ok(Math.abs(x.grading.probability - .6538697515) < 1e-10);
  let y = evaluate(base,prices(-105,-200));
  assert.equal(y.state,"Ungraded");
  assert.equal(y.selection.branch,"Availability");
  assert.equal(y.grading.probability,x.grading.probability);
});
test("missing paired reports can reach margin; failed minimum keeps the chosen side", () => {
  const x = evaluate({...base, reportsPaired:false, homeHandicap:-16.5,
    rating:{...base.rating,margin:19.37191573}},prices(-110,100));
  assert.equal(x.selection.branch,"Margin");
  assert.equal(x.grading.line,-16.5);
  assert.ok(Math.abs(x.grading.probability-.5381814634)<1e-10);
  assert.equal(x.state,"Ungraded");
});
test("fail closed for missing or invalid sealed evidence and keep strict break-even", () => {
  assert.equal(evaluate({...base,quoteValid:false}, prices(-110,-110)).state,"Invalid");
  assert.equal(evaluate(base,null).state,"Invalid");
  assert.equal(passesCombinedGrade(.55,-110),true);
  assert.equal(passesCombinedGrade(.55 - 1e-10,-110),false);
  assert.equal(passesCombinedGrade(.6,-150),false);
});

test("pass preview extrapolates margin math without changing grade eligibility", () => {
  const {combinedMarginPreview} = load(path.join(__dirname,"../lib/nbaCombinedSpreadGrade.ts"));
  const at="2035-12-07T23:45:00Z";
  const pass={...base,reportsPaired:false,homeHandicap:-3.5,firstHomeHandicap:-3.5,rating:{margin:5,homeGames:6,awayGames:6}};
  const out=evaluate(pass,prices(-110,-110));
  assert.equal(out.state,"Pass");
  assert.equal(out.grading.probability,null);
  const preview=combinedMarginPreview(5,-3.5,at);
  assert.equal(preview.direction,1);
  assert.equal(preview.edge,1.5);
  assert.equal(preview.qualificationScore,2.375);
  assert.equal(preview.line,-3.5);
  assert.ok(Math.abs(preview.probability-1/(1+Math.exp(-(.5787965091-.2590996082)*.25)))<1e-12);
  const away=combinedMarginPreview(-5,3.5,at);
  assert.deepEqual({...away},{...preview,direction:-1});
  assert.equal(combinedMarginPreview(12,-3.5,at),null);
  assert.equal(combinedMarginPreview(1,0,at),null);
  assert.equal(combinedMarginPreview(NaN,-3.5,at),null);
});
