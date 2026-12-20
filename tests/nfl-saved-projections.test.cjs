const {test}=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"), ts=require("typescript"), React=require("react");
const {renderToStaticMarkup}=require("react-dom/server");
for (const ext of [".ts",".tsx"]) require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{
  fileName:f,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,jsx:ts.JsxEmit.ReactJSX}
}).outputText,f);
const {NFL_ASTRA,NFL_ASTRA_HASH,nflAstraContextHash}=require("../lib/nflAstraPolicy.ts");
const hook=require("../app/useNflGradeDecisions.ts");
let gradeView;
hook.useNflGradeDecisions=()=>gradeView;
let displayFinals=[];
require("../app/SlateDisplayFinals.tsx").useSlateDisplayFinals=()=>displayFinals;
const Board=require("../app/NcaafModelBoard.tsx").default;
const day="2026-12-19";
const game=(id,away,home,a,h,overrides={})=>({
  "Game ID":id,Date:day,"Away Team":away,"Home Team":home,"Game Time":"2026-12-20T01:20:00Z",
  "Projected Away":a,"Projected Home":h,"Spread Pick":away+" +3","Total Pick":"Under 56.5",
  "Market Home Spread":"-3","Market Total":"56.5","Spread Grade":"A","Total Grade":"A",
  "Away Score":"24","Home Score":"27",Status:"STATUS_FINAL",Completed:"TRUE",...overrides
});
const dec19=[
  game("2026_15_CHI_BUF","CHI","BUF","27.2","29.5"),
  game("2026_15_SEA_PHI","SEA","PHI","26.0","17.3")
];
const show=(rows,{date=day,decisions=[],error=false,stale=false,finals=[]}={})=>{
  displayFinals=finals;
  gradeView={error,view:error?null:{date,policy:NFL_ASTRA,contextReceipt:{date,games:[]},enabled:true,
    decisions,pendingAdjustedGrades:[]}};
  return renderToStaticMarkup(React.createElement(Board,{sport:"NFL",fullSlate:true,rows,groups:[],today:date,boardStale:stale}));
};
test("dated completed Bears–Bills and Seahawks–Eagles regain archived scores and lines without grades",()=>{
  const s=show(dec19);
  assert.equal((s.match(/Saved forecast · Not a verified Astra snapshot/g)||[]).length,4);
  for(const token of ["27.2","29.5","26.0","17.3","CHI +3","Under 56.5"]) assert.ok(s.includes(token),token);
  assert.doesNotMatch(s,/No verified pregame projection|Graded Play|Grade A/);
});
test("a completed archived row with an unverified overlay shows the saved baseline instead",()=>{
  const date="2026-12-13";
  const row=game("401873000","CHI","MIA","24.3","13.2",{Date:date,
    "Completed Projection JSON": JSON.stringify({"Projected Home":"99","Projected Away":"99","Market Tracking JSON":"{}"})});
  const s=show([row],{date,error:true,stale:true});
  assert.match(s,/Saved forecast/);
  assert.match(s,/24\.3/);
  assert.doesNotMatch(s,/>99(?:\.0)?<|Graded Play|Grade A/);
});
test("unstarted, in-progress, duplicate, misdated and scoreless rows cannot use the fallback",()=>{
  for(const rows of [
    [{...dec19[0],Completed:"FALSE",Status:"STATUS_SCHEDULED"}],
    [{...dec19[0],Completed:"FALSE",Status:"STATUS_IN_PROGRESS"}],
    [dec19[0],dec19[0]],
    [{...dec19[0],Date:"2026-12-13"}],
    [{...dec19[0],"Projected Away":""}]
  ]) {
    const s=show(rows);
    assert.doesNotMatch(s,/Saved forecast|Graded Play|27\.2/);
    assert.match(s,/No verified pregame projection/);
  }
});
test("a conflicting Astra receipt cannot turn the fallback into a graded play",()=>{
  const s=show([dec19[0]],{decisions:[{gameId:dec19[0]["Game ID"],policy:NFL_ASTRA,date:day,home:"NYG",projections:[{},{}]}]});
  assert.match(s,/Saved forecast/);
  assert.doesNotMatch(s,/Graded Play|Grade A/);
});

test("verified ESPN final maps a dated native archive row to its real Astra snapshot",()=>{
  const date="2026-12-13", tip="2026-12-13T18:00:00Z", id="401873110";
  const row=game("2026_14_ATL_CLE","ATL","CLE","16.8","15.6",{
    Date:date,"Game Time":tip,Status:"",Completed:""
  });
  const final={gameId:row["Game ID"],date,sourceGameId:id,source:"ESPN",awayTeam:"ATL",homeTeam:"CLE",
    awayScore:13,homeScore:27};
  const receipt={gameId:id,date,away:"ATL",home:"CLE",tipoff:tip,publishedAt:"2026-12-13T17:46:00Z",
    confirmedAt:"2026-12-13T17:43:00Z",policy:NFL_ASTRA,hash:NFL_ASTRA_HASH,contextHash:nflAstraContextHash(date),
    proof:"1".repeat(64),evidence:{market:{source:"ScoresAndOdds",paired:4},homeLine:-3,total:45,builder:{phase:"pregame"}},
    markets:[],projections:[{market:"Spread",side:"CLE",line:-3,edge:1,projection:4,probability:0.51,qualified:false},
      {market:"Total",side:"Under",line:45,edge:-0.5,projection:44.5,probability:0.51,qualified:false}]};
  const rendered=show([row],{date,decisions:[receipt],finals:[final]});
  assert.match(rendered,/class="nflAstra"/);
  assert.match(rendered,/>20\.3</);
  assert.match(rendered,/>24\.3</);
  assert.doesNotMatch(rendered,/Saved forecast/);
  const conflicting=show([row],{date,decisions:[{...receipt,tipoff:"2026-12-13T18:20:00Z"}],finals:[final]});
  assert.match(conflicting,/Saved forecast/);
  assert.doesNotMatch(conflicting,/Graded Play|>20\.3</);
});

const replayFile=process.env.NFL_HISTORY_PRODUCTION_FIXTURE;
test("read-only public replay shows all 15 archived Astra projections with unchanged receipts", {skip:!replayFile},()=>{
  const days=JSON.parse(fs.readFileSync(replayFile,"utf-8"));
  const hashes=new Set();
  for(const [date,{rows,view,finals}] of Object.entries(days)) {
    assert.equal(view.policy,NFL_ASTRA);
    assert.equal(finals.length,rows.length,date);
    assert.equal(view.decisions.filter(c=>c.projections).length,rows.length,date);
    displayFinals=finals;
    gradeView={view,error:false};
    const s=renderToStaticMarkup(React.createElement(Board,{sport:"NFL",fullSlate:true,rows,groups:[],today:date}));
    const {document}=require("linkedom").parseHTML(s);
    const cards=[...document.querySelectorAll(".nflAstra")];
    assert.equal(cards.length,rows.length,date);
    assert.doesNotMatch(s,/Saved forecast · Not a verified Astra snapshot|No verified pregame projection/);
    for (const card of cards){
      const final=finals.find(f=>f.gameId===card.getAttribute("data-game-id"));
      const receipt=view.decisions.find(c=>c.gameId===final?.sourceGameId);
      assert.ok(receipt,date);
      hashes.add(receipt.hash);
      const [spread,total]=receipt.projections;
      const scores=card.querySelectorAll(".nflAstraScore");
      assert.equal(scores[1].querySelector("strong").textContent,((total.projection-spread.projection)/2).toFixed(1));
      assert.equal(scores[2].querySelector("strong").textContent,((total.projection+spread.projection)/2).toFixed(1));
      assert.equal(card.querySelectorAll(".nflAstraLabel span").length,receipt.markets.length);
    }
  }
  assert.equal(hashes.size,1);
});
