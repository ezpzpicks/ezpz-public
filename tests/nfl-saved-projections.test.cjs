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
let now=Date.parse("2026-12-25T15:28:00Z");
require("../app/usePendingGradeClock.ts").usePendingGradeClock=()=>now;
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
const show=(rows,{date=day,decisions=[],error=false,stale=false,finals=[],contextReceipt,pending=[],display=[],saved=[],unavailable=[]}={})=>{
  displayFinals=finals;
  gradeView={error,view:error?null:{date,policy:NFL_ASTRA,contextReceipt:contextReceipt||{date,games:[]},enabled:true,
    decisions,pendingAdjustedGrades:pending,displayPendingPreviews:display,displaySavedProjections:saved,unavailable}};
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
test("unverified unstarted, in-progress, duplicate, misdated and scoreless rows cannot use the fallback",()=>{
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

const christmasFile=process.env.NFL_DISPLAY_PRODUCTION_FIXTURE;
test("saved native pregame forecast stays visible on a market clock conflict, never a grade",()=>{
  const date="2026-12-25", tip="2026-12-25T18:00:00Z", id="401873141";
  const row=game(id,"Green Bay Packers","Chicago Bears","22.5","26.6",{
    Date:date,"Game Time":"1:00 PM",Completed:"FALSE",Status:"STATUS_SCHEDULED",
    "Build At":"2026-12-25T13:08:31Z","Build Phase":"early","Build Policy":"nfl-auto-rotowire-v1",
    "Spread Pick":"CHI -3.5","Total Pick":"Over 47.5","Spread Edge":"0.56","Total Edge":"1.56",
    "Market Home Spread":"-3.5","Market Total":"47.5"});
  const contextReceipt={date,hash:"a".repeat(64),frozenAt:"2026-12-25T05:27:02Z",
    games:[{id,tip,away:"GB",home:"CHI"}]};
  const opts={date,contextReceipt,unavailable:[{gameId:id,reason:"Market display clock, line or split conflict"}]};
  const s=show([row],opts);
  assert.match(s,/Saved projection · Astra update pending/);
  assert.match(s,/>22\.5</); assert.match(s,/>26\.6</);
  assert.match(s,/CHI -3\.5/); assert.match(s,/Over 47\.5/);
  assert.match(s,/data-primary="false"/);
  assert.doesNotMatch(s,/Graded Play|Grade A|Model probability|Awaiting inputs/);
  assert.match(show([{...row,Status:"STATUS_IN_PROGRESS"}],opts),/Saved projection · Astra update pending/);
  for(const rows of [
    [row,row], [{...row,Date:"2026-12-24"}], [{...row,"Home Team":"NYG"}],
    [{...row,"Game Time":"2:00 PM"}], [{...row,"Build At":tip}],
    [{...row,"Build At":"invalid"}], [{...row,"Build Policy":"unknown"}],
    [{...row,"Projected Away":""}], [{...row,Status:"STATUS_POSTPONED"}]
  ]) assert.doesNotMatch(show(rows,opts),/Saved projection · Astra update pending/);
  assert.doesNotMatch(show([row],{...opts,contextReceipt:{...contextReceipt,games:[...contextReceipt.games,...contextReceipt.games]}}),/Saved projection · Astra update pending/);
  const receipt={gameId:id,date,away:"GB",home:"CHI",tipoff:tip,expiresAt:Date.parse(tip)-900000,
    confirmedAt:"2026-12-25T15:00:00Z",policy:NFL_ASTRA,hash:NFL_ASTRA_HASH,contextHash:contextReceipt.hash,
    proof:"1".repeat(64),evidence:{market:{source:"ScoresAndOdds",paired:4},homeLine:-3.5,total:47.5,builder:{phase:"early"}},
    markets:[],projections:[{market:"Spread",side:"CHI",line:-3.5,edge:0.5,projection:4,probability:0.51,qualified:false},
      {market:"Total",side:"Over",line:47.5,edge:0.5,projection:48,probability:0.51,qualified:false}]};
  const current=show([row],{...opts,pending:[receipt]});
  assert.match(current,/class="nflAstra"/);
  assert.doesNotMatch(current,/Saved projection · Astra update pending/);
});
test("live Christmas production fixture retains all three actual saved forecasts", {skip:!christmasFile},()=>{
  const {rows,view}=JSON.parse(fs.readFileSync(christmasFile,"utf8"));
  const s=show(rows,{date:view.date,contextReceipt:view.contextReceipt,unavailable:view.unavailable});
  const {document}=require("linkedom").parseHTML(s);
  const cards=[...document.querySelectorAll(".astraSlateTile")];
  assert.equal(cards.length,3);
  for(const row of rows){
    const card=cards.find(c=>c.getAttribute("data-game-id")===row["Game ID"]);
    assert.ok(card);
    assert.equal(card.getAttribute("data-primary"),"false");
    assert.ok(card.textContent.includes("Saved projection · Astra update pending"));
    assert.ok(card.textContent.includes(Number(row["Projected Away"]).toFixed(1)));
    assert.ok(card.textContent.includes(Number(row["Projected Home"]).toFixed(1)));
    assert.ok(card.textContent.includes(row["Spread Pick"]));
    assert.ok(card.textContent.includes(row["Total Pick"]));
    assert.doesNotMatch(card.textContent,/Graded Play|Grade A|Market display clock/);
  }
});

test("qualifying display-only preview shows Pending until kickoff, final/nonqualifier takes precedence",()=>{
  const date="2026-12-25", tip="2026-12-25T18:00:00Z", id="401873141", original=now;
  const row=game(id,"GB","CHI","22.5","26.6",{Date:date,"Game Time":"1:00 PM",Completed:"FALSE",Status:"STATUS_SCHEDULED",
    "Build At":"2026-12-25T13:08:31Z","Build Phase":"early","Build Policy":"nfl-auto-rotowire-v1"});
  const contextReceipt={date,hash:"a".repeat(64),frozenAt:"2026-12-25T05:27:02Z",games:[{id,tip,away:"GB",home:"CHI"}]};
  const spread={market:"Spread",side:"CHI",line:-3.5,edge:2,projection:5.5,probability:0.56,qualified:true,push:0},
    total={market:"Total",side:"Over",line:47.5,edge:0.5,projection:48,probability:0.51,qualified:false,push:0};
  const preview={gameId:id,date,away:"GB",home:"CHI",tipoff:tip,expiresAt:Date.parse(tip),displayOnly:true,
    confirmedAt:"2026-12-25T17:45:00Z",policy:NFL_ASTRA,hash:NFL_ASTRA_HASH,contextHash:contextReceipt.hash,
    proof:"1".repeat(64),evidence:{market:{source:"ScoresAndOdds",paired:4},homeLine:-3.5,total:47.5,builder:{phase:"pregame"}},
    markets:[{...spread,grade:"Primary"}],projections:[spread,total]};
  const opts={date,contextReceipt,display:[preview]};
  try {
    // The same API payload may straddle the strict cutoff before the next fetch.
    // The display-only sibling survives locally without promoting its badge.
    const {displayOnly:_,...strict}=preview;
    strict.confirmedAt="2026-12-25T17:42:00Z";
    strict.expiresAt=Date.parse(tip)-900000;
    now=Date.parse(tip)-900001;
    assert.doesNotMatch(show([row],{...opts,pending:[strict]}),/Pending preview/);
    now=Date.parse(tip)-899999;
    assert.match(show([row],{...opts,pending:[strict]}),/Pending preview/);
    now=Date.parse(tip)-1000;
    const s=show([row],opts);
    assert.match(s,/Pending preview/);
    assert.match(s,/CHI -3\.5/);
    assert.doesNotMatch(s,/Graded Play/);
    const GradeBoard=require("../app/NflGradedPlays.tsx").default;
    const grades=()=>renderToStaticMarkup(React.createElement(GradeBoard,{date,slate:[row],boardStale:false}));
    assert.match(grades(),/Pending Grade/);assert.doesNotMatch(grades(),/Graded Play ·/);
    const nonqualifying={...preview,markets:[],projections:[{...spread,qualified:false,edge:0.5,projection:4},total]};
    assert.doesNotMatch(show([row],{...opts,display:[nonqualifying]}),/class="nflAstraLabel">Spread<span>Pending/);
    assert.doesNotMatch(grades(),/Pending Grade/);
    const {displayOnly,expiresAt,...base}=preview;
    const final={...base,confirmedAt:"2026-12-25T17:44:00Z",publishedAt:"2026-12-25T17:46:00Z"};
    assert.match(show([row],{...opts,decisions:[final]}),/Graded Play/);
    assert.doesNotMatch(show([row],{...opts,decisions:[final]}),/Pending preview/);
    assert.doesNotMatch(show([row],{...opts,display:[{...preview,expiresAt:Date.parse(tip)+1}]}),/Pending preview/);
    assert.doesNotMatch(show([{...row,Status:"STATUS_IN_PROGRESS"}],opts),/Pending preview/);
    now=Date.parse(tip);
    assert.doesNotMatch(show([row],opts),/Pending preview|Graded Play/);
    assert.doesNotMatch(grades(),/Pending Grade/);
  } finally {now=original;}
});

test("stale Astra stays visible with exact scores but cannot appear as a grade",()=>{
  const date="2026-12-25", tip="2026-12-25T18:00:00Z", id="401873141", original=now;
  const row=game(id,"GB","CHI","22.5","26.6",{Date:date,"Game Time":"1:00 PM",Completed:"FALSE",Status:"STATUS_SCHEDULED",
    "Build At":"2026-12-25T13:08:31Z","Build Phase":"early","Build Policy":"nfl-auto-rotowire-v1"});
  const contextReceipt={date,hash:"a".repeat(64),frozenAt:"2026-12-25T05:27:02Z",games:[{id,tip,away:"GB",home:"CHI"}]};
  const stale={gameId:id,date,away:"GB",home:"CHI",tipoff:tip,expiresAt:Date.parse(tip),displayOnly:true,savedDisplay:true,
    confirmedAt:"2026-12-25T15:00:00Z",policy:NFL_ASTRA,hash:NFL_ASTRA_HASH,contextHash:contextReceipt.hash,
    proof:"1".repeat(64),evidence:{market:{source:"ScoresAndOdds",paired:4},homeLine:-3.5,total:47.5,builder:{phase:"early"}},
    markets:[],projections:[{market:"Spread",side:"CHI",line:-3.5,edge:2,projection:5.5,probability:0.56,qualified:false,push:0},
      {market:"Total",side:"Over",line:47.5,edge:0.5,projection:48,probability:0.51,qualified:false,push:0}]};
  const opts={date,contextReceipt,saved:[stale]};
  try{
    now=Date.parse("2026-12-25T17:00:00Z");
    const s=show([row],opts);
    assert.match(s,/Saved Astra · Fresh quote pending/);
    assert.match(s,/>21\.3</);
    assert.match(s,/>26\.8</);
    assert.match(s,/data-primary="false"/);
    assert.doesNotMatch(s,/Graded Play|>Pending<|Saved projection · Astra update pending/);
    const GradeBoard=require("../app/NflGradedPlays.tsx").default;
    assert.doesNotMatch(renderToStaticMarkup(React.createElement(GradeBoard,{date,slate:[row],boardStale:false})),/Pending Grade|Graded Play ·/);
    assert.doesNotMatch(show([row],{...opts,saved:[{...stale,home:"NYG"}]}),/Saved Astra ·/);
    assert.doesNotMatch(show([row],{...opts,saved:[{...stale,confirmedAt:tip}]}),/Saved Astra ·/);
    now=Date.parse(tip);assert.doesNotMatch(show([row],opts),/Saved Astra ·/);
  }finally{now=original;}
});
