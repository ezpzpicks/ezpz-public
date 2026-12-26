const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),ts=require("typescript"),{DatabaseSync}=require("node:sqlite"),{createHash}=require("node:crypto");
require.extensions[".ts"]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const tracking=require("../lib/marketProjectionTracking.ts"),marketStore=require("../lib/marketProjectionStore.ts"),p=require("../lib/marketProjectionPolicy.ts");
const grades=require("../lib/nflPublicGrades.ts"),store=require("../lib/nflPublicGradeStore.ts"),db=require("../lib/tursoStore.ts"),schedule=require("../lib/footballScheduleSource.ts");
const iso=n=>new Date(n).toISOString(),date="2031-12-04",tip=Date.parse(date+"T21:15:00Z"),cut=tip-900000,at=cut-120000,lock=at-3600000;
function fixture(final=false, observed=at, built=lock, phase="pregame"){
 const at=observed, lock=built;
 const native={...require("./fixtures/nfl-grade-synthetic.json"),Date:date,Season:"2031",Week:"13",Game:"KC at LA","Game ID":"2031_13_KC_LA","Away Team":"KC","Home Team":"LA","Game Time":iso(tip),"Build Phase":phase,"Build At":iso(lock),"Market Home Spread":"-3","Market Total":"45","Spread Grade":"Non-Edge Spread","Total Grade":"Non-Edge Total"};
 const b=tracking.normalizeProjectionBaseline("NFL",native,date,iso(tip)),activation={sport:"NFL",policy:p.MARKET_PROJECTION_POLICY,modelVersion:p.trackingModelVersion("NFL"),activatedAt:iso(lock-1000),gradingStatus:"ungraded"};
 const raw=[],weekly=[];
 for(const [market,sel,side,l,opening] of [["Spread","KC","",3,-1],["Spread","LA","",-3,1],["Total","Over","Over",45,40],["Total","Under","Under",45,40]]){
   const hist=[{snapshotTime:iso(at-360000),line:opening,odds:"-109",betsPct:50,moneyPct:50},{snapshotTime:iso(at),line:l,odds:"-109",betsPct:50,moneyPct:50}];
   const x={market,selection:sel,selectionTeam:side?"":sel,side,date,gameTime:iso(tip),awayTeam:"KC",homeTeam:"LA",line:l,odds:"-109",betsPct:50,moneyPct:50,movementHistory:hist,updatedAt:iso(at),snapshotStatus:final?"FINAL_PREGAME":"LIVE",...(final?{frozenAt:iso(at)}:{})};
   weekly.push(x);
   raw.push({Date:date,"Game Key":"2031-kc-la","Game Time":iso(tip),"Away Team":"KC","Home Team":"LA",Market:market,Selection:sel,Side:side,Line:String(l),Odds:"-109","Current Bets %":"50","Current Handle %":"50","Updated At":iso(at),"Snapshot Status":x.snapshotStatus,Source:"ScoresAndOdds","Details JSON":JSON.stringify(x)});
 }
 const inputs=tracking.projectionTrackingInputs(b,raw,at),digest=marketStore.projectionDigest(tracking.projectionFingerprint(b,inputs));
 const f=tracking.buildMarketTrackedProjection(b,inputs,activation,at,digest,undefined,true);
 const board=tracking.trackedFootballRow({...native,"Game ID":"12345","Away Team":"Kansas City Chiefs","Home Team":"Los Angeles Rams","Game Time":"4:15 PM",Completed:"FALSE"},f,activation);
 return {native,board,f,activation,raw,weekly,pub:weekly.map(x=>({...x,publicSplitSource:"ScoresAndOdds"}))};
}
const packet=x=>grades.gradePacket(x.native,x.board,x.f,x.pub,x.weekly,at+1000);
test("parameter artifacts match the native builder calibration hashes",()=>{
 for(const [key,hash] of [["spread","55318ee1f7f7129f0dfa1f20554f7d92992517710a722276cb1dd971e698aac7"],["total","6ed186d300b8927dfda227102f1d1c864fc23b89a02b29e5c356e043718e614e"]])
 assert.equal(createHash("sha256").update(fs.readFileSync(require.resolve("../data/nfl_independent_"+key+"_v1.json"))).digest("hex"),hash);
});
test("unrounded inclusive boundaries, either direction, original signed deltas for both totals components",()=>{
 const check=(s,t,r,ds=0,dt=0)=>grades.adjustedMarkets(s,45+t,45+r,ds,dt,0,45,"A","H").markets.map(m=>[m.market,m.grade,m.side]);
 assert.deepEqual(check(3.4999999,3.9999999,1),[]);
 assert.deepEqual(check(-3.5,-4,-.1),[["Spread","B","A"],["Total","B","Under"]]);
 assert.deepEqual(check(6.999999,6.999999,1),[["Spread","B","H"],["Total","B","Over"]]);
 assert.deepEqual(check(-1,-1,-3,4,4),[["Spread","A","H"],["Total","A","Over"]]);
 assert.deepEqual(check(-7,7,0),[["Spread","A","A"]]);assert.deepEqual(check(0,8,-1),[]);
 assert.deepEqual(check(9,9,8,-2,-2),[["Spread","B","H"],["Total","B","Over"]]);
});
test("independently rebuilt native spread, tree and regression accept authentic live and final schemas",()=>{
 for(const final of [false,true]){
  const x=fixture(final);assert.equal(marketStore.verifiedMarketProjections([x.f],x.activation,at).length,1);
  const card=packet(x);assert.ok(card);assert.equal(card.kind,final?"Final pregame lock":"Pregame snapshot");assert.equal(card.sides.length,4);assert.ok(card.markets.length);
 }
});
test("tampered native calibration, reused history, missing sides, stale data, swapped identity and results fail closed",()=>{
 for(const change of [
  x=>x.pub.pop(),x=>x.weekly.push(x.weekly[0]),x=>x.board.Completed="TRUE",x=>x.native["Home Score"]="0",x=>x.board["Home Team"]="Los Angeles Chargers",
  x=>x.pub[0].line++,x=>x.weekly[0].odds="-151",x=>x.weekly[0].snapshotStatus="FINAL_PREGAME",x=>x.f.market_tracking.original_spread_shadow.adjustment+=1,
  x=>x.native.Week="12",x=>x.pub[0].updatedAt=iso(cut+1),x=>{const k="Total Model JSON",s=JSON.parse(x.native[k]);s.regression_total+=3;x.native[k]=x.board[k]=x.f.market_tracking.baseline.original[k]=JSON.stringify(s)},
  x=>{for(const r of [...x.weekly,...x.pub])r.updatedAt=iso(at+1000);x.weekly[0].movementHistory[1].line++}
 ]){const x=fixture();change(x);assert.equal(packet(x),null);}
 const x=fixture();assert.equal(grades.gradePacket(x.native,x.board,x.f,x.pub,x.weekly,cut+180001),null);
});
test("real producer, atomic database clock seal, exact T-15 publication, retries, separate read, rollback and no backfill",async()=>{
 const x=fixture(), sqlite=new DatabaseSync(":memory:");
 sqlite.exec("CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,payload_json TEXT,source_hash TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index))");
 let now=at+1000;const realNow=Date.now,prior=process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;
 const previousEnv=process.env.VERCEL_ENV;
 const originals=[db.runTursoSql,db.runTursoAtomicSql,marketStore.readMarketProjectionActivation,schedule.loadFootballWeekSchedule];
 const sql=s=>s.replaceAll("strftime('%Y-%m-%dT%H:%M:%fZ','now')","'"+iso(now)+"'");
 const add=(tab,i,k,m,r)=>sqlite.prepare("INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,market,payload_json) VALUES('NFL',?,?,?,?,?,?)").run(tab,i,date,k,m,JSON.stringify(r));
 add("daily_slate",1,x.native["Game ID"],"",x.native);x.raw.forEach((r,i)=>add("weekly_market_trends",i,r["Game Key"],r.Market,r));
 add(p.MARKET_PROJECTION_UPDATES,1,tracking.projectionGameKey("NFL",date,"KC","LA",iso(tip)),"Forecast",{"Details JSON":JSON.stringify(x.f)});
 const event={"Game ID":"12345",Date:date,"Source Game Time":iso(tip),"Time Valid":"TRUE","Away Team":"Kansas City Chiefs","Home Team":"Los Angeles Rams",Status:"STATUS_SCHEDULED",Completed:"FALSE"};
 const board={ok:true,draftKings:{displayMode:"LIVE"},slateToday:[x.board],trendPlays:x.pub};const weekly={ok:true,sport:"NFL",trendPlays:x.weekly};
 try{
  Date.now=()=>now;delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;
  db.runTursoSql=async ss=>ss.map(s=>sqlite.prepare(sql(s)).all());db.runTursoAtomicSql=async ss=>ss.forEach(s=>sqlite.exec(sql(s)));
  marketStore.readMarketProjectionActivation=async()=>x.activation;schedule.loadFootballWeekSchedule=async()=>[event];
  process.env.VERCEL_ENV="preview";await store.publishDueNflGrades();await store.sealNflGrades(board,weekly);assert.equal(await store.readNflGradeActivation(),null);
  process.env.VERCEL_ENV="production";now=lock-1;await store.publishDueNflGrades();assert.equal(await store.readNflGradeActivation(),iso(now));now=at+1000;
  await store.sealNflGrades(board,weekly);assert.equal(sqlite.prepare("SELECT count(*) n FROM dataset_rows WHERE market='Sealed'").get().n,1);
  await store.publishDueNflGrades();assert.deepEqual(await store.readNflGrades(date),[]);
  now=cut+60000;event.Status="STATUS_DELAYED";await store.publishDueNflGrades();assert.deepEqual(await store.readNflGrades(date),[]);event.Status="STATUS_SCHEDULED";
  const saved=JSON.stringify(x.raw[0]);sqlite.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='weekly_market_trends' AND row_index=0").run(JSON.stringify({...x.raw[0],Odds:"-151"}));
  await store.publishDueNflGrades();assert.deepEqual(await store.readNflGrades(date),[]);sqlite.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='weekly_market_trends' AND row_index=0").run(saved);
  await store.publishDueNflGrades();await store.publishDueNflGrades();
  assert.equal((await store.readNflGrades(date)).length,1);assert.equal((await store.readNflGrades(date))[0].publishedAt,iso(now));
  const {NextRequest}=require("next/server"),api=require("../app/api/nfl-graded-plays/route.ts");
  const route=await api.GET(new NextRequest("http://localhost/api/nfl-graded-plays?date="+date));
  assert.equal(route.status,200);const response=await route.json();assert.equal(response.activatedAt,iso(lock-1));
  assert.deepEqual(response.decisions[0].markets,packet(x).markets);
  assert.equal((await api.GET(new NextRequest("http://localhost/api/nfl-graded-plays?date=2031-02-31"))).status,400);
  assert.equal(sqlite.prepare("SELECT result FROM dataset_rows WHERE market='Published'").get().result,"");
  process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED="1";assert.deepEqual(await store.readNflGrades(date),[]);delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;
  sqlite.exec("DELETE FROM dataset_rows WHERE market='Published'");now=cut+180001;await store.publishDueNflGrades();assert.deepEqual(await store.readNflGrades(date),[]);
  now=tip+3600000;await store.sealNflGrades(board,weekly);await store.publishDueNflGrades();assert.deepEqual(await store.readNflGrades(date),[]);
 }finally{if(previousEnv===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=previousEnv;Date.now=realNow;[db.runTursoSql,db.runTursoAtomicSql,marketStore.readMarketProjectionActivation,schedule.loadFootballWeekSchedule]=originals;
 if(prior===undefined)delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;else process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED=prior;sqlite.close();}
});

test("NFL schedule corroboration requires explicit competitors, a valid clock and a unique scheduled identity",async()=>{
 const previous=global.fetch, teams=[{homeAway:"away",team:{displayName:"Kansas City Chiefs"}},{homeAway:"home",team:{displayName:"Los Angeles Rams"}}];
 const event={id:"12345",date:iso(tip),competitions:[{id:"12345",timeValid:true,date:iso(tip),status:{type:{name:"STATUS_SCHEDULED",completed:false}},competitors:teams}]};
 const card=packet(fixture());let events=[event];
 try{
  global.fetch=async()=>({ok:true,json:async()=>({events})});
  const read=()=>schedule.loadFootballWeekSchedule("NFL",date,date,true);
  assert.ok(store.matchesSchedule(card,(await read())[0]));
  event.competitions[0].timeValid=false;assert.equal(store.matchesSchedule(card,(await read())[0]),false);event.competitions[0].timeValid=true;
  events=[event,event];assert.deepEqual(await read(),[]);events=[event];
  teams[1].homeAway="away";assert.deepEqual(await read(),[]);teams[1].homeAway="home";teams[1].score="7";assert.deepEqual(await read(),[]);
  event.competitions[0].status.type.name="STATUS_IN_PROGRESS";
  assert.deepEqual(await read(),[]);
  const started=await schedule.loadFootballWeekSchedule("NFL",date,date,true,true);
  assert.equal(started.length,1);assert.equal(started[0].Status,"STATUS_IN_PROGRESS");
  assert.equal(store.matchesSchedule(card,started[0]),false);
 }finally{global.fetch=previous;}
});

test("daytime NFL pending requires exact independent evidence and disappears on change, expiry, start or publication",()=>{
 const pending=require("../lib/nflPendingGrades.ts"), observed=tip-5*3600000, x=fixture(false,observed,observed-600000,"early");
 const payload={sport:"NFL",ok:true,today:date,draftKings:{displayMode:"LIVE"},publicBoard:{sourceStale:false},
   slateToday:[x.board],trendPlays:x.pub};
 const schedule=[{"Game ID":x.board["Game ID"],Date:date,"Source Game Time":iso(tip),"Time Valid":"TRUE","Away Team":"KC","Home Team":"LA",Status:"STATUS_SCHEDULED",Completed:"FALSE"}];
 const read=(now=observed+1000,finals=[])=>pending.pendingNflGrades(pending.currentNflSlate(payload,date,new Set(finals),now),payload,date,[x.f],[x.native],x.raw,schedule,now);
 const [card]=read();assert.deepEqual(card.markets,packet(fixture()).markets);assert.equal(card.expiresAt,observed+35*60000);
 assert.equal(grades.gradePacket(x.native,x.board,x.f,x.pub,x.weekly,observed+1000),null);
 assert.deepEqual(read(card.expiresAt),[]);assert.deepEqual(read(tip),[]);assert.deepEqual(read(observed+1000,[card.gameId]),[]);
 x.raw[0].Odds="-201";assert.deepEqual(read(),[]);x.raw[0].Odds="-109";
 x.pub[0].publicSplitSource="other";assert.deepEqual(read(),[]);x.pub[0].publicSplitSource="ScoresAndOdds";
 schedule[0].Status="STATUS_DELAYED";assert.deepEqual(read(),[]);schedule[0].Status="STATUS_SCHEDULED";
 assert.equal(read().length,1);x.raw.pop();assert.deepEqual(read(),[]);
});
