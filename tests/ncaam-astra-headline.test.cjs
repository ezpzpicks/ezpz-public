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

test("the preview uses its selected-side blend and leaves totals unpriced by Astra", () => {
  const score = {...view.evaluation.score, marketHome: .40, combinedHome: .456, homeCover: .428, classification: "Primary"};
  const html = render({...view, evaluation:{score}}).split("<details>")[0];
  assert.match(html, /data-primary="true"/);
  assert.match(html, />Pending</);
  assert.match(html, /Cover Probability: 57.2%/);
  assert.equal(html.match(/Cover Probability/g).length, 1);
  const dropped = render({...view, evaluation:{score:{...score, classification:"Watch"}}});
  assert.match(dropped, /data-primary="false"/);
});
