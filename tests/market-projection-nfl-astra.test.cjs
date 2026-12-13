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
function fixture(g=evidence.week.games[0],movement=3,early=false,offense=0){
  const offset=Date.parse(g.tip)-tip,obs=at+offset,b=build+offset-(early?7200000:0);
  const {away,home,id}=g,gid="2026_14_"+away+"_"+home,stamp=iso(tip+offset);
  const k=date+"|"+away.toLowerCase()+"|"+home.toLowerCase();
  const native={...require("./fixtures/nfl-grade-synthetic.json"),Season:"2026",Week:"14",Date:date,
    "Game ID":gid,"Game Time":stamp,"Away Team":away,"Home Team":home,"Build Phase":early?"early":"pregame",
    "Build At":iso(b),"Build Policy":evidence.BUILDER,"Market Home Spread":"-3","Market Total":"45"};
  const s=JSON.parse(native["Spread Model JSON"]),t=JSON.parse(native["Total Model JSON"]);
  for(const c of [s,t])Object.assign(c,{season:2026,week:14,input_cutoff:"2026-12-10"});
  s.features.rest_diff=g.home_rest-g.away_rest;t.features.rest_sum=g.home_rest+g.away_rest;
  s.features.off_scoring_diff=offense;
  s.margin=3+grades.regression(require("../data/nfl_independent_spread_v1.json"),s.features);
  s.edge=s.margin-3;t.tree_total=grades.treeTotal(t.features,45);t.edge=t.tree_total-45;
  t.regression_total=45+grades.regression(require("../data/nfl_independent_total_v1.json").regression,t.features);
  t.regression_edge=t.regression_total-45;
  native["Spread Model JSON"]=JSON.stringify(s);native["Total Model JSON"]=JSON.stringify(t);
  const auto={input_hash:"1".repeat(64),slate:{...native,"Market Home Spread":-3,"Market Total":45},
    lineups:[away,home].map(Team=>({Team,"Game ID":gid,Player:"Fixture "+Team,Slot:"QB"})),
    provenance:{weekly_input_key:"weekly:a:2026:14",weekly_input_observed_at:iso(b-4000000),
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
      line,betsPct:50,moneyPct:50,updatedAt:iso(obs),snapshotStatus:"LIVE",odds:"-110",movementHistory};
    weekly.push(p);
    raw.push({Date:date,"Game Key":k,"Game Time":stamp,"Away Team":away,"Home Team":home,Source:"ScoresAndOdds",
      Market:market,Selection:selection,Line:String(line),Odds:p.odds,"Current Bets %":"50","Current Handle %":"50",
      "Snapshot Status":"LIVE","Updated At":p.updatedAt,"Details JSON":JSON.stringify(p)});
  }
  const board={ok:true,today:date,sport:"NFL",draftKings:{displayMode:"LIVE",stale:false},slateToday:[{...native,...event}],
    trendPlays:weekly.map(p=>({...p,publicSplitSource:"ScoresAndOdds"})),footballWeeklyMarket:{ok:true,sport:"NFL",trendPlays:weekly}};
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
  assert.ok(packet(early,false));assert.throws(()=>packet(early));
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
test("real producer, read-only preview, activation, atomic seals, immutable publication, schedule recheck, no replay",async()=>{
  const x=fixture(),conn=new DatabaseSync(":memory:");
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
    schedule.loadFootballWeekSchedule=async()=>[x.event];pending.readNflBoardForPending=async()=>x.board;
    delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;
    process.env.VERCEL_ENV="preview";process.env.EZPZ_NFL_ASTRA_MODE="preview";
    await store.publishAstra();await store.sealAstra(x.board);assert.equal(count("Activation"),0);
    const preview=await read();assert.equal(preview.pendingAdjustedGrades.length,1);assert.equal(preview.preview,true);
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
    const r=await read();assert.equal(r.decisions.length,1);assert.deepEqual(r.decisions[0].projections,packet(x).projections);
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

// Dec 13 pregame capture from the dated public board, slate-history, Week 14
// weekly market and ESPN scoreboard. KC/CIN only, retaining the complete 267
// paired observations. Each tick holds time and [line, odds, bets, handle] in
// quote order. No private run data was available or inferred from the board.
test("morning replay uses dated SQL, preserves source bytes and exposes a batch timeout",async t=>{
  const sample=require("./fixtures/nfl-astra-dec13-early.json");
  const {native,board,schedule:scoreboard,quotes,ticks}=sample;
  const g=evidence.week.games.find(v=>v.id===board.slateToday[0]["Game ID"]);
  const now=Date.parse(sample.observed);
  t.mock.method(Date,"now",()=>now);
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

  // Recreate the weekly row envelope from the observed public quote fields.
  const raw=quotes.map((q,i)=>{
    const movementHistory=ticks.map(tick=>{
      const [line,odds,betsPct,moneyPct]=tick[i+1];
      return {snapshotTime:tick[0],line,odds,betsPct,moneyPct};
    });
    return {Date:q.date,"Game Key":q.gameKey,"Game Time":q.gameTime,Source:"ScoresAndOdds",
      "Away Team":q.awayTeam,"Home Team":q.homeTeam,Market:q.market,Selection:q.selection,
      Line:String(q.line),Odds:q.odds,"Current Bets %":String(q.betsPct),"Current Handle %":String(q.moneyPct),
      "Snapshot Status":q.snapshotStatus,"Updated At":q.updatedAt,"Details JSON":JSON.stringify({...q,movementHistory})};
  });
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
