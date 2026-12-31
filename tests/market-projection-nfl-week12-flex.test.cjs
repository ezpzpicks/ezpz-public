const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const earlyWindow = require('./load-typescript.cjs')(path.resolve(__dirname,'../lib/pregameFinalWindow.ts'));
const source = fs.readFileSync(path.join(__dirname, "../lib/footballWeeklyMarket.ts"), "utf8");
const api = {};
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: api, require: id => id === './collegeSourceIdentity' ? require('./load-typescript.cjs')(require('node:path').resolve(__dirname,'../lib/collegeSourceIdentity.ts')) : id === './pregameFinalWindow' ? earlyWindow : ({}) });
const resolve = api.verifiedNflWeek12FlexClock;
const day = "2026-11-29", team = value => value.trim().toUpperCase();
const wall = (date, clock) => `${date}T${clock}:00-05:00`;
const fixtures = [
  ["2026_12_TEN_JAX", "401873090", "TEN", "JAX", "2026-11-29T16:05:00-05:00", "2026-11-29T18:00:00Z"],
  ["2026_12_NE_LAC", "401873093", "NE", "LAC", "2026-11-29T20:20:00-05:00", "2026-11-29T21:05:00Z"],
  ["2026_12_LV_CLE", "401873086", "LV", "CLE", "2026-11-29T13:00:00-05:00", "2026-11-30T01:20:00Z"],
];
for (const [id, espn, away, home, old, correct] of fixtures) {
  test(`NFL flex: ${away} at ${home} binds consensus to the verified kickoff`, () => {
    for (const key of [id, espn]) {
      assert.equal(resolve(key, day, away, home, old, team, wall), correct);
      assert.equal(resolve(key, day, away, home, correct, team, wall), correct);
      assert.equal(resolve(key, day, away, home, old.slice(11, 16), team, wall), correct);
      assert.equal(resolve(key, day, home, away, old, team, wall), undefined);
      assert.equal(resolve(key, "2026-11-30", away, home, old, team, wall), undefined);
      assert.equal(resolve(key, day, away, home, "2026-11-29T23:59:00Z", team, wall), undefined);
    }
    assert.equal(resolve("unrelated_id", day, away, home, old, team, wall), undefined);
  });
}
test("collector applies the corrected schedule clock when binding and when writing new sides", () => {
  assert.match(source, /function rowEventTime[\s\S]*?return verifiedNflWeek12FlexClock\(/);
  assert.match(source, /const matchedEventTime = rowEventTime\(matched\)/);
  assert.match(source, /const gameTime = nflKickoffIso\(split.date, rowEventTime\(scheduleRow \|\| \{\}\) \|\| split.eventTime\)/);
  assert.match(source, /const revisedClock=revisedFootballMarketKeys\.has\(gameKey\(split\)\);/);
  assert.match(source, /if \(saved\?\.snapshotStatus === "FINAL_PREGAME" && !revisedClock\) continue;/);
  assert.match(source, /if\(blockedFootballRevisions\.has\(gameKey\(split\)\)\)continue;/);
});
test("Week 14 flex binds fresh KC at CIN observations only at the official 1 pm start",()=>{
  const date="2026-12-13",early="2026-12-13T18:00:00Z";
  for(const id of ["2026_14_KC_CIN","401873119"]){
    for(const stamp of ["16:25","2026-12-13T21:25:00Z",early])
      assert.equal(resolve(id,date,"KC","CIN",stamp,team,wall),early);
    assert.equal(resolve(id,date,"CIN","KC","16:25",team,wall),undefined);
    assert.equal(resolve(id,date,"KC","CIN","13:30",team,wall),undefined);
    assert.equal(resolve(id,day,"KC","CIN",early,team,wall),undefined);
  }
  assert.equal(resolve("401873120",date,"KC","CIN","16:25",team,wall),undefined);
});
