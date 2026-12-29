const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),ts=require("typescript");
require.extensions[".ts"]=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText,filename);
const {propState,propRecords,validatePropPublish,validatePropSettlement,validatePropDesignation,pin}=require("../lib/propPublishingState.ts");
const {isNbaWorkSelection}=require("../lib/nbaWorkSelections.ts");
const {officialWorkProps,officialPropId}=require("../lib/officialWorkProps.ts");
const {getApprovedManualPicks}=require("../lib/manualEzpzPicks.ts");
const {validateManualAgainstGrade}=require("../lib/manualPublishing.ts");
const {appendJournal,readJournal}=require("../lib/publishingJournal.ts");
const {readPublishedManualPicks}=require("../lib/readPublishedManualPicks.ts");
const legacy=require("../data/nba-prop-editorial.json");
const now=Date.parse("2026-12-24T15:00:00Z");
function fixture(){
 const finding=structuredClone(legacy.find(r=>r.kind==="finding"&&r.eventId==="0022600421"&&r.playerId==="1642450"&&r.market==="Made threes"));
 const quote=structuredClone(legacy.find(r=>r.kind==="market"&&r.eventId===finding.eventId&&r.playerId===finding.playerId&&r.market===finding.market));
 const shift=(r)=>{for(const k of Object.keys(r)){if(typeof r[k]==="string"&&/^2026-12-22T/.test(r[k]))r[k]=r[k].replace("2026-12-22T","2026-12-24T");else if(typeof r[k]==="string"&&/^2026-12-23T/.test(r[k]))r[k]=r[k].replace("2026-12-23T","2026-12-25T");else if(r[k]&&typeof r[k]==="object")shift(r[k]);}};
 shift(finding);shift(quote);finding.date="2026-12-24";finding.eventId=quote.eventId="0022699999";finding.espnEventId="499999999";quote.receipt="test-only-unpublished-receipt";quote.overOdds=110;
 const workMessage="https://chatgpt.com/c/test-only?messageId=fixture",decidedAt="2026-12-24T14:00:00Z";
 const official={kind:"final-work-ezpz-prop",sport:"NBA",date:finding.date,eventId:finding.eventId,away:finding.away,home:finding.home,start:finding.tip,playerId:finding.playerId,player:finding.player,market:finding.market,side:quote.thesis,line:quote.threshold,receipt:quote.receipt,book:quote.book,basis:quote.status==="reported-main"?"Reported":"Verified",source:quote.source,decidedAt,message:workMessage};
 return {kind:"prop-publish",workMessage,decidedAt,finding,quote,pin:pin({...finding,quote}),official};
}
const row=(payload,revision=1)=>({payload,revision,requestId:"test-operation-"+revision,committedAt:new Date(now).toISOString()});
test("legacy prop pins and records are unchanged with empty journal",()=>{
 const state=propState("NBA",[]),records=propRecords("NBA",state,now);
 assert.equal(state.nba.length,legacy.length);
 const j=records.find(r=>r.quote?.receipt==="reported-daniss-jenkins-draftkings-2.5-20261222T131253000Z");
 assert.equal(j.status,"Win");assert.ok(isNbaWorkSelection(j,state.pins));
 const off=officialWorkProps(state.events.filter(e=>e.kind==="production-readback"?e.id.startsWith("work-prop/NBA/"):e.sport==="NBA"),records,now);
 assert.equal(off.filter(r=>r.receipt===j.quote.receipt).length,1);
 assert.equal(off.find(r=>r.receipt===j.quote.receipt).result,"W");
 const nfl=propState("NFL",[]);assert.equal(nfl.analyst.length,require("../data/nfl-analyst-ledger.json").length);assert.ok(propRecords("NFL",nfl,now).length>0);
});
test("NBA exact ordinary and official pin, grade, cap, cutoff and duplicate",()=>{
 const p=fixture(),s=propState("NBA",[]);
 assert.doesNotThrow(()=>validatePropPublish("NBA",s,p,now));
 const updated=propState("NBA",[row(p)]),result=propRecords("NBA",updated,now).find(r=>r.quote?.receipt===p.quote.receipt);
 assert.ok(isNbaWorkSelection(result,updated.pins));assert.equal(result.status,"Pending");
 assert.throws(()=>validatePropPublish("NBA",updated,p,now));
 for(const patch of [{pin:"wrong"},{workMessage:"not-a-work-msg"},{quote:{...p.quote,overOdds:-141}},{official:{...p.official,line:p.official.line+1}},{decidedAt:p.finding.tip}])
   assert.throws(()=>validatePropPublish("NBA",s,{...p,...patch},now));
 assert.throws(()=>validatePropPublish("NBA",s,p,Date.parse(p.finding.tip)));
 const confirmed={kind:"prop-confirm",confirmation:{kind:"production-readback",id:officialPropId(p.official),observedAt:new Date(now).toISOString()}};
 const later=Date.parse(p.finding.tip)+3*3600000,final={kind:"prop-settle",final:{sport:"NBA",eventId:p.finding.eventId,playerId:p.finding.playerId,market:p.finding.market,receipt:p.quote.receipt,actual:p.quote.threshold+1.5,checkedAt:new Date(later).toISOString(),source:"https://example.test/fixture",gameSource:"https://example.test/game"}};
 assert.doesNotThrow(()=>validatePropSettlement("NBA",updated,final,later));
 assert.throws(()=>validatePropSettlement("NBA",updated,{...final,final:{...final.final,receipt:"wrong"}},later));
 const settled=propState("NBA",[row(p),row(confirmed,2),row(final,3)]),records=propRecords("NBA",settled,later);
 const picks=officialWorkProps(settled.events.filter(e=>e.kind==="production-readback"?e.id.startsWith("work-prop/NBA/"):e.sport==="NBA"),records,later);
 assert.equal(picks.find(r=>r.id===officialPropId(p.official)).result,"W");
 assert.throws(()=>validatePropSettlement("NBA",settled,final,later));
});
test("manual exact qualified line only with Work attribution and cap",()=>{
 const grade={away:"Georgetown Hoyas",home:"Connecticut Huskies",start:"2026-12-24T16:00:00.000Z",side:"Connecticut Huskies",line:-5.5,quoteAt:"2026-12-24T14:45:00Z",sealedAt:"2026-12-24T14:50:00Z",policy:"ncaam-progressive-v2",price:-110};
 const pick={id:"manual_20261224_ncaam_499999999_spread_fixture",sport:"NCAAM",game:"Georgetown Hoyas @ Connecticut Huskies",date:"2026-12-24",gameTime:grade.start,market:"Spread",selection:"Connecticut Huskies -5.5",line:-5.5,odds:"-110",approvedAt:"2026-12-24T14:55:00Z",approvedBy:"Ryan",selectedBy:"ChatGPT",delegation:"ncaam-private-qualifiers-2026-11-27",status:"approved",result:"PENDING"};
 const p={kind:"manual-publish",pick,policy:grade.policy,eventId:"499999999",workMessage:"https://chatgpt.com/c/fixture?messageId=fixture"};
 assert.equal(validateManualAgainstGrade("NCAAM",p,[],grade,now),grade.start);
 for(const patch of [{line:-6},{odds:"-141"},{odds:null},{selection:"Georgetown Hoyas +5.5"},{selectedBy:"Ryan"},{approvedAt:grade.start}])
  assert.throws(()=>validateManualAgainstGrade("NCAAM",{...p,pick:{...pick,...patch}},[],grade,now));
 assert.throws(()=>validateManualAgainstGrade("NCAAM",p,[row(p)],grade,now));
 assert.equal(getApprovedManualPicks("NCAAM","2026-12-24",now,[pick]).length,1);
});
test("actual SQLite journal SQL is atomic, idempotent and rejects stale revision / cutoff",async()=>{
 const {DatabaseSync}=require("node:sqlite"),db=new DatabaseSync(":memory:");
 const old=global.fetch;
 process.env.EZPZ_DB_PUBLISHING_ENABLED="1";process.env.TURSO_DATABASE_URL="https://example.test";process.env.TURSO_AUTH_TOKEN="test";
 global.fetch=async(_url,options)=>{
  const {requests}=JSON.parse(options.body),results=[];
  for(const request of requests){
   if(request.type==="close"){results.push({type:"ok",response:{type:"close"}});continue;}
   try{
    if(request.type==="sequence"){db.exec(request.sql);results.push({type:"ok",response:{type:"sequence"}});}
    else {const sql=request.stmt.sql;let rows=[],cols=[];
     if(sql.startsWith("SELECT")){const statement=db.prepare(sql);const found=statement.all();cols=statement.columns().map(c=>({name:c.name}));rows=found.map(r=>cols.map(c=>({type:"text",value:String(r[c.name])})));}else db.exec(sql);
     results.push({type:"ok",response:{type:"execute",result:{cols,rows}}});
    }
   }catch(error){try{db.exec("ROLLBACK");}catch{} results.push({type:"error",error:{message:error.message}});}
  }
  return new Response(JSON.stringify({results}),{status:200});
 };
 try{
  const start=await readJournal("NBA"), payload={kind:"test-only",value:"a'b"};
  assert.equal(start.length,0);
  const saved=await appendJournal("NBA",start,"idempotency_test_1234",payload);
  assert.equal(saved.revision,1);assert.deepEqual(saved.payload,payload);
  assert.equal((await appendJournal("NBA",[saved],"idempotency_test_1234",payload)).revision,1);
  await assert.rejects(appendJournal("NBA",[saved],"idempotency_test_1234",{...payload,value:"other"}));
  await assert.rejects(appendJournal("NBA",start,"stale_revision_test_1234",payload));
  await assert.rejects(appendJournal("NBA",[saved],"expired_deadline_test_1234",payload,"2000-01-01T00:00:00Z"));
  assert.equal((await readJournal("NBA")).length,1);
  assert.equal((await readJournal("NFL")).length,0);
  assert.deepEqual(await readPublishedManualPicks("NFL",undefined,now),getApprovedManualPicks("NFL",undefined,now));
 } finally { global.fetch=old;delete process.env.EZPZ_DB_PUBLISHING_ENABLED;delete process.env.TURSO_DATABASE_URL;delete process.env.TURSO_AUTH_TOKEN;db.close(); }
});
test("publishing endpoint rejects unauthenticated calls and non-production writes before database access",async()=>{
 const {POST}=require("../app/api/internal/publish-work-pick/route.ts");
 const {NextRequest}=require("next/server");
 const old=global.fetch;
 let writes=0;global.fetch=async()=>{writes++;throw Error("Unexpected fetch");};
 process.env.EZPZ_PUBLISH_TOKEN="test-only-token-not-a-real-publishing-secret";
 process.env.EZPZ_DB_PUBLISHING_ENABLED="1";process.env.VERCEL_ENV="preview";
 try {
  const request=(token)=>new NextRequest("https://example.test/api/internal/publish-work-pick",{method:"POST",headers:token?{authorization:"Bearer "+token}:{},body:"{}"});
  assert.equal((await POST(request())).status,401);
  assert.equal((await POST(request("bad-token"))).status,401);
  assert.equal((await POST(request(process.env.EZPZ_PUBLISH_TOKEN))).status,503);
  process.env.VERCEL_ENV="production";process.env.EZPZ_PUBLISH_WRITES_DISABLED="1";
  assert.equal((await POST(request(process.env.EZPZ_PUBLISH_TOKEN))).status,503);
  delete process.env.EZPZ_PUBLISH_WRITES_DISABLED;
  assert.equal((await POST(request(process.env.EZPZ_PUBLISH_TOKEN))).status,400);
  assert.equal(writes,0);
 }finally{global.fetch=old;delete process.env.EZPZ_PUBLISH_TOKEN;delete process.env.EZPZ_DB_PUBLISHING_ENABLED;delete process.env.VERCEL_ENV;delete process.env.EZPZ_PUBLISH_WRITES_DISABLED;}
});
test("NFL publication requires exact signed ledger, market price and separately verified result",()=>{
 const data=propState("NFL",[]);
 const f=structuredClone(data.nfl.find(x=>x.id==="finding_astra63_2026_15_SF_LAC_00_0033288"));
 const q=structuredClone(data.observations.find(x=>x.eventId===f.eventId&&x.playerId===f.playerId&&x.market===f.market&&x.kind==="market"));
 const a=structuredClone(data.analyst.find(x=>x.kind==="selection"&&x.eventId===f.eventId&&x.playerId===f.playerId&&x.market===f.market));
 const shift=x=>{for(const k of Object.keys(x)){if(typeof x[k]==="string"&&x[k].startsWith("2026-12-17"))x[k]=x[k].replace("2026-12-17","2026-12-24");else if(typeof x[k]==="string"&&x[k].startsWith("2026-12-18"))x[k]=x[k].replace("2026-12-18","2026-12-25");else if(x[k]==="2026_15_SF_LAC")x[k]="2026_19_SF_LAC";else if(x[k]&&typeof x[k]==="object")shift(x[k]);}};
 shift(f);shift(q);shift(a);f.id="finding_test_fixture_only";a.id="analyst_test_fixture_only";q.receipt="nfl-test-fixture-not-published";
 const p={kind:"prop-publish",workMessage:"https://chatgpt.com/c/test-only?messageId=nfl-fixture",decidedAt:a.reviewedAt,finding:f,quote:q,selection:a};
 assert.doesNotThrow(()=>validatePropPublish("NFL",data,p,now));
 assert.throws(()=>validatePropPublish("NFL",data,{...p,selection:{...a,quote:{...a.quote,odds:-141}}},now));
 assert.throws(()=>validatePropPublish("NFL",data,{...p,quote:{...q,book:"different"}},now));
 const updated=propState("NFL",[row(p)]);
 const after=Date.parse(f.kickoff)+3*3600000;
 const final={sport:"NFL",eventId:f.eventId,playerId:f.playerId,market:f.market,receipt:q.receipt,actual:63,checkedAt:new Date(after).toISOString(),source:"https://example.test/final",gameSource:"https://example.test/score"};
 const result={kind:"result",id:a.id,eventId:f.eventId,playerId:f.playerId,market:f.market,final:true,actual:63,source:final.source,recordedAt:final.checkedAt,reviewer:"Fixture only"};
 const settle={kind:"prop-settle",final,result};
 assert.doesNotThrow(()=>validatePropSettlement("NFL",updated,settle,after));
 assert.throws(()=>validatePropSettlement("NFL",updated,{...settle,result:{...result,actual:1}},after));
 assert.equal(propRecords("NFL",propState("NFL",[row(p),row(settle,2)]),after).find(r=>r.quote?.receipt===q.receipt).status,"Win");
});

test("official upgrade of an ordinary prop requires a fresh exact Work price and never duplicates the ordinary record",()=>{
 const p=fixture(), ordinary={...p};delete ordinary.official;
 const s=propState("NBA",[row(ordinary)]);
 const decision={kind:"prop-designate",workMessage:p.workMessage,official:p.official,currentPrice:110,priceBook:p.quote.book,priceSource:p.quote.source,priceObservedAt:p.quote.observedAt};
 assert.doesNotThrow(()=>validatePropDesignation("NBA",s,decision,now));
 assert.throws(()=>validatePropDesignation("NBA",s,{...decision,currentPrice:-141},now));
 assert.throws(()=>validatePropDesignation("NBA",s,{...decision,priceBook:"Wrong"},now));
 const upgraded=propState("NBA",[row(ordinary),row(decision,2)]);
 assert.equal(propRecords("NBA",upgraded,now).filter(r=>r.quote?.receipt===p.quote.receipt).length,1);
 assert.throws(()=>validatePropDesignation("NBA",upgraded,decision,now));
});

test("NFL full-game exactGrade uses strict current ESPN identity and absolute kickoff, not builder display time",async()=>{
 const store=require("../lib/nflAstraStore.ts"),{exactGrade}=require("../lib/manualPublishing.ts");
 const policy=require("../lib/nflAstraPolicy.ts").NFL_ASTRA;
 const originalRead=store.readPublishedAstraDate,originalFetch=global.fetch,originalNow=Date.now;
 const oldMode=process.env.EZPZ_NFL_ASTRA_MODE,oldDisabled=process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;
 const date="2026-12-24",id="499999999",tipoff="2026-12-25T01:15:00.000Z";
 const frozen={"Game ID":id,Date:date,"Away Team":"Houston Texans","Home Team":"Philadelphia Eagles","Game Time":"8:15 PM",
  "Source Game Time":"2026-12-25T01:15Z","Time Valid":"TRUE","Neutral Site":"FALSE",Status:"STATUS_SCHEDULED",Completed:"FALSE","Away Score":"","Home Score":""};
 const decision={gameId:id,nativeId:"test-native-only",date,away:"HOU",home:"PHI",tipoff,policy,confirmedAt:"2026-12-25T00:56:00Z",
  publishedAt:"2026-12-25T01:01:00Z",evidence:{event:frozen},markets:[
   {market:"Spread",grade:"Primary",side:"PHI",line:6},{market:"Total",grade:"Primary",side:"Under",line:45.5}]};
 const event={id,date:tipoff,competitions:[{id,date:tipoff,timeValid:true,neutralSite:false,
  status:{type:{name:"STATUS_SCHEDULED",completed:false}},competitors:[
   {homeAway:"away",team:{displayName:"Houston Texans"},score:"0"},
   {homeAway:"home",team:{displayName:"Philadelphia Eagles"},score:"0"}]}]};
 let events=[event],status=200,receipt=decision,at=Date.parse("2026-12-25T01:08:00Z"),expireDuringRead=false;
 process.env.EZPZ_NFL_ASTRA_MODE="live";delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;
 Date.now=()=>at;
 store.readPublishedAstraDate=async(d)=>{assert.equal(d,date);return [receipt];};
 global.fetch=async(url,options)=>{
  const u=new URL(url);
  assert.equal(u.hostname,"site.api.espn.com");assert.equal(u.pathname,"/apis/site/v2/sports/football/nfl/scoreboard");
  assert.equal(u.searchParams.get("dates"),"20261224");assert.equal(options.cache,"no-store");
  if(expireDuringRead)at=Date.parse(tipoff);
  return new Response(JSON.stringify({events}),{status});
 };
 try{
  assert.deepEqual(await exactGrade("NFL",date,id,"Spread"),{away:"HOU",home:"PHI",start:tipoff,side:"PHI",line:6,quoteAt:decision.confirmedAt,sealedAt:decision.publishedAt,policy});
  assert.equal((await exactGrade("NFL",date,id,"Total")).line,45.5);
  for(const mutate of [
   e=>e.competitions[0].date="2026-12-25T01:25:00Z",
   e=>e.competitions[0].timeValid=false,
   e=>e.competitions[0].status.type.name="STATUS_IN_PROGRESS",
   e=>e.competitions[0].status.type.completed=true,
   e=>e.competitions[0].neutralSite=true,
   e=>e.competitions[0].competitors[0].team.displayName="Dallas Cowboys",
   e=>e.competitions[0].competitors[0].score="7",
   e=>{e.id=e.competitions[0].id="499999998";},
  ]){
   const changed=structuredClone(event);mutate(changed);events=[changed];
   await assert.rejects(exactGrade("NFL",date,id,"Spread"));
  }
  const duplicate=structuredClone(event);duplicate.id=duplicate.competitions[0].id="499999998";
  for(const rows of [[],[event,event],[event,duplicate]]){events=rows;await assert.rejects(exactGrade("NFL",date,id,"Spread"));}
  events=[event];status=503;await assert.rejects(exactGrade("NFL",date,id,"Spread"));status=200;
  receipt={...decision,evidence:{event:{...frozen,"Neutral Site":""}}};await assert.rejects(exactGrade("NFL",date,id,"Spread"));
  receipt={...decision,markets:[]};await assert.rejects(exactGrade("NFL",date,id,"Spread"));
  receipt=decision;expireDuringRead=true;await assert.rejects(exactGrade("NFL",date,id,"Spread"));
  expireDuringRead=false;await assert.rejects(exactGrade("NFL",date,id,"Spread"));
 }finally{
  Date.now=originalNow;global.fetch=originalFetch;store.readPublishedAstraDate=originalRead;
  if(oldMode===undefined)delete process.env.EZPZ_NFL_ASTRA_MODE;else process.env.EZPZ_NFL_ASTRA_MODE=oldMode;
  if(oldDisabled===undefined)delete process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED;else process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED=oldDisabled;
 }
});

// Exact NFL database-published full-game final validation.
{
const {validateReceiptIdentity,verifyEspnReceipt,verifyLeagueRows,sortedPdfRows}=require("../lib/nflManualFinalVerification.ts");

const start='2026-12-27T21:05:00.000Z',now=Date.parse('2026-12-29T13:00:00Z');
const pick={id:'manual_20261227_nfl_401873152_total_over_525',sport:'NFL',date:'2026-12-27',status:'approved',market:'Total',selection:'Over 52.5',line:52.5,game:'Tennessee Titans @ Las Vegas Raiders',gameTime:start,approvedAt:'2026-12-27T20:52:56Z',result:'PENDING'};
const r={pickId:pick.id,sport:'NFL',date:pick.date,gameId:'401873152',gameTime:start,completed:true,status:'STATUS_FINAL',
  away:{name:'Tennessee Titans',score:10},home:{name:'Las Vegas Raiders',score:16},
  source:'https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=401873152',
  gamebook:'https://static.www.nfl.com/gamecenter/ac9e442c-4feb-11f1-abca-2c54536568a9.pdf',observedAt:'2026-12-29T12:29:00Z'};
const espn={header:{id:r.gameId,competitions:[{id:r.gameId,date:start,status:{type:{name:'STATUS_FINAL',completed:true}},competitors:[
  {homeAway:'away',team:{displayName:r.away.name},score:'10'},{homeAway:'home',team:{displayName:r.home.name},score:'16'}
]}]}};
const rows=['Date: Sunday, 12/27/2026 Tennessee Titans at Las Vegas Raiders Start Time: 1:05 PM PST',
  'VISITOR: Tennessee Titans 0 0 3 7 0 10','HOME: Las Vegas Raiders 3 10 3 0 0 16'];
test('verified two-source receipt matches original DB approval, no result label accepted',()=>{
  verifyEspnReceipt(pick,r,espn,now);verifyLeagueRows(pick,r,rows,now);
  assert.throws(()=>validateReceiptIdentity(pick,{...r,result:'L'},now));
});
test('reject wrong pick, date, game, irreversible prior settlement, URL and clock',()=>{
  for(const invalid of [{...r,pickId:'other'},{...r,date:'2026-12-26'},{...r,gameId:'401873153'},
    {...r,gameTime:'2026-12-27T21:06:00Z'},{...r,observedAt:'2026-12-27T21:06:00Z'},
    {...r,observedAt:'2026-12-30T12:00:00Z'},{...r,actualGameTime:'2026-12-27T21:11:00Z'},
    {...r,source:'https://example.com'},{...r,gamebook:'https://example.com/book.pdf'},
    {...r,home:{...r.home,score:-1}},{...r,away:r.home,home:r.away}]) assert.throws(()=>validateReceiptIdentity(pick,invalid,now));
  assert.throws(()=>validateReceiptIdentity({...pick,result:'L'},r,now));
  assert.throws(()=>validateReceiptIdentity({...pick,approvedAt:start},r,now));
});
test('ESPN independent final invalid case fail closed',()=>{
  for(const change of [
    x=>x.header.id='401873153',
    x=>x.header.competitions.push(x.header.competitions[0]),
    x=>x.header.competitions[0].status.type.completed=false,
    x=>x.header.competitions[0].date='2026-12-28T21:05Z',
    x=>x.header.competitions[0].competitors[0].score='11',
    x=>x.header.competitions[0].competitors[0].team.displayName='Other team',
    x=>x.header.competitions[0].competitors[1].homeAway='away'
  ]) {const x=structuredClone(espn);change(x);assert.throws(()=>verifyEspnReceipt(pick,r,x,now));}
});
test('league gamebook kickoff, identity, scores and quarter-total conflict rejected',()=>{
  for(const invalid of [
    [...rows,rows[0]], rows.slice(0,2),
    [rows[0].replace('1:05 PM','1:10 PM'),...rows.slice(1)],
    [rows[0].replace('12/27/2026','12/26/2026'),...rows.slice(1)],
    [rows[0].replace('PST','EST'),...rows.slice(1)],
    [rows[0],rows[1].replace('3 7','3 6'),rows[2]],
    [rows[0],rows[1].replace('10','11'),rows[2]],
    [rows[0],rows[1],rows[2].replace('Raiders','Other')]
  ]) assert.throws(()=>verifyLeagueRows(pick,r,invalid,now));
  verifyLeagueRows(pick,{...r,actualGameTime:'2026-12-27T21:07:00Z'},[rows[0].replace('1:05 PM','1:07 PM'),...rows.slice(1)],now);
});
test('coordinate parser corrects PDF text order with separate date fields on same row',()=>{
  const item=(str,x,y)=>({str,transform:[1,0,0,1,x,y]});
  const items=[item('Tennessee Titans at Las Vegas Raiders',210,693),item('Start Time: 1:05 PM PST',497,695),item('VISITOR:',22,180),item('HOME:',22,168),item('Date: Sunday, 12/27/2026',22,695),item('Tennessee Titans',91,180),item('Las Vegas Raiders',91,168),item('0 0 3 7 0 10',333,181),item('3 10 3 0 0 16',333,169)];
  verifyLeagueRows(pick,r,sortedPdfRows(items),now);
});

}

// Integration with existing official settlement, journal and prop state.
{
const {withApprovedNflFinal}=require('../lib/manualEzpzResults.ts');
const {propState}=require('../lib/propPublishingState.ts');
const start='2026-12-27T21:05:00.000Z',now=Date.parse('2026-12-29T13:00:00Z');
const pick={id:'manual_20261227_nfl_401873152_total_over_525',sport:'NFL',date:'2026-12-27',status:'approved',market:'Total',selection:'Over 52.5',line:52.5,game:'Tennessee Titans @ Las Vegas Raiders',gameTime:start,approvedAt:'2026-12-27T20:52:56Z',approvedBy:'Ryan',selectedBy:'ChatGPT',odds:'-110',result:'PENDING'};
const receipt={pickId:pick.id,sport:'NFL',date:pick.date,gameId:'401873152',gameTime:start,completed:true,status:'STATUS_FINAL',away:{name:'Tennessee Titans',score:10},home:{name:'Las Vegas Raiders',score:16},source:'https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=401873152',gamebook:'https://static.www.nfl.com/gamecenter/ac9e442c-4feb-11f1-abca-2c54536568a9.pdf',observedAt:'2026-12-29T12:29:00Z'};
const row=(payload,revision=1)=>({payload,revision,requestId:'test-operation-'+revision,committedAt:new Date(now).toISOString()});
test('database settlement uses exact approved line and existing unit rules; conflicting finals stay pending',()=>{
 const settled=withApprovedNflFinal(pick,[],now,[receipt]);
 assert.equal(settled.result,'L');assert.equal(settled.netUnits,-1);assert.deepEqual(settled.finalScore,{away:10,home:16});
 for(const field of ['id','selection','line','approvedAt','gameTime','odds'])assert.equal(settled[field],pick[field]);
 assert.equal(withApprovedNflFinal(pick,[],now,[]).result,'PENDING');
 assert.equal(withApprovedNflFinal(pick,[],now,[receipt,receipt]).result,'PENDING');
 assert.equal(withApprovedNflFinal({...pick,id:'another'},[],now,[receipt]).result,'PENDING');
 assert.equal(withApprovedNflFinal(pick,[{...receipt,home:{...receipt.home,score:99}}],now,[receipt]).result,'PENDING');
 assert.equal(withApprovedNflFinal(pick,[],Date.parse(start),[receipt]).result,'PENDING');
 const push={...pick,selection:'Over 26',line:26};assert.equal(withApprovedNflFinal(push,[],now,[receipt]).result,'P');
 const win={...pick,selection:'Under 52.5'};assert.equal(withApprovedNflFinal(win,[],now,[receipt]).result,'W');
});
test('manual settlement row is not a prop or a second official approval',()=>{
 const before=propState('NFL',[]),after=propState('NFL',[row({kind:'manual-settle',receipt})]);
 assert.deepEqual(after,before);assert.throws(()=>propState('NBA',[row({kind:'manual-settle',receipt})]));
});
test('authenticated route requires unique pending DB approval, calls verifier before append, and is idempotent',async()=>{
 const journal=require('../lib/publishingJournal.ts'),results=require('../lib/manualEzpzResults.ts'),verifier=require('../lib/nflManualFinalVerification.ts'),{POST}=require('../app/api/internal/publish-work-pick/route.ts'),{NextRequest}=require('next/server');
 const original={read:journal.readJournal,append:journal.appendJournal,results:results.readApprovedManualPickResults,verify:verifier.verifyNflManualFinal};
 const env={...process.env},token='fixture-token-do-not-use-in-production-123';
 process.env.EZPZ_PUBLISH_TOKEN=token;process.env.EZPZ_DB_PUBLISHING_ENABLED='1';process.env.VERCEL_ENV='production';delete process.env.EZPZ_PUBLISH_WRITES_DISABLED;
 const approved=row({kind:'manual-publish',pick}),payload={kind:'manual-settle',receipt};let rows=[approved],visible=[pick],verifications=0,writes=0,failVerify=false;
 journal.readJournal=async()=>rows;results.readApprovedManualPickResults=async()=>visible;verifier.verifyNflManualFinal=async(p,r)=>{verifications++;assert.deepEqual(p,pick);assert.deepEqual(r,receipt);if(failVerify)throw Error('source conflict');};
 journal.appendJournal=async(s,j,id,p)=>{assert.equal(s,'NFL');assert.equal(j,rows);assert.deepEqual(p,payload);assert.ok(verifications>0);writes++;const r={...row(p,2),requestId:id};rows=[...rows,r];return r;};
 const post=(requestId='fixture-manual-settle-123',p=payload,sport='NFL')=>POST(new NextRequest('https://example.test/api/internal/publish-work-pick',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify({sport,requestId,payload:p})}));
 try{
  rows=[];assert.equal((await post()).status,409);rows=[approved,approved];assert.equal((await post()).status,409);rows=[approved];
  visible=[{...pick,result:'L'}];assert.equal((await post()).status,409);visible=[pick];
  failVerify=true;assert.equal((await post()).status,409);assert.equal(writes,0);failVerify=false;
  const saved=await post();assert.equal(saved.status,200);assert.equal((await saved.json()).revision,2);assert.equal(writes,1);
  const retry=await post();assert.equal(retry.status,200);assert.equal((await retry.json()).idempotent,true);
  assert.equal((await post('fixture-different-request-123')).status,409);assert.equal(writes,1);
  assert.equal((await post('fixture-manual-settle-123',{...payload,receipt:{...receipt,home:{...receipt.home,score:99}}})).status,409);
 }finally{journal.readJournal=original.read;journal.appendJournal=original.append;results.readApprovedManualPickResults=original.results;verifier.verifyNflManualFinal=original.verify;for(const k of ['EZPZ_PUBLISH_TOKEN','EZPZ_DB_PUBLISHING_ENABLED','VERCEL_ENV','EZPZ_PUBLISH_WRITES_DISABLED']){if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k]}}
});

}
