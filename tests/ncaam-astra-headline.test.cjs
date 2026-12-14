const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

function loadTile(filename = "NcaamMobileMatchup", named = false) {
  const exports = {};
  const file = path.join(__dirname, `../app/${filename}.tsx`);
  const code = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, {
    exports,
    require: name => name === "./CoverProbability" ? loadTile("CoverProbability", true) : name === "./TeamLogoName" ? { TeamLogoName: ({ team }) => team, NcaamSpreadLabel: ({ selection }) => selection }
      : name === "./CompactMatchup" ? { savedNumber: n => n == null ? null : Number(n) }
      : name.startsWith(".") ? { ncaamProjectionAdjustments: () => null, projectionAdjustments: () => null }
      : require(name),
  });
  return named ? exports : exports.default;
}
const game = { "Game ID": "fixture-radford", "Game Time": "2026-12-13T18:00:00Z",
  "Away Team": "Radford", "Home Team": "Virginia Tech", Status: "STATUS_SCHEDULED", Completed: "FALSE" };
const view = { state: "Preview", away: "Radford", home: "Virginia Tech",
  evaluation: { score: { side: "Away", line: 19.5, edge: -1.11, combinedHome: 0.46,
    awayPoints: (142.5 - 18.39) / 2, homePoints: (142.5 + 18.39) / 2, total: 142.5 } } };
const totalView = { pick: "Under 142.5", edge: -0.8 };
function render(primary, teamScore = { away: 59.4, home: 82.3 }) {
  return renderToStaticMarkup(React.createElement(loadTile(), { game, primary, teamScore, totalView }));
}
test("same Astra margin drives the headline score and spread, while the independent total stays in place", () => {
  const [head, details] = render(view).split("<details>");
  assert.match(head, /Astra implied/);
  assert.match(head, />62\.1</);
  assert.match(head, />80\.4</);
  assert.match(head, /\+19\.5/);
  assert.match(head, /1\.11 pt edge/);
  assert.match(head, /Under 142\.5/);
  assert.match(head, /0\.8 pt edge/);
  assert.doesNotMatch(head, /59\.4|82\.3|Graded Play/);
  assert.match(details, /Team model.*59\.4 \/ 82\.3/);
  assert.match(details, /posted total of 142\.5/);
});
test("no Astra score keeps a separately named team fallback without an invented spread", () => {
  const [head] = render({ ...view, state: "Unavailable", evaluation: undefined }).split("<details>");
  assert.match(head, /Team projection/);
  assert.match(head, />59\.4</);
  assert.match(head, />82\.3</);
  assert.match(head, /Unavailable/);
});
test("market-only scores are distinguishable and never become a graded play", () => {
  const [head] = render({ ...view, state: "Market only",
    evaluation: { score: { ...view.evaluation.score, combinedHome: null } } }).split("<details>");
  assert.match(head, /Market implied/);
  assert.doesNotMatch(head, /Graded Play/);
});

test("the preview shows its individual selected-side inputs and leaves totals unpriced by Astra", () => {
  const score = {...view.evaluation.score, homeLine:-19.5, awayMoney:50, marketHome: .40, combinedHome: .456, homeCover: .428, classification: "Primary"};
  const html = render({...view, evaluation:{score}}).split("<details>")[0];
  assert.match(html, /data-primary="true"/);
  assert.match(html, />Pending</);
  assert.match(html,/Market model cover: 60.0%/); assert.match(html,/Combined model cover: 54.4%/); assert.match(html,/Spread money: 50% \(needs &lt;50%\)/);
  assert.doesNotMatch(html,/Cover Probability:/);
  for(const state of ["Locked","Preview"]){const conflicting=render({...view,state,evaluation:{score:{...score,marketHome:.52}}}).split("<details>")[0];assert.match(conflicting,/Market model cover: 48.0%/);assert.match(conflicting,/Combined model cover:/); const wrong=render({...view,state,evaluation:{score:{...score,homeLine:-20}}}).split("<details>")[0];assert.doesNotMatch(wrong,/model cover:|Spread money:/);}
  const dropped = render({...view, evaluation:{score:{...score, classification:"Watch"}}});
  assert.match(dropped, /data-primary="false"/);
});

test("Home and Away keep ties, exact money and the saved qualification", () => {
  for (const side of ["Home","Away"]) {
    const score={...view.evaluation.score,side,homeLine:-19.5,line:side==="Home"?-19.5:19.5,
      marketHome:.5,combinedHome:side==="Home"?.58:.42,homeMoney:43,awayMoney:57,classification:"Different sides"};
    const headline=render({...view,evaluation:{score}}).split("<details>")[0];
    assert.match(headline,/Market model cover: 50.0%/);
    assert.match(headline,/Combined model cover: 58.0%/);
    assert.ok(headline.includes("Spread money: "+(side==="Home"?43:57)+"%"));
    assert.match(headline,/data-primary="false"/);
    const missing=render({...view,evaluation:{score:{...score,combinedHome:null}}}).split("<details>")[0];
    assert.doesNotMatch(missing,/Combined model cover:/);
  }
});
