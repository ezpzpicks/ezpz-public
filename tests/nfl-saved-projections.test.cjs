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
test("completed rows retain final scores but never expose native forecasts or grades",()=>{
  const s=show(dec19);
  assert.equal((s.match(/class="nflAstra"/g)||[]).length,2);
  assert.match(s,/No verified pregame projection/);
  assert.match(s,/>24</); assert.match(s,/>27</);
  assert.doesNotMatch(s,/Saved forecast|27\.2|29\.5|26\.0|17\.3|CHI \+3|Under 56\.5|Graded Play|Grade A/);
});
test("API errors and unverified archived overlays never substitute native scores",()=>{
  const date="2026-12-13";
  const row=game("401873000","CHI","MIA","24.3","13.2",{Date:date,
    "Completed Projection JSON": JSON.stringify({"Projected Home":"99","Projected Away":"99","Market Tracking JSON":"{}"})});
  const s=show([row],{date,error:true,stale:true});
  assert.match(s,/Astra projections temporarily unavailable/);
  assert.doesNotMatch(s,/24\.3|13\.2|>99(?:\.0)?<|Graded Play|Grade A/);
});
test("unverified scheduled, live, duplicate, misdated and scoreless rows cannot use a fallback",()=>{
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
test("malformed, legacy or conflicting receipts never expose native projections",()=>{
  for(const decisions of [
    [{gameId:dec19[0]["Game ID"],policy:NFL_ASTRA,date:day,home:"NYG",projections:[{},{}]}],
    [{gameId:dec19[0]["Game ID"],policy:"legacy",date:day}],
  ]) {
    const s=show([dec19[0]],{decisions});
    assert.match(s,/No verified pregame projection/);
    assert.doesNotMatch(s,/Saved forecast|27\.2|Graded Play|Grade A/);
  }
  const preAstra=show([{...dec19[0],Date:"2026-12-10"}],{date:"2026-12-10",error:true});
  assert.match(preAstra,/Astra projections temporarily unavailable/);
  assert.doesNotMatch(preAstra,/27\.2|29\.5/);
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
  assert.match(conflicting,/No verified pregame projection/);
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
test("native pregame forecast is hidden on market conflict; valid Astra remains visible",()=>{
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
  assert.match(s,/Market display clock, line or split conflict/);
  assert.match(s,/data-primary="false"/);
  assert.doesNotMatch(s,/22\.5|26\.6|CHI -3\.5|Over 47\.5|Graded Play|Grade A|Saved projection/);
  assert.doesNotMatch(show([{...row,Status:"STATUS_IN_PROGRESS"}],opts),/22\.5|26\.6|Saved projection/);
  const receipt={gameId:id,date,away:"GB",home:"CHI",tipoff:tip,expiresAt:Date.parse(tip)-900000,
    confirmedAt:"2026-12-25T15:00:00Z",policy:NFL_ASTRA,hash:NFL_ASTRA_HASH,contextHash:contextReceipt.hash,
    proof:"1".repeat(64),evidence:{market:{source:"ScoresAndOdds",paired:4},homeLine:-3.5,total:47.5,builder:{phase:"early"}},
    markets:[],projections:[{market:"Spread",side:"CHI",line:-3.5,edge:0.5,projection:4,probability:0.51,qualified:false},
      {market:"Total",side:"Over",line:47.5,edge:0.5,projection:48,probability:0.51,qualified:false}]};
  const current=show([row],{...opts,pending:[receipt]});
  assert.match(current,/class="nflAstra"/);
  assert.doesNotMatch(current,/Saved projection · Astra update pending/);
});
test("Christmas native-only fixture does not expose any native scores", {skip:!christmasFile},()=>{
  const {rows,view}=JSON.parse(fs.readFileSync(christmasFile,"utf8"));
  const s=show(rows,{date:view.date,contextReceipt:view.contextReceipt,unavailable:view.unavailable});
  const {document}=require("linkedom").parseHTML(s);
  const cards=[...document.querySelectorAll(".nflAstra")];
  assert.equal(cards.length,3);
  for(const row of rows){
    const card=cards.find(c=>c.getAttribute("data-game-id")===row["Game ID"]);
    assert.ok(card);
    assert.equal(card.getAttribute("data-primary"),"false");
    assert.equal(card.querySelectorAll(".nflAstraScore")[1].querySelector("strong").textContent,"—");
    assert.equal(card.querySelectorAll(".nflAstraScore")[2].querySelector("strong").textContent,"—");
    assert.doesNotMatch(card.textContent,/Graded Play|Grade A|Saved projection/);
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

test("verified final Astra receipt marks unavailable inactive report without hiding numeric grade",()=>{
  const date="2026-12-25",tip="2026-12-25T18:00:00Z",id="401873141";
  const row=game(id,"GB","CHI","22.5","26.6",{Date:date,"Game Time":"1:00 PM",Completed:"TRUE",Status:"STATUS_FINAL"});
  const contextReceipt={date,hash:"a".repeat(64),frozenAt:"2026-12-25T05:27:02Z",games:[{id,tip,away:"GB",home:"CHI"}]};
  const spread={market:"Spread",side:"CHI",line:-3.5,edge:2,projection:5.5,probability:0.56,qualified:true,push:0};
  const total={market:"Total",side:"Over",line:47.5,edge:0.5,projection:48,probability:0.51,qualified:false,push:0};
  const receipt={gameId:id,date,away:"GB",home:"CHI",tipoff:tip,confirmedAt:"2026-12-25T17:44:00Z",publishedAt:"2026-12-25T17:46:00Z",
    policy:NFL_ASTRA,hash:NFL_ASTRA_HASH,contextHash:contextReceipt.hash,proof:"1".repeat(64),
    evidence:{market:{source:"ScoresAndOdds",paired:4},homeLine:-3.5,total:47.5,builder:{phase:"early",availabilityUnconfirmed:true}},
    markets:[{...spread,grade:"Primary"}],projections:[spread,total]};
  const s=show([row],{date,contextReceipt,decisions:[receipt]});
  assert.match(s,/Inactive report unconfirmed/);
  assert.match(s,/Graded Play/); assert.match(s,/CHI -3\.5/);
  assert.doesNotMatch(s,/22\.5|26\.6|Saved forecast/);
  const unmarked={...receipt,evidence:{...receipt.evidence,builder:{phase:"early"}}};
  const invalid=show([row],{date,contextReceipt,decisions:[unmarked]});
  assert.match(invalid,/No verified pregame projection/);
  assert.doesNotMatch(invalid,/Graded Play|CHI -3\.5/);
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

test("recovered NFL receipt remains visible on Projections and Graded Plays after the old publication cutoff",t=>{
  const date="2026-12-31",tip="2027-01-01T01:15:00Z",id="401873156";
  t.mock.method(Date,"now",()=>Date.parse(tip)+3600000);
  const row=game(id,"Baltimore Ravens","Cincinnati Bengals","21.2","27.6",{
    Date:date,"Game Time":"8:15 PM",Completed:"FALSE",Status:"STATUS_IN_PROGRESS"});
  const contextReceipt={date,hash:"1d41c374754300d75e6ebc9afd13132e2da0517843db85667e933d64439b4cb6",
    frozenAt:"2026-12-31T05:27:09.288Z",games:[{id,tip,away:"BAL",home:"CIN"}]};
  const spread={market:"Spread",side:"CIN",line:-11.5,edge:1.6235422620344826,projection:13.123542262034483,probability:0.5502103873746762,qualified:true,push:0};
  const total={market:"Total",side:"Over",line:52.5,edge:0.7441811829311187,projection:53.24418118293112,probability:0.5224056689828508,qualified:false,push:0};
  const receipt={gameId:id,date,away:"BAL",home:"CIN",tipoff:tip,confirmedAt:"2027-01-01T00:57:09.000Z",
    sealedAt:"2027-01-01T01:06:42.206Z",publishedAt:"2027-01-01T01:06:42.315Z",source:"Recovered pregame lock",
    policy:NFL_ASTRA,hash:NFL_ASTRA_HASH,contextHash:contextReceipt.hash,proof:"f46321d438aed1a8653e38114e8ccd8dbb1d3b9f35165c0a4f993868dc254eb5",
    evidence:{archiveRecovered:true,market:{source:"ScoresAndOdds",paired:138},homeLine:-11.5,total:52.5,builder:{phase:"pregame"}},
    markets:[{market:"Spread",side:spread.side,line:spread.line,edge:spread.edge,grade:"Primary"}],projections:[spread,total]};
  const opts={date,contextReceipt};
  const gradeBoard=require("../app/NflGradedPlays.tsx").default;
  function visible(r,g=row) {
    const html=show([g],{...opts,decisions:[r]});
    assert.match(html,/>20\.1</);assert.match(html,/>33\.2</);
    assert.match(html,/CIN -11\.5/);assert.match(html,/Over 52\.5/);
    assert.match(html,/Recovered pregame lock/);assert.match(html,/Graded Play/);
    assert.doesNotMatch(html,/21\.2|27\.6|No verified pregame projection/);
    assert.match(renderToStaticMarkup(React.createElement(gradeBoard,{date,slate:[g],boardStale:false})),/Graded Play · CIN -11\.5/);
  }
  visible(receipt);
  visible({...receipt,sealedAt:"2027-01-01T01:18:00Z",publishedAt:"2027-01-01T01:18:01Z"},
    {...row,Completed:"TRUE",Status:"STATUS_FINAL","Away Score":"14","Home Score":"35"});
  // An ordinary timely seal can also have a delayed, verified publication.
  visible({...receipt,sealedAt:"2027-01-01T00:59:00Z",evidence:{...receipt.evidence,archiveRecovered:undefined}});
  for(const invalid of [
    {...receipt,source:"Final pregame lock"},
    {...receipt,sealedAt:undefined},
    {...receipt,confirmedAt:tip},
    {...receipt,sealedAt:"2027-01-01T01:07:00Z"},
    {...receipt,publishedAt:"2027-01-01T03:00:00Z"},
    {...receipt,home:"KC"},
    {...receipt,evidence:{...receipt.evidence,archiveRecovered:undefined}},
  ]) {
    const html=show([row],{...opts,decisions:[invalid]});
    assert.match(html,/No verified pregame projection/);
    assert.doesNotMatch(html,/Graded Play|>20\.1<|>33\.2</);
  }
});
