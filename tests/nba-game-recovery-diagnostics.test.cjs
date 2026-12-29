const {test}=require("node:test");
const assert=require("node:assert/strict");
const ts=require("typescript");
const fs=require("node:fs");
const mod={exports:{}};
new Function("module","exports",ts.transpileModule(fs.readFileSync("lib/gameRecoveryDiagnostics.ts","utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
}).outputText)(mod,mod.exports);
const {basketballRecoveryCandidates,investigatePublicGameFailures}=mod.exports;
const date="2026-12-29",now=Date.parse("2026-12-29T23:00:00Z"),tipoff="2026-12-30T00:00:00Z";
const g=(gameId,away,home,tip=tipoff)=>({gameId,away,home,tipoff:tip,date,awayId:"1",homeId:"2",status:"STATUS_SCHEDULED"});
test("isolates exact inconsistent, grade-deferred and near-missing games, not healthy or future openings",()=>{
  const games=[g("401910001","A","B"),g("401910002","C","D"),g("401910003","E","F"),g("401910004","G","H","2026-12-30T03:00:00Z")];
  let c=basketballRecoveryCandidates(games,["A @ B","G @ H"],[],["401910002"],["401910005","../bad"],date,now);
  assert.deepEqual(c.map(x=>x.gameId),["401910001","401910002","401910005"]);
  c=basketballRecoveryCandidates(games,[],[`${date}|401910001: malformed movement`],[],[],date,now);
  assert.equal(c[0].category,"market_history_or_pair");
});
test("read-only exact witness probes once per ID, rejects mismatched identity, never processes expired games",async()=>{
  const c={gameId:"401910001",date,tipoff,category:"market_missing",awayId:"1",homeId:"2"};
  let calls=[];
  const fixture=id=>({header:{id,competitions:[{id,date:tipoff,competitors:[{homeAway:"away",team:{id:"1"}},{homeAway:"home",team:{id:"2"}}],status:{type:{state:"pre",name:"STATUS_SCHEDULED",completed:false}}}]},pickcenter:[{}]});
  const fake=async(url,options)=>{calls.push([url,options]);const id=new URL(url).searchParams.get("event");
    return {ok:true,json:async()=>fixture(id==="401910002"?"401910099":id)}};
  const rows=await investigatePublicGameFailures("NBA",[c,c,{...c,gameId:"401910002"},{...c,gameId:"401910003",tipoff:"2026-12-29T22:00:00Z"}],fake,now);
  assert.equal(calls.length,2);
  assert.ok(calls.every(x=>x[1].cache==="no-store"&&!x[1].method));
  assert.deepEqual(rows.map(x=>x.diagnosticState),["exact_pregame_witness","identity_unverified"]);
  assert.ok(rows.every(x=>x.nextAction.includes("never a grade")));
});
test("conflicting clock cannot authorize recovery",async()=>{
  const c={gameId:"401910001",date,tipoff,category:"schedule"};
  const fake=async()=>({ok:true,json:async()=>({header:{id:c.gameId,competitions:[{id:c.gameId,date:"2026-12-30T00:15:00Z",competitors:[{homeAway:"away",team:{id:"1"}},{homeAway:"home",team:{id:"2"}}]}]}})});
  const rows=await investigatePublicGameFailures("NFL",[c],fake,now);
  assert.equal(rows[0].diagnosticState,"source_clock_conflict");
});
