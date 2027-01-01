const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),ts=require("typescript"),{createHash}=require("node:crypto");
require.extensions[".ts"]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const model=require("../lib/nflAstra.ts");
const close=(a,b,eps=1e-12)=>assert.ok(Math.abs(a-b)<eps,a+" != "+b);
const hash=file=>createHash("sha256").update(fs.readFileSync(require.resolve(file))).digest("hex");
test("frozen NFL coefficients, pre-week context and all 146 out-of-time calculator rows",()=>{
  assert.equal(hash("../data/nfl-astra-v1.json"),model.NFL_ASTRA_HASH);
  assert.equal(hash("../data/nfl-astra-week14.json"),model.WEEK_HASH);
  assert.equal(hash("./fixtures/nfl-astra-parity.json"),"af2c8fff190c8d879c3edd474a7a4ff25d3fb529de8d8020ac0298ee28361295");
  const rows=require("./fixtures/nfl-astra-parity.json");
  assert.equal(rows.length,73);
  for(const [id,x,expected] of rows){
    const [,,away,home]=id.split("_");
    model.scoreNflAstra(x,away,home).forEach((v,i)=>{
      const [side,line,edge,prob,push,flag]=expected[i];
      assert.equal(v.side,side,id); assert.equal(v.line,line);assert.equal(v.qualified,flag);
      close(Math.abs(v.edge),edge);close(v.probability,prob);close(v.push,push);
      close(v.win+v.loss+v.push,1);close(v.context+v.team+v.flow,v.edge);
      if(!i) close(v.flow,0);
    });
  }
});
test("exact inclusive research gates, no grade on a rounded near miss",()=>{
  for(const d of [-1,1]){
    assert.ok(model.qualifies("Spread",1.5*d,.51));
    assert.ok(!model.qualifies("Spread",1.499999999999*d,.99));
  }
  assert.ok(model.qualifies("Total",0,11/21));
  assert.ok(!model.qualifies("Total",2,.5238));
  assert.ok(!model.qualifies("Total",2,11/21-Number.EPSILON));
});

const evidence=require("../lib/nflAstraEvidence.ts"),store=require("../lib/nflAstraStore.ts");
const grades=require("../lib/nflPublicGrades.ts");
const {DatabaseSync}=require("node:sqlite"),{deflateSync}=require("node:zlib");
const db=require("../lib/tursoStore.ts"),schedule=require("../lib/footballScheduleSource.ts");
const pending=require("../lib/publicBoardSnapshot.ts");
const date=evidence.week.date,iso=ms=>new Date(ms).toISOString();
const tip=Date.parse(date+"T18:00Z"),cut=tip-900000,at=cut-180000,build=tip-3600000;
function fixture(g=evidence.week.games[0],movement=3,early=false,offense=0,date=evidence.week.date,week=14,cutoff="2026-12-10",lead=18){
  const offset=Date.parse(g.tip)-tip,obs=tip-lead*60000+offset,b=build+offset-(early?7200000:0);
  const {away,home,id}=g,gid="2026_"+week+"_"+away+"_"+home,stamp=iso(tip+offset);
  const k=date+"|"+away.toLowerCase()+"|"+home.toLowerCase();
  const native={...require("./fixtures/nfl-grade-synthetic.json"),Season:"2026",Week:String(week),Date:date,
    "Game ID":gid,"Game Time":stamp,"Away Team":away,"Home Team":home,"Build Phase":early?"early":"pregame",
    "Build At":iso(b),"Build Policy":evidence.BUILDER,"Market Home Spread":"-3","Market Total":"45"};
  const s=JSON.parse(native["Spread Model JSON"]),t=JSON.parse(native["Total Model JSON"]);
  for(const c of [s,t])Object.assign(c,{season:2026,week,input_cutoff:cutoff});
  s.features.rest_diff=g.home_rest-g.away_rest;t.features.rest_sum=g.home_rest+g.away_rest;
  s.features.off_scoring_diff=offense;
  s.margin=3+grades.regression(require("../data/nfl_independent_spread_v1.json"),s.features);
  s.edge=s.margin-3;t.tree_total=grades.treeTotal(t.features,45);t.edge=t.tree_total-45;
  t.regression_total=45+grades.regression(require("../data/nfl_independent_total_v1.json").regression,t.features);
  t.regression_edge=t.regression_total-45;
  native["Spread Model JSON"]=JSON.stringify(s);native["Total Model JSON"]=JSON.stringify(t);
  const auto={input_hash:"1".repeat(64),slate:{...native,"Market Home Spread":-3,"Market Total":45},
    lineups:[away,home].map(Team=>({Team,"Game ID":gid,Player:"Fixture "+Team,Slot:"QB"})),
    provenance:{weekly_input_key:"weekly:a:2026:"+week,weekly_input_observed_at:iso(b-4000000),
      game_market_observed_at:iso(b-60000),depth_observed_at:iso(b-240000),inactives:{season:2026,
        observed_at:iso(b-300000),teams:{[away]:[],[home]:[]}}}};
  const run={game_id:gid,policy:evidence.BUILDER,date_key:date,observed_at:iso(b),input_hash:auto.input_hash,
    phase:native["Build Phase"],payload_json:JSON.stringify({codec:"zlib-base64",data:deflateSync(JSON.stringify(auto)).toString("base64")})};
  const event={"Game ID":id,"Away Team":away,"Home Team":home,"Time Valid":"TRUE","Source Game Time":stamp,
    "Neutral Site":"FALSE",Status:"STATUS_SCHEDULED",Date:date,Completed:"FALSE"};
  const weekly=[],raw=[];
  for(const [market,selection,line] of [["Spread",home,-3.5],["Spread",away,3.5],["Total","Over",44.5],["Total","Under",44.5]]){
    const spread=market==="Spread";
    const movementHistory=[{snapshotTime:iso(obs-240000),line:spread?line:line-movement,odds:"-111",betsPct:50,moneyPct:50},
      {snapshotTime:iso(obs),line,odds:"",betsPct:50,moneyPct:50}];
    const p={date,market,selection,side:spread?"":selection,selectionTeam:spread?selection:"",gameKey:k,gameTime:stamp,awayTeam:away,homeTeam:home,
      line,betsPct:50,moneyPct:50,updatedAt:iso(obs),snapshotStatus:"LIVE",odds:"",movementHistory};
    weekly.push({...p,odds:"-110"});
    raw.push({Date:date,"Game Key":k,"Game Time":stamp,"Away Team":away,"Home Team":home,Source:"ScoresAndOdds",
      Market:market,Selection:selection,Side:p.side,Line:String(line),Odds:p.odds,"Current Bets %":"50","Current Handle %":"50",
      "Snapshot Status":"LIVE","Updated At":p.updatedAt,"Details JSON":JSON.stringify(p)});
  }
  const board={ok:true,today:date,sport:"NFL",draftKings:{displayMode:"LIVE",stale:false},slateToday:[{...native,...event}],
    trendPlays:weekly.map(p=>({...structuredClone(p),publicSplitSource:"ScoresAndOdds"})),footballWeeklyMarket:{ok:true,sport:"NFL",trendPlays:weekly}};
  return {g,event,board,native,run,raw,obs,auto};
}
const packet=(x,seal=true)=>evidence.assemble(x.g,x.native,x.run,x.raw,x.board,x.event,x.obs+1000,seal);
test("independent flow.py vectors for divergence, lag, pressure, ticket-only changes and floor",()=>{
  const calc=rows=>evidence.nflTotalFlow(rows.map(([line,bets,money],i)=>({at:at+i*13*60000,line,bets,money})));
  const z=calc([[45,50,50],[44.5,55,45],[44,55,45],[44.5,60,45],[45,58,55]]);
  close(z.t_raw,.738622153709884);
  assert.equal(z.t_adj,1);assert.equal(z.t_move,0);
  const v=calc([[45,50,50],[45,51,50]]);
  close(v.t_raw,-.0125);assert.equal(v.t_adj,-1);
  assert.equal(calc([[45,50,50],[45,50,50]]).t_adj,0);
});
test("13 pinned ESPN identities and same-line recalculation with verified builder features",()=>{
  for(const g of evidence.week.games){
    const c=packet(fixture(g));assert.equal(c.gameId,g.id);
    assert.equal(c.evidence.features.mm,3.5);assert.equal(c.evidence.features.t,44.5);
    assert.equal(c.evidence.market.current[0].odds,null);assert.equal(c.evidence.market.current[0].displayOdds,"-110");
    assert.equal(c.evidence.features.t_raw,3);
    assert.ok(c.markets.every(m=>m.grade==="Primary"));
  }
  const early=fixture(undefined,3,true);
  assert.ok(packet(early,false));
  const finalEarly=packet(early),finalPregame=packet(fixture());
  assert.equal(finalEarly.evidence.builder.phase,"early");
  assert.equal(finalEarly.evidence.builder.availabilityUnconfirmed,true);
  assert.equal(finalEarly.evidence.builder.inactiveAt,null);
  assert.deepEqual(finalEarly.projections,finalPregame.projections);
  assert.deepEqual(finalEarly.markets,finalPregame.markets);
});
test("no proxy, stale depth, team, conflicting history, unmatched public quote, pregame clock or kickoff substitutions",()=>{
  for(const mutate of [
    x=>x.raw.pop(),x=>x.raw[0].Line="0",x=>x.board.trendPlays[1].odds="-101",x=>x.event.Status="STATUS_IN_PROGRESS",
    x=>x.board.stale=true,x=>x.board.slateToday[0].Completed="TRUE",x=>x.event["Source Game Time"]=iso(tip+60000),
    x=>x.raw[0]["Game Time"]=iso(tip+60000),x=>x.run.input_hash="4".repeat(64),
    x=>x.raw[1].Source="DraftKings",x=>x.auto.lineups.pop(),x=>x.auto.provenance.depth_observed_at=iso(build-960000),
    x=>x.auto.provenance.weekly_input_observed_at=iso(build-37*3600000),x=>x.auto.provenance.inactives.teams={},
    x=>{const p=JSON.parse(x.raw[2]["Details JSON"]);p.movementHistory.pop();x.raw[2]["Details JSON"]=JSON.stringify(p);},
    x=>{const p=JSON.parse(x.raw[2]["Details JSON"]);p.movementHistory[0].snapshotTime=iso(tip+1);x.raw[2]["Details JSON"]=JSON.stringify(p);},
    x=>{const p=JSON.parse(x.raw[0]["Details JSON"]);p.movementHistory[1].odds="-113";x.raw[0]["Details JSON"]=JSON.stringify(p);}
  ]){const x=fixture();mutate(x);x.run.payload_json=JSON.stringify(x.auto);assert.throws(()=>packet(x));}
  const v=fixture();
  assert.throws(()=>evidence.reprice({...v.g,home_rest:11},v.native,3,45));
  assert.throws(()=>evidence.reprice(v.g,{...v.native,"Total Model JSON":"{}"},3,45));
});
function laggedBoard(x){
  const board=structuredClone(x.board);
  for(const rows of [board.trendPlays,board.footballWeeklyMarket.trendPlays])for(const r of rows){
    const first=r.movementHistory[0];
    Object.assign(r,{updatedAt:first.snapshotTime,line:first.line,betsPct:first.betsPct,moneyPct:first.moneyPct,odds:first.odds,movementHistory:[first]});
  }
  return board;
}
test("display-only NFL preview reprices a lagging board from the actual paired raw quote, never creates a lock",()=>{
  const x=fixture(), board=laggedBoard(x), now=x.obs+1000;
  const preview=(b=board,clock=now)=>evidence.assemble(x.g,x.native,x.run,x.raw,b,x.event,clock,false,evidence.week,model.WEEK_HASH,true);
  assert.throws(()=>evidence.assemble(x.g,x.native,x.run,x.raw,board,x.event,now,false),/Market display clock/);
  const result=preview();
  assert.deepEqual(result.projections,packet(x,false).projections);
  assert.equal(result.confirmedAt,iso(x.obs));
  assert.throws(()=>evidence.assemble(x.g,x.native,x.run,x.raw,board,x.event,now,true,evidence.week,model.WEEK_HASH,true),/cannot seal/);
  assert.throws(()=>preview(board,Date.parse(x.g.tip)),/outside the pregame window/);
  const bad=structuredClone(board);bad.trendPlays[0].betsPct=49;
  assert.throws(()=>preview(bad),/Market display clock/);
  const mixed=structuredClone(board);mixed.trendPlays[0]=x.board.trendPlays[0];
  assert.throws(()=>preview(mixed),/Market display clock/);
});
for (const date of [evidence.week.date,"2026-12-14","2026-12-17"]) test("real producer, preview, activation, atomic seals, immutable publication and no replay "+date,async()=>{
  const dynamic=date==="2026-12-17";
  const day=evidence.contextForDate(date)??{...evidence.week,date,week:15,cutoff:date,priorThrough:"2026-12-14",
    games:[{...evidence.week.games[0],id:"401873124",away:"SF",home:"LAC",tip:"2026-12-18T01:15:00.000Z"}]};
  const g=day.games[0];
  const tip=Date.parse(g.tip),cut=tip-900000,at=cut-180000,build=tip-3600000;
  const x=fixture(g,3,false,0,date,day.week,day.cutoff),conn=new DatabaseSync(":memory:");
  conn.exec("CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,payload_json TEXT,source_hash TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));CREATE INDEX idx_dataset_rows_date ON dataset_rows(sport,dataset,date_key);CREATE TABLE nfl_auto_runs(game_id TEXT,policy TEXT,date_key TEXT,observed_at TEXT,input_hash TEXT,phase TEXT,payload_json TEXT)");
  const add=(tab,i,k,m,r)=>conn.prepare("INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,market,payload_json) VALUES('NFL',?,?,?,?,?,?)").run(tab,i,date,k,m,JSON.stringify(r));
  conn.prepare("INSERT INTO nfl_auto_runs VALUES(?,?,?,?,?,?,?)").run(...Object.values(x.run));
  add("daily_slate",1,x.native["Game ID"],"",x.native);x.raw.forEach((r,i)=>add("weekly_market_trends",i,r["Game Key"],r.Market,r));
  const original=[Date.now,db.runTursoSql,db.runTursoAtomicSql,schedule.loadFootballWeekSchedule,pending.readNflBoardForPending];
  const keys=["VERCEL_ENV","EZPZ_NFL_ASTRA_MODE","EZPZ_NFL_GRADED_PLAYS_DISABLED"],prior=keys.map(k=>process.env[k]);
  let now=at+1000;
  const sql=s=>s.replaceAll("strftime('%Y-%m-%dT%H:%M:%fZ','now')","'"+iso(now)+"'");
  const count=m=>conn.prepare("SELECT count(*) n FROM dataset_rows WHERE market=?").get(m).n;
  const read=async()=>{const {NextRequest}=require("next/server");
    const r=await require("../app/api/nfl-graded-plays/route.ts").GET(new NextRequest("http://localhost/api/nfl-graded-plays?date="+date));
    assert.equal(r.status,200);return r.json();};
  try{
    Date.now=()=>now;
    db.runTursoSql=async ss=>ss.map(s=>conn.prepare(sql(s)).all());
    db.runTursoAtomicSql=async ss=>ss.forEach(s=>conn.exec(sql(s)));
    if(dynamic){
      const freeze=build-7200000, payload={context:day,reviewedAt:iso(freeze),historyHash:"a".repeat(64),eventsHash:"b".repeat(64),scheduleHash:"c".repeat(64)};
      now=freeze;conn.exec(sql(require("../lib/nflAstraCheckpoints.ts").checkpointInsert("Context",date,date,payload,freeze,tip)));now=at+1000;
    }
    schedule.loadFootballWeekSchedule=async()=>[x.event];
    const {compactFootballPublicDisplay:pack}=require("../lib/footballPublicDisplay.ts");
    const saved=pack({...x.board,footballWeeklyMarket:pack(x.board.footballWeeklyMarket,true,true)},true,true);
    pending.readNflBoardForPending=async()=>saved;
    delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;
    process.env.VERCEL_ENV="preview";process.env.EZPZ_NFL_ASTRA_MODE="preview";
    await store.publishAstra();await store.sealAstra(x.board);assert.equal(count("Activation"),0);
    const preview=await read();assert.equal(preview.pendingAdjustedGrades.length,1);assert.equal(preview.preview,true);
    assert.equal(preview.displayPendingPreviews.length,1);
    assert.equal(preview.displayPendingPreviews[0].expiresAt,tip);
    assert.equal(preview.pendingAdjustedGrades[0].evidence.market.current[0].odds,null);
    if (date==="2026-12-14" && process.env.NFL_ASTRA_MONDAY_FIXTURE)
      fs.writeFileSync(process.env.NFL_ASTRA_MONDAY_FIXTURE,JSON.stringify({row:x.board.slateToday[0],view:preview,now}));
    if(dynamic && process.env.NFL_ASTRA_DYNAMIC_FIXTURE)
      fs.writeFileSync(process.env.NFL_ASTRA_DYNAMIC_FIXTURE,JSON.stringify({row:x.board.slateToday[0],view:preview,now}));
    const chart=saved.footballWeeklyMarket.chartHistoryGroups[saved.footballWeeklyMarket.trendPlays[0].movementHistory.footballChart];
    chart.at(-1)[2]="-110";
    const conflict=await read();
    assert.equal(conflict.pendingAdjustedGrades.length,0);
    assert.equal(conflict.unavailable.find(r=>r.gameId===x.g.id).reason,"Market display history conflict");
    chart.at(-1)[2]="";
    pending.readNflBoardForPending=async()=>laggedBoard(x);
    const lag=await read();
    assert.equal(lag.pendingAdjustedGrades.length,0);
    assert.equal(lag.displayPendingPreviews.length,1);
    assert.equal(lag.displayPendingPreviews[0].displayOnly,true);
    assert.deepEqual(lag.displayPendingPreviews[0].projections,preview.pendingAdjustedGrades[0].projections);
    now=cut+1000;
    const afterCutoff=await read();
    assert.equal(afterCutoff.pendingAdjustedGrades.length,0);
    assert.equal(afterCutoff.displayPendingPreviews.length,1);
    assert.equal(afterCutoff.decisions.length,0);
    now=tip-1;
    assert.equal((await read()).displayPendingPreviews.length,1);
    now=tip;
    assert.equal((await read()).displayPendingPreviews.length,0);
    // Replay a real-shaped earlier quote, after its grading freshness has
    // expired, with all identity, builder and quartet proof intact.
    const aged=fixture(g,3,false,0,date,day.week,day.cutoff);
    const oldAt=tip-45*60000, shift=oldAt-aged.obs;
    for(const r of aged.raw){
      const details=JSON.parse(r["Details JSON"]);
      details.updatedAt=iso(oldAt);
      for(const point of details.movementHistory)point.snapshotTime=iso(Date.parse(point.snapshotTime)+shift);
      r["Updated At"]=details.updatedAt;r["Details JSON"]=JSON.stringify(details);
    }
    for(const rows of [aged.board.trendPlays,aged.board.footballWeeklyMarket.trendPlays])for(const r of rows){
      r.updatedAt=iso(oldAt);
      for(const point of r.movementHistory)point.snapshotTime=iso(Date.parse(point.snapshotTime)+shift);
    }
    const rewrite=conn.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='weekly_market_trends' AND row_index=?");
    aged.raw.forEach((r,i)=>rewrite.run(JSON.stringify(r),i));
    pending.readNflBoardForPending=async()=>aged.board;
    now=tip-30*60000;
    const stale=await read();
    assert.equal(stale.pendingAdjustedGrades.length,0);assert.equal(stale.displayPendingPreviews.length,0);
    assert.equal(stale.displaySavedProjections.length,1);
    const savedAstra=stale.displaySavedProjections[0];
    assert.equal(savedAstra.savedDisplay,true);assert.equal(savedAstra.confirmedAt,iso(oldAt));
    assert.deepEqual(savedAstra.markets,[]);
    assert.deepEqual(savedAstra.projections,preview.pendingAdjustedGrades[0].projections.map(p=>({...p,qualified:false})));
    assert.equal(count("Sealed"),0);assert.equal(count("Published"),0);
    now=tip;assert.equal((await read()).displaySavedProjections.length,0);
    x.raw.forEach((r,i)=>rewrite.run(JSON.stringify(r),i));
    now=at+1000;
    pending.readNflBoardForPending=async()=>saved;
    assert.equal(count("Sealed"),0);
    process.env.VERCEL_ENV="production";process.env.EZPZ_NFL_ASTRA_MODE="live";
    now=build-1000;await store.publishAstra();await store.publishAstra();assert.equal(count("Activation"),1);
    now=at+1000;await store.sealAstra(x.board);await store.sealAstra(x.board);assert.equal(count("Sealed"),1);
    await store.publishAstra();assert.equal(count("Published"),0);
    now=cut+60000;x.event.Status="STATUS_DELAYED";await store.publishAstra();assert.equal(count("Published"),0);
    x.event.Status="STATUS_SCHEDULED";
    const update=conn.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='weekly_market_trends' AND row_index=0");
    update.run(JSON.stringify({...x.raw[0],Odds:"-105"}));await store.publishAstra();assert.equal(count("Published"),0);
    update.run(JSON.stringify(x.raw[0]));await store.publishAstra();await store.publishAstra();assert.equal(count("Published"),1);
    const r=await read();assert.equal(r.decisions.length,1);assert.deepEqual(r.decisions[0].projections,evidence.assemble(g,x.native,x.run,x.raw,x.board,x.event,x.obs+1000,true,day,preview.contextReceipt?.hash).projections);
    assert.equal(r.decisions[0].contextHash, preview.contextReceipt?.hash??require("../lib/nflAstraPolicy.ts").nflAstraContextHash(date));
    assert.equal(r.pendingAdjustedGrades.length,0);assert.equal(r.decisions[0].publishedAt,iso(now));
    process.env.EZPZ_NFL_ASTRA_MODE="off";assert.equal((await read()).decisions[0].proof,r.decisions[0].proof);
    assert.equal((await read()).policy,grades.NFL_GRADE_POLICY);
    process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED="1";
    assert.equal((await read()).decisions[0].proof,r.decisions[0].proof);
    delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;
    conn.exec("DELETE FROM dataset_rows WHERE market='Published'");now=tip+1000;process.env.EZPZ_NFL_ASTRA_MODE="live";
    await store.sealAstra(x.board);await store.publishAstra();assert.equal(count("Published"),0);
  }finally{
    [Date.now,db.runTursoSql,db.runTursoAtomicSql,schedule.loadFootballWeekSchedule,pending.readNflBoardForPending]=original;
    keys.forEach((k,i)=>{if(prior[i]==null)delete process.env[k];else process.env[k]=prior[i];});conn.close();
  }
});

test("early verified components seal with final paired markets even with no inactive report; prop evidence is not invented",async()=>{
  const day=evidence.week,g=day.games[0],x=fixture(g,3,true),conn=new DatabaseSync(":memory:");
  const tip=Date.parse(g.tip),cut=tip-900000;
  delete x.auto.provenance.inactives;
  x.run.payload_json=JSON.stringify(x.auto);
  const p=packet(x); assert.equal(p.evidence.builder.availabilityUnconfirmed,true);
  assert.equal(p.evidence.builder.inactiveAt,null);
  assert.deepEqual(p.projections,packet(fixture(g)).projections);
  assert.deepEqual(p.markets,packet(fixture(g)).markets);
  // No availability fallback can excuse missing/stale weekly or depth provenance, stale quotes, or an invalid event.
  for(const mutate of [
    v=>delete v.auto.provenance.depth_observed_at,
    v=>v.auto.provenance.weekly_input_observed_at=iso(Date.parse(v.native["Build At"])-37*3600000),
    v=>v.raw.pop(),v=>v.event.Status="STATUS_IN_PROGRESS",v=>v.board.stale=true,
    v=>v.auto.lineups.pop(),v=>v.run.input_hash="4".repeat(64)
  ]) {const v=fixture(g,3,true);delete v.auto.provenance.inactives;mutate(v);v.run.payload_json=JSON.stringify(v.auto);assert.throws(()=>packet(v));}
  conn.exec("CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,payload_json TEXT,source_hash TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));CREATE INDEX idx_dataset_rows_date ON dataset_rows(sport,dataset,date_key);CREATE TABLE nfl_auto_runs(game_id TEXT,policy TEXT,date_key TEXT,phase TEXT,observed_at TEXT,input_hash TEXT,payload_json TEXT)");
  const add=(tab,i,k,m,r)=>conn.prepare("INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,market,payload_json) VALUES('NFL',?,?,?,?,?,?)").run(tab,i,day.date,k,m,JSON.stringify(r));
  conn.prepare("INSERT INTO nfl_auto_runs(game_id,policy,date_key,observed_at,input_hash,phase,payload_json) VALUES(?,?,?,?,?,?,?)").run(x.run.game_id,x.run.policy,x.run.date_key,x.run.observed_at,x.run.input_hash,x.run.phase,x.run.payload_json);
  add("daily_slate",1,x.native["Game ID"],"",x.native);x.raw.forEach((r,i)=>add("weekly_market_trends",i,r["Game Key"],r.Market,r));
  const original=[Date.now,db.runTursoSql,db.runTursoAtomicSql,schedule.loadFootballWeekSchedule,pending.readNflBoardForPending];
  const keys=["VERCEL_ENV","EZPZ_NFL_ASTRA_MODE","EZPZ_NFL_GRADED_PLAYS_DISABLED"],prior=keys.map(k=>process.env[k]);
  let now=Date.parse(x.native["Build At"])-1000;
  const sql=s=>s.replaceAll("strftime('%Y-%m-%dT%H:%M:%fZ','now')","'"+iso(now)+"'");
  const count=m=>conn.prepare("SELECT count(*) n FROM dataset_rows WHERE market=?").get(m).n;
  try{
    Date.now=()=>now;db.runTursoSql=async ss=>ss.map(q=>conn.prepare(sql(q)).all());db.runTursoAtomicSql=async ss=>ss.forEach(q=>conn.exec(sql(q)));
    schedule.loadFootballWeekSchedule=async()=>[x.event];
    delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;process.env.VERCEL_ENV="production";process.env.EZPZ_NFL_ASTRA_MODE="live";
    await store.publishAstra();assert.equal(count("Activation"),1);
    now=x.obs+1000;await store.sealAstra(x.board);await store.sealAstra(x.board);assert.equal(count("Sealed"),1);
    now=cut+60000;await store.publishAstra();await store.publishAstra();assert.equal(count("Published"),1);
    const locked=await store.readPublishedAstraDate(day.date);assert.equal(locked.length,1);
    assert.equal(locked[0].evidence.builder.availabilityUnconfirmed,true);
    assert.deepEqual(locked[0].projections,p.projections);assert.deepEqual(locked[0].markets,p.markets);
    now=tip+1000;conn.exec("DELETE FROM dataset_rows WHERE market='Published'");
    await store.publishAstra();await store.sealAstra(x.board);assert.equal(count("Published"),0);
  }finally{[Date.now,db.runTursoSql,db.runTursoAtomicSql,schedule.loadFootballWeekSchedule,pending.readNflBoardForPending]=original;
    keys.forEach((k,i)=>{if(prior[i]==null)delete process.env[k];else process.env[k]=prior[i]});conn.close();}
});

// Optional offline browser input. Only synthetic native model vectors, never live receipts.
if(process.env.NFL_ASTRA_TEST_FIXTURE){
  const rows=[],decisions=[];
  for(const [i,g] of evidence.week.games.slice(0,4).entries()){
    const target=["Spread,Total","","Total","Spread"][i];
    let found=false;
    for(const offense of [0,-10,10,-20,20])for(const move of [0,2,-4,6,-10,10]){
      if(found)continue;
      const x=fixture(g,move,false,offense),c=packet(x);
      if(c.markets.map(m=>m.market).join(",")!==target)continue;
      const row=x.board.slateToday[0];
      rows.push({...row,Game:c.away+" @ "+c.home,"Game Time":"1:00 PM","Projected Away":"88","Projected Home":"99"});
      decisions.push({...c,proof:"e".repeat(64),publishedAt:iso(cut+60000),source:"Pregame snapshot"});
      found=true;
    }
    assert.ok(found,target);
  }
  fs.writeFileSync(process.env.NFL_ASTRA_TEST_FIXTURE,JSON.stringify({date,rows,decisions,policy:model.NFL_ASTRA}));
}

// Run the real NFL collector and both weekly readers against a memory-only
// worksheet. Supply observed chart points, never the formatted summary odds.
async function replayWeekly(t,slate,quotes) {
  const weekly=require("../lib/footballWeeklyMarket.ts");
  const sheets=require("../lib/sportSheets.ts");
  const source=require("../lib/scoresAndOddsBettingSplits.ts");
  const {projectionTime}=require("../lib/marketProjectionTracking.ts");
  const tables={daily_slate:slate};
  const read=async(sport,tab)=>tables[tab]||[];
  const save=async(sport,tab,headers,rows)=>{tables[tab]=structuredClone(rows)};
  t.mock.method(sheets,"readSportWorksheet",read);
  t.mock.method(sheets,"readSportWorksheetByDateKeys",read);
  t.mock.method(sheets,"ensureSportWorksheet",async()=>{});
  t.mock.method(sheets,"writeSportWorksheet",save);
  t.mock.method(sheets,"upsertSportRows",save);
  const snapshots=[];
  t.mock.method(sheets,"appendSportRows",async(sport,tab,headers,rows)=>{
    if(tab==="odds_snapshot")snapshots.push(...structuredClone(rows));
    await save(sport,tab,headers,rows);
  });
  let splits;
  t.mock.method(source,"loadScoresAndOddsConsensus",async()=>({splits}));
  t.mock.timers.enable({apis:["Date"],now:0});
  for(const i of [-2,-1]){
    const stamp=quotes[0].movementHistory.at(i).snapshotTime;
    t.mock.timers.setTime(projectionTime(stamp));
    splits=quotes.map(({date,gameTime,awayTeam,homeTeam,market,selectionTeam,side,movementHistory})=>{
      const point=movementHistory.at(i);
      assert.equal(point.snapshotTime,stamp);
      return {date,eventTime:gameTime,awayTeam,homeTeam,market,selectionTeam,side,...point};
    });
    const result=await weekly.syncPostedFootballMarkets("NFL");
    assert.equal(result.trendRowsUpdated,quotes.length);
    if(i===-2)for(const r of tables.weekly_market_trends){
      const p=JSON.parse(r["Details JSON"]);
      const q=quotes.find(x=>x.gameKey===p.gameKey && x.market===p.market && x.selection===p.selection);
      assert.deepEqual(p.movementHistory.at(-1),q.movementHistory.at(i));
      // Include the rest of the actual prior history without replaying days of polling.
      p.movementHistory=q.movementHistory.slice(0,-1);
      r["Details JSON"]=JSON.stringify(p);
    }
  }
  const raw=tables.weekly_market_trends;
  const primary=await weekly.readWeeklyFootballMarket("NFL",{hydrateHistory:false});
  const nested=await weekly.readWeeklyFootballMarket("NFL",{dateKeys:[date],hydrateHistory:"missing"});
  return {raw,primary,nested,snapshots};
}

// Dated 14:02:29Z board and direct Week 14 read. Retain four games,
// three weekly observations per side and the common summary fields (equal in
// both carriers and the direct read). Includes a genuine provider -110.
test("Dec 13 collector writes explicit blanks and both readers format them without changing the price evidence",async t=>{
  const {quotes,slate,savedAt}=require("./fixtures/nfl-astra-dec13-market.json");
  const {raw,primary,nested}=await replayWeekly(t,slate,quotes);
  const match=(p,q)=>p.gameKey===q.gameKey && p.market===q.market && p.selection===q.selection;
  for(const r of raw){
    const p=JSON.parse(r["Details JSON"]),q=quotes.find(x=>match(p,x));
    assert.equal(r.Odds,q.movementHistory.at(-1).odds);
    assert.equal(p.odds,r.Odds);
    for(const group of [primary,nested]){
      const actual=group.trendPlays.find(x=>match(p,x));
      for(const field of Object.keys(q)){
        if(field!=="publicSplitSource")assert.deepEqual(actual[field],q[field],field);
      }
    }
  }
  const current=slate.flatMap(n=>{
    const g=evidence.week.games.find(x=>evidence.same(x,n["Away Team"],n["Home Team"]));
    const rows=raw.filter(r=>evidence.same(g,r["Away Team"],r["Home Team"]));
    const proof=evidence.marketProof(g,rows,quotes,nested.trendPlays,Date.parse(savedAt),false);
    assert.equal(proof.at,Date.parse("2026-12-13T13:56:50Z"));
    return proof.evidence.current;
  });
  assert.equal(current.length,16);
  assert.ok(current.some(s=>s.key==="jets" && s.odds==="-110" && s.displayOdds==="-110"));
  assert.ok(current.some(s=>s.key==="ravens" && s.odds===null && s.displayOdds==="-110"));
  assert.ok(current.some(s=>s.key==="Over" && s.line===48.5 && s.odds===null && s.displayOdds==="-110"));
});

test("blank prices require explicit matching raw fields and both public chart endpoints",()=>{
  for(const mutate of [
    r=>delete r.Odds,r=>r.Odds=null,r=>r.Odds="-110",r=>r.Side="Over",
    (r,p)=>delete p.odds,(r,p)=>p.odds=null,(r,p)=>r.Odds=p.odds="-110",
    (r,p)=>delete p.movementHistory.at(-1).odds,(r,p)=>p.movementHistory.at(-1).odds=null,
    (r,p)=>p.movementHistory.at(-1).odds="-110",
    (r,p,v)=>v.odds="",(r,p,v)=>v.odds="-109",(r,p,v)=>delete v.odds,
    (r,p,v)=>delete v.movementHistory,(r,p,v)=>delete v.movementHistory.at(-1).odds,
    (r,p,v)=>v.movementHistory.at(-1).odds="-110",(r,p,v)=>v.movementHistory.at(-1).line*=-1,
    (r,p,v)=>v.movementHistory.at(-1).snapshotTime=iso(at-1000),
    (r,p,v)=>v.updatedAt=iso(at+1000),(r,p,v)=>v.gameKey+="x",(r,p,v)=>v.moneyPct++,
    (r,p,v)=>v.snapshotStatus="FINAL_PREGAME"
  ])for(const carrier of ["primary","nested"]){
    const x=fixture(),r=x.raw[0],p=JSON.parse(r["Details JSON"]);
    const view=carrier==="primary"?x.board:x.board.footballWeeklyMarket;
    mutate(r,p,view.trendPlays[0]);
    r["Details JSON"]=JSON.stringify(p);
    assert.throws(()=>packet(x),/Market /);
  }
});

// Dec 13 pregame capture from the dated public board, slate-history, Week 14
// weekly market and ESPN scoreboard. KC/CIN only, retaining the complete 267
// paired observations. Each tick holds time and [line, odds, bets, handle] in
// quote order. No private run data was available or inferred from the board.
test("morning replay uses dated SQL, preserves source bytes and exposes a batch timeout",async t=>{
  const sample=structuredClone(require("./fixtures/nfl-astra-dec13-early.json"));
  const {native,board,schedule:scoreboard,quotes,ticks}=sample;
  const g=evidence.week.games.find(v=>v.id===board.slateToday[0]["Game ID"]);
  const now=Date.parse(sample.observed);
  const input=quotes.map((q,i)=>({...q,movementHistory:ticks.map(tick=>{
    const [line,odds,betsPct,moneyPct]=tick[i+1];
    return {snapshotTime:tick[0],line,odds,betsPct,moneyPct};
  })}));
  // Keep a late game in the sample so the normal coverage check runs on a
  // mixed slate. Only the KC/CIN rows enter the dated database test.
  const other=require("./fixtures/nfl-astra-dec13-market.json");
  const buffalo=other.quotes.filter(q=>q.awayTeam==="BUF").map(q=>({...q,movementHistory:q.movementHistory.slice(0,-1)}));
  const {raw:rows,primary,nested}=await replayWeekly(t,[native,other.slate.find(r=>r["Away Team"]==="BUF")],[...input,...buffalo]);
  const raw=rows.filter(r=>r["Game Key"]===quotes[0].gameKey);
  t.mock.timers.setTime(now);
  // The older minimized fixture omitted both chart arrays. Reuse the two
  // real readers' charts on the captured summaries, never as raw row prices.
  for(const [view,group] of [[board,primary],[board.footballWeeklyMarket,nested]]){
    for(const p of view.trendPlays){
      const read=group.trendPlays.find(x=>x.gameKey===p.gameKey && x.selection===p.selection);
      assert.equal(read.odds,p.odds);
      p.movementHistory=read.movementHistory;
    }
  }
  t.mock.method(global,"fetch",async url=>{
    assert.match(String(url),/espn\.com.*scoreboard\?dates=20261213/);
    return {ok:true,json:async()=>scoreboard};
  });
  const events=await schedule.loadFootballWeekSchedule("NFL",date,date,true);
  assert.ok(evidence.eventMatches(g,events[0]));
  assert.equal(native["Game ID"],"2026_14_KC_CIN");
  assert.equal(Date.parse(native["Game Time"]),Date.parse(g.tip));
  for(const k of ["Build At","Spread Model JSON","Total Model JSON"])
    assert.equal(native[k],board.slateToday[0][k]);

  const q=evidence.marketProof(g,raw,board.trendPlays,board.footballWeeklyMarket.trendPlays,now,false);
  assert.equal(q.evidence.paired,267);
  assert.equal(q.at,Date.parse("2026-12-13T13:26:50Z"));
  assert.equal(q.mm,-2.5);
  assert.equal(q.t,48.5);
  assert.equal(q.evidence.current.find(s=>s.key==="Over").odds,null);
  assert.ok(evidence.reprice(g,native,q.mm,q.t));

  const conn=new DatabaseSync(":memory:");
  t.after(()=>conn.close());
  conn.exec(`CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,date_key TEXT,
    game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,payload_json TEXT,source_hash TEXT,
    snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));
    CREATE INDEX idx_dataset_rows_date ON dataset_rows(sport,dataset,date_key);
    CREATE INDEX idx_dataset_rows_lookup ON dataset_rows(sport,dataset,row_index);
    CREATE TABLE nfl_auto_runs(game_id TEXT NOT NULL,phase TEXT NOT NULL,policy TEXT NOT NULL,
      date_key TEXT NOT NULL,observed_at TEXT NOT NULL,input_hash TEXT NOT NULL,payload_json TEXT NOT NULL,
      PRIMARY KEY(game_id,phase,policy));
    CREATE INDEX nfl_auto_runs_date ON nfl_auto_runs(date_key,policy);
    CREATE TABLE public_board_snapshots(sport,version,source_date,saved_at,source_stale,
      interval_minutes,body_gzip,body_bytes,compressed_bytes);`);
  const b=board.publicBoard,body=JSON.stringify(board),packed=require("node:zlib").gzipSync(body);
  conn.prepare("INSERT INTO public_board_snapshots VALUES (?,?,?,?,?,?,?,?,?)").run(
    board.sport,b.version,b.sourceDate,Date.parse(b.savedAt),Number(b.sourceStale),b.refreshIntervalMinutes,
    packed.toString("base64"),Buffer.byteLength(body),packed.length);
  const add=conn.prepare("INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,market,payload_json) VALUES('NFL',?,?,?,?,?,?)");
  add.run("daily_slate",1,date,native["Game ID"],"",JSON.stringify(native));
  raw.forEach((r,i)=>add.run("weekly_market_trends",i+1,date,r["Game Key"],r.Market,JSON.stringify(r)));
  add.run("weekly_market_trends",5,"2026-12-06","old","Total",JSON.stringify(raw[0]));
  add.run("weekly_market_trends",6,date,"other","Spread",JSON.stringify({...raw[0],Source:"other"}));
  add.run("bet_tracker",1,date,"other","Spread",JSON.stringify(raw[0]));
  const read=s=>conn.prepare(s).all();
  let sourceSql="",receiptSql="",timeout=false;
  t.mock.method(db,"runTursoSql",async batch=>batch.map(s=>{
    if(s.includes("FROM nfl_auto_runs"))receiptSql=s;
    if(s.includes("weekly_market_trends")){
      sourceSql=s;
      if(timeout)throw new DOMException("private transport details","TimeoutError");
    }
    return read(s);
  }));
  const writes=t.mock.method(db,"runTursoAtomicSql",async()=>{throw Error("unexpected write")});
  const env={...process.env,VERCEL_ENV:"preview",EZPZ_NFL_ASTRA_MODE:"preview",EZPZ_NFL_GRADED_PLAYS_DISABLED:"0"};
  t.mock.property(process,"env",env);
  const result=await store.readAstra(date,now,[]);
  const plan=s=>read("EXPLAIN QUERY PLAN "+s).map(r=>r.detail);
  assert.equal(plan(sourceSql).filter(v=>v.includes("idx_dataset_rows_date (sport=? AND dataset=? AND date_key=?)")).length,2);
  assert.ok(plan(receiptSql).some(v=>v.includes("nfl_auto_runs_date")));
  assert.deepEqual(read(sourceSql).map(r=>r.payload_json),[native,...raw].map(v=>JSON.stringify(v)));
  assert.equal(result.unavailable.find(r=>r.gameId===g.id).reason,"Builder receipt unavailable");
  assert.deepEqual(result.pendingAdjustedGrades,[]);
  timeout=true;
  const failed=await store.readAstra(date,now,[]);
  assert.equal(failed.unavailable.length,13);
  assert.ok(failed.unavailable.every(v=>v.reason==="NFL pregame evidence read timed out"));
  assert.deepEqual(failed.pendingAdjustedGrades,[]);
  assert.equal(writes.mock.callCount(),0);
});

test("Monday context pins the reviewed input hashes independently of the Sunday archive",()=>{
  assert.equal(hash("../data/nfl-astra-2026-12-14.json"),require("../lib/nflAstraPolicy.ts").nflAstraContextHash("2026-12-14"));
  const monday=evidence.contextForDate("2026-12-14");
  assert.equal(monday.games.length,1);
  assert.equal(monday.games[0].id,"401873123");
  assert.equal(evidence.contextForDate("2026-12-15"),undefined);
  assert.equal(evidence.contextForDate("2026-12-17"),undefined);
  assert.equal(evidence.eventMatches(monday.games[0],fixture(monday.games[0]).event,monday),false);
});

// Two observed ATL–CLE chart ticks from the Dec 14 saved public Week 14 board.
// Generate the archive payload with the real collector. The database clocks here are test clocks.
test("ATL–CLE observed Week 14 quartet round-trips the odds_snapshot collector and checkpoint reader",async t=>{
  const other=require("./fixtures/nfl-astra-dec13-market.json");
  const tip="2026-12-13T18:00:00.000Z",gameKey="2026-12-13|atl|cle";
  const times=["12/13/2026, 12:36:54 PM EST","12/13/2026, 12:41:49 PM EST"];
  const quotes=[["Spread","ATL",3.5,"-114",33,32],["Spread","CLE",-3.5,"",67,68],
    ["Total","Over",37.5,"",73,68],["Total","Under",37.5,"-108",27,32]].map(([market,selection,line,odds,betsPct,moneyPct])=>({
    date:"2026-12-13",gameTime:tip,gameKey,awayTeam:"ATL",homeTeam:"CLE",market,selection,
    selectionTeam:market==="Spread"?selection:"",side:market==="Total"?selection:"",
    movementHistory:times.map(snapshotTime=>({snapshotTime,line,odds,betsPct,moneyPct}))
  }));
  const row={...other.slate[0],"Away Team":"ATL","Home Team":"CLE","Game Time":tip,"Game ID":"2026_14_ATL_CLE"};
  const later=other.quotes.filter(q=>q.awayTeam==="BUF").map(q=>{
    const values={BUF:[-2.5,"-108",64,67],GB:[2.5,"+104",36,33],Over:[51.5,"",62,68],Under:[51.5,"-108",38,32]};
    const [line,odds,betsPct,moneyPct]=values[q.selection];
    return {...q,movementHistory:times.map(snapshotTime=>({snapshotTime,line,odds,betsPct,moneyPct}))};
  });
  const replay=await replayWeekly(t,[row,other.slate.find(r=>r["Away Team"]==="BUF")],[...quotes,...later]);
  const snapshots=replay.snapshots.filter(r=>r["Game Key"]===gameKey);
  assert.equal(snapshots.length,8);
  const {projectionTime}=require("../lib/marketProjectionTracking.ts"),{priorMarket}=require("../lib/nflAstraHistory.ts");
  const archived=snapshots.map((r,i)=>({row_index:i,game_key:r["Game Key"],date_key:r.Date,market:r.Market,
    payload_json:JSON.stringify(r),imported_at:iso(projectionTime(r["Snapshot Time ET"])+1000)}));
  const fixture={day:"2026-12-13",tip,home:"CLE",away:"ATL"};
  assert.equal(priorMarket(fixture,archived).mm,3.5);
  assert.throws(()=>priorMarket(fixture,archived.map(r=>({...r,imported_at:tip}))));
});

test("prospective Astra lock at T-29 publishes immediately and only recovers late from authentic pregame evidence",async()=>{
  const date="2026-12-31",g={...evidence.week.games[0],id:"401873999",away:"SF",home:"LAC",tip:"2027-01-01T01:15:00.000Z"},
    day={...evidence.week,date,week:17,cutoff:date,priorThrough:"2026-12-28",games:[g]};
  const tip=Date.parse(g.tip),build=tip-3600000,freeze=build-7200000;
  const x=fixture(g,3,false,0,date,day.week,day.cutoff,29),conn=new DatabaseSync(":memory:");
  conn.exec("CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,payload_json TEXT,source_hash TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));CREATE INDEX idx_dataset_rows_date ON dataset_rows(sport,dataset,date_key);CREATE TABLE nfl_auto_runs(game_id TEXT,policy TEXT,date_key TEXT,phase TEXT,observed_at TEXT,input_hash TEXT,payload_json TEXT)");
  const add=(tab,i,k,m,r)=>conn.prepare("INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,market,payload_json) VALUES('NFL',?,?,?,?,?,?)").run(tab,i,date,k,m,JSON.stringify(r));
  conn.prepare("INSERT INTO nfl_auto_runs(game_id,policy,date_key,observed_at,input_hash,phase,payload_json) VALUES(?,?,?,?,?,?,?)").run(...Object.values(x.run));
  add("daily_slate",1,x.native["Game ID"],"",x.native); x.raw.forEach((r,i)=>add("weekly_market_trends",i,r["Game Key"],r.Market,r));
  const original=[Date.now,db.runTursoSql,db.runTursoAtomicSql,schedule.loadFootballWeekSchedule,pending.readNflBoardForPending];
  const keys=["VERCEL_ENV","EZPZ_NFL_ASTRA_MODE","EZPZ_NFL_GRADED_PLAYS_DISABLED"],prior=keys.map(k=>process.env[k]);
  let now=freeze;
  const sql=s=>s.replaceAll("strftime('%Y-%m-%dT%H:%M:%fZ','now')","'"+iso(now)+"'");
  const count=m=>conn.prepare("SELECT count(*) n FROM dataset_rows WHERE market=?").get(m).n;
  try{
    Date.now=()=>now;db.runTursoSql=async ss=>ss.map(q=>conn.prepare(sql(q)).all());db.runTursoAtomicSql=async ss=>ss.forEach(q=>conn.exec(sql(q)));
    conn.exec(sql(require("../lib/nflAstraCheckpoints.ts").checkpointInsert("Context",date,date,
      {context:day,reviewedAt:iso(freeze),historyHash:"a".repeat(64),eventsHash:"b".repeat(64),scheduleHash:"c".repeat(64)},freeze,tip)));
    schedule.loadFootballWeekSchedule=async()=>[x.event];
    pending.readNflBoardForPending=async()=>x.board;
    delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;process.env.VERCEL_ENV="production";process.env.EZPZ_NFL_ASTRA_MODE="live";
    await store.publishAstra();assert.equal(count("Activation"),1);
    now=tip-30*60000-1;await store.sealAstra(x.board);await store.publishAstra();assert.equal(count("Sealed"),0);
    now=x.obs+1000;await store.sealAstra(x.board);assert.equal(count("Sealed"),1);
    x.event.Status="STATUS_DELAYED";await store.publishAstra();assert.equal(count("Published"),0);
    x.event.Status="STATUS_SCHEDULED";await store.publishAstra();await store.publishAstra();assert.equal(count("Published"),1);
    const locked=await store.readPublishedAstraDate(date);assert.equal(locked.length,1);
    assert.equal(locked[0].confirmedAt,iso(x.obs));assert.equal(locked[0].publishedAt,iso(now));
    now=tip-15*60000;await store.sealAstra(x.board);await store.publishAstra();
    assert.deepEqual(await store.readPublishedAstraDate(date),locked);
    now=tip+1000;conn.exec("DELETE FROM dataset_rows WHERE market='Published'");
    x.event.Status="STATUS_IN_PROGRESS";
    await store.publishAstra();await store.sealAstra(x.board);assert.equal(count("Published"),1);
    const recovered=await store.readPublishedAstraDate(date);assert.equal(recovered.length,1);
    assert.equal(recovered[0].confirmedAt,iso(x.obs));assert.equal(recovered[0].publishedAt,iso(now));
    assert.deepEqual(recovered[0].markets,locked[0].markets);
    conn.exec("DELETE FROM dataset_rows WHERE market IN ('Published','Sealed')");
    conn.prepare("UPDATE dataset_rows SET imported_at=? WHERE dataset IN ('daily_slate','weekly_market_trends')").run(iso(tip+500));
    await store.publishAstra();assert.equal(count("Published"),0);
    conn.prepare("UPDATE dataset_rows SET imported_at=? WHERE dataset IN ('daily_slate','weekly_market_trends')").run(iso(x.obs+1));
    await store.publishAstra();assert.equal(count("Published"),1);
    const archived=await store.readPublishedAstraDate(date);assert.equal(archived.length,1);
    assert.equal(archived[0].confirmedAt,iso(x.obs));assert.deepEqual(archived[0].markets,locked[0].markets);
  }finally{[Date.now,db.runTursoSql,db.runTursoAtomicSql,schedule.loadFootballWeekSchedule,pending.readNflBoardForPending]=original;
    keys.forEach((k,i)=>{if(prior[i]==null)delete process.env[k];else process.env[k]=prior[i]});conn.close();}
});

test("verified regular-season rest correction replays native original before using independently verified schedule rest",()=>{
  const date="2026-12-31",cutoff=date,week=17;
  const actual={...evidence.week.games[0],id:"401873156",away:"BAL",home:"CIN",tip:"2027-01-01T01:15:00Z",home_rest:5,away_rest:4};
  const stale={...actual,home_rest:4};
  const ctx={...evidence.week,date,cutoff,week,priorThrough:"2026-12-27",games:[actual]};
  const old=fixture(stale,3,false,0,date,week,cutoff), fresh=fixture(actual,3,false,0,date,week,cutoff);
  const corrected=evidence.assemble(actual,old.native,old.run,old.raw,old.board,old.event,old.obs+1000,true,ctx,"a".repeat(64));
  const baseline=evidence.assemble(actual,fresh.native,fresh.run,fresh.raw,fresh.board,fresh.event,fresh.obs+1000,true,ctx,"a".repeat(64));
  assert.deepEqual(corrected.projections,baseline.projections);
  assert.deepEqual(corrected.markets,baseline.markets);
  assert.deepEqual(corrected.evidence.features,baseline.evidence.features);
  assert.deepEqual(corrected.evidence.restCorrection,{source:"verified frozen NFL schedule context",nativeHomeRest:4,nativeAwayRest:4,verifiedHomeRest:5,verifiedAwayRest:4});
  assert.equal(baseline.evidence.restCorrection,undefined);
  assert.throws(()=>evidence.reprice(actual,old.native,3,45,{...ctx,games:[]}),/Missing or inconsistent weekly model features/);
  assert.throws(()=>evidence.reprice(actual,old.native,3,45,{...ctx,date:"2026-12-30"}),/Missing or inconsistent weekly model features/);
  const corrupted={...old.native}; const c=JSON.parse(corrupted["Spread Model JSON"]); c.margin+=1; corrupted["Spread Model JSON"]=JSON.stringify(c);
  assert.throws(()=>evidence.reprice(actual,corrupted,3,45,ctx),/Native replay failed/);
});
