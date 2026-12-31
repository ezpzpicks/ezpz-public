const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const { DatabaseSync } = require('node:sqlite');
require.extensions['.ts'] = (module, filename) => {
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  module._compile(output.outputText, filename);
};
const { totalsDecisionSql, totalsResearchSchema, totalsResearchWindow, researchResult, publicTotalsReceipt } =
  require('../lib/ncaamTotalsResearchStore.ts');
const { createTotalsScorer, grade, venueFor, VERSION } = require('../lib/ncaamTotalsResearch.mjs');

const db=new DatabaseSync(':memory:');
db.exec('CREATE TABLE dataset_rows (sport TEXT,dataset TEXT,date_key TEXT,game_key TEXT,payload_json TEXT)');
for (const sql of totalsResearchSchema) db.exec(sql);
const tip='2026-12-20T17:00:00.000Z', quote='2026-12-20T16:42:00.000Z';
const g={"Date":"2026-12-20","Game ID":"101","Game Key":"2026-12-20|ncaam|101","Game Time":tip,
  Source:"ESPN NCAAM schedule; ScoresAndOdds market lines",Status:"STATUS_SCHEDULED",Completed:"FALSE",
  "Away Team":"Away","Home Team":"Home","Away Team ID":"5","Home Team ID":"8","Neutral Site":"false"};
const f={recordId:'final-101',lockedAt:'2026-12-20T16:43:00.000Z'}, b={recordId:'baseline-101',notes:'José',rating:0};
const baselineDetails='{"recordId": "baseline-101", "notes": "Jos\\u00e9", "rating": 0.0}';
assert.deepEqual(JSON.parse(baselineDetails),b);
assert.notEqual(baselineDetails,JSON.stringify(b));
const supply=(ds,value)=>db.prepare('INSERT INTO dataset_rows VALUES (?,?,?,?,?)').run('NCAAM',ds,g.Date,g['Game Key'],JSON.stringify(value));
supply('schedule',g);
const scope=require('../lib/ncaamMarketTrackingPolicy.ts').NCAAM_TRACKING_FORECAST_TAB;
supply(scope,{'Details JSON':JSON.stringify(f)});
supply('ncaam_model_forecasts',{'Details JSON':baselineDetails});
const raw=[0,1,2,3].map(side=>({side}));
for (const x of raw) supply('public_split_snapshots',x);
const proof={quotePayloads:raw.map(x=>JSON.stringify(x)),forecast:f,baseline:b,baselineDetails};
const write=(payload,state,clock,args=proof)=>db.exec(totalsDecisionSql(g,payload,state,args)
  .replaceAll("strftime('%Y-%m-%dT%H:%M:%fZ','now')", "'" + clock + "'"));
const count=()=>db.prepare('SELECT count(*) AS n FROM ncaam_totals_forward_decisions').get().n;
assert.equal(totalsResearchWindow(tip,Date.parse('2026-12-20T16:44:59.999Z')),false);
assert.equal(totalsResearchWindow(tip,Date.parse('2026-12-20T16:45:00.000Z')),true);
assert.equal(totalsResearchWindow(tip,Date.parse(tip)),false);
write({id:1},'track','2026-12-20T16:44:59.999Z'); assert.equal(count(),0);
write({id:2},'track',tip); assert.equal(count(),0);
write({id:3},'track','2026-12-20T16:45:00.000Z',{...proof,forecast:{...f,lockedAt:'2026-12-20T16:45:00.001Z'}}); assert.equal(count(),0);
db.exec("UPDATE dataset_rows SET payload_json='{}' WHERE dataset='schedule'");
write({id:3},'track','2026-12-20T16:45:00.000Z'); assert.equal(count(),0);
db.exec("DELETE FROM dataset_rows WHERE dataset='schedule'"); supply('schedule',g);
supply('public_split_snapshots',raw[0]);
write({id:4},'track','2026-12-20T16:45:00.000Z'); assert.equal(count(),0);
db.exec("DELETE FROM dataset_rows WHERE rowid=(SELECT MAX(rowid) FROM dataset_rows)");
assert.throws(() => write({},'track','2026-12-20T16:45:01.000Z',{...proof,baselineDetails:baselineDetails.replace('0.0','9.0')}),/Unmatched totals baseline proof/);
write({},'track','2026-12-20T16:45:01.000Z',{...proof,baselineDetails:JSON.stringify(b)}); assert.equal(count(),0);
const swapBaseline=(raw)=>db.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='ncaam_model_forecasts'")
  .run(JSON.stringify({'Details JSON':raw}));
swapBaseline(baselineDetails.replace('0.0','9.0'));
write({},'track','2026-12-20T16:45:01.000Z'); assert.equal(count(),0);
swapBaseline(baselineDetails);
supply('ncaam_model_forecasts',{'Details JSON':baselineDetails});
write({},'track','2026-12-20T16:45:01.000Z'); assert.equal(count(),0);
db.exec("DELETE FROM dataset_rows WHERE rowid=(SELECT MAX(rowid) FROM dataset_rows)");
write({id:5},'track','2026-12-20T16:45:01.000Z'); assert.equal(count(),1);
write({id:6},'pass','2026-12-20T16:46:00.000Z'); assert.equal(count(),1);
assert.equal(db.prepare('SELECT state,payload_json FROM ncaam_totals_forward_decisions').get().payload_json,'{"id":5}');

db.exec('DELETE FROM ncaam_totals_forward_decisions');
const lateForecast={...f,lockedAt:'2026-12-20T16:45:21.598Z'};
db.exec("DELETE FROM dataset_rows WHERE dataset='"+scope+"'");
supply(scope,{'Details JSON':JSON.stringify(lateForecast)});
const lateProof={...proof,forecast:lateForecast};
write({id:8},'track','2026-12-20T16:45:21.597Z',lateProof); assert.equal(count(),0);
write({id:9},'track','2026-12-20T16:48:00.001Z',lateProof); assert.equal(count(),0);
write({id:10},'track','2026-12-20T16:48:00.000Z',lateProof); assert.equal(count(),1);
db.exec('DELETE FROM ncaam_totals_forward_decisions');
write({id:11},'unavailable','2026-12-20T16:55:00.000Z',null); assert.equal(count(),1);
write({id:12},'track','2026-12-20T17:00:01.000Z',lateProof); assert.equal(count(),1);
assert.equal(db.prepare('SELECT state FROM ncaam_totals_forward_decisions').get().state,'unavailable');
db.exec("DELETE FROM dataset_rows WHERE dataset='"+scope+"'");
supply(scope,{'Details JSON':JSON.stringify(f)});
db.exec('DELETE FROM ncaam_totals_forward_decisions');
for(let i=0;i<100;i++)db.prepare('INSERT INTO ncaam_totals_forward_decisions VALUES (?,?,?,?,?,?,?,?)')
  .run(VERSION,String(i),'2026-12-20','sample',tip,quote,'track','{}');
write({id:7},'track','2026-12-20T16:45:01.000Z'); assert.equal(count(),101);
assert.equal(researchResult({pick:'Over',line:145},146),'W');
assert.equal(researchResult({pick:'Under',line:145},146),'L');
assert.equal(researchResult({pick:'Under',line:145},145),'P');
assert.equal(researchResult({pick:'Pass',line:145},145),null);
assert.equal(grade(11/21),'Pass'); assert.equal(grade(.53),'B'); assert.equal(grade(.6),'A+');
const params={beta:[0,0,1,0,0,0],market:[1,0,0,0],shift:0,sigma:12};
const calc=createTotalsScorer(params);
const exact={verified:true,id:'101',homeId:'8',awayId:'5',neutral:false,tip,quoteAt:quote,
  baseAt:'2026-12-20T15:30:00Z',ratingsAt:'2026-12-20T15:00:00Z',baseTotal:150,raw:2,venueTotal:0,
  history:[{snapshotTime:'2026-12-20T14:00:00Z',line:144},{snapshotTime:'2026-12-20T15:41:00Z',line:145},
    {snapshotTime:quote,line:149,moneyPct:60,betsPct:48}]};
const decision=calc.fromVerified(exact).decision;
assert.equal(decision.status,'track'); assert.equal(decision.liveEligible,false); assert.equal(decision.pick,'Over');
assert.equal(calc.fromVerified({...exact,raw:-2}).decision.status,'pass');
assert.throws(()=>calc.fromVerified({...exact,history:[exact.history[2]]}),/history/);
assert.throws(()=>calc.fromVerified({...exact,quoteAt:'2026-12-20T16:46:00Z'}),/matching quote/);
assert.throws(()=>calc.fromVerified({...exact,venueTotal:1,neutral:true}),/venue/);
assert.equal(venueFor({id:'101',away_id:'5',home_id:'8',neutral:false,frozen:quote},
  [{id:'100',away_id:'7',home_id:'8',neutral:false,tip:'2026-12-20T14:00:00Z',result_at:quote,residual:15}]),0);
const cardRow={state:"track",version:VERSION,game_id:"101",game_key:g["Game Key"],slate_date:g.Date,tip,sealed_at:"2026-12-20T16:45:02.000Z",
  payload_json:JSON.stringify({schedule:g,...calc.fromVerified(exact)}),result:"Pending"};
const card=publicTotalsReceipt(cardRow,g,Date.parse('2026-12-20T16:45:05Z'))[0];
assert.equal(card.side,"Over"); assert.equal(card.grade,decision.grade);
assert.ok(!Object.hasOwn(card,'data')&&!Object.hasOwn(card,'support')&&!Object.hasOwn(card,'liveEligible'));
assert.deepEqual(publicTotalsReceipt(cardRow,{...g,"Game Time":"2026-12-20T17:15:00.000Z"},Date.parse('2026-12-20T16:45:05Z')),[]);
assert.deepEqual(publicTotalsReceipt({...cardRow,sealed_at:tip},g,Date.parse(tip)+1),[]);
for (const state of ["watch","pass"]) {
  const redacted=JSON.parse(cardRow.payload_json);redacted.decision.status=state;
  assert.deepEqual(publicTotalsReceipt({...cardRow,payload_json:JSON.stringify(redacted)},g,Date.parse(tip)),[]);
}
console.log('Totals research scorer, locked DB clocks, immutable rows, no 100-play cap, settlement and isolation verified.');

// Recovery is a separate evidence-bound publication after a processing miss.
// It may resolve an unavailable marker, but it cannot replace a scored grade.
{
 const db2=new DatabaseSync(':memory:');
 db2.exec('CREATE TABLE dataset_rows (sport TEXT,dataset TEXT,date_key TEXT,game_key TEXT,payload_json TEXT,imported_at TEXT)');
 totalsResearchSchema.forEach(sql=>db2.exec(sql));
 const nt='2026-12-31T20:00:00.000Z',qt='2026-12-31T19:42:00.000Z',ft='2026-12-31T19:43:00.000Z',pt='2026-12-31T20:06:00.000Z';
 const game2={...g,Date:'2026-12-31','Game Key':'2026-12-31|ncaam|101','Game Time':nt,Status:'STATUS_IN_PROGRESS'};
 const f2={...f,lockedAt:ft,market_tracking:{decision_as_of:qt}}, recovery={source:'public_split_snapshots',quoteAt:qt,forecastAt:ft};
 const output=calc.fromVerified({...exact,tip:nt,quoteAt:qt,baseAt:'2026-12-31T18:30:00Z',ratingsAt:'2026-12-31T18:00:00Z',
  history:[{snapshotTime:'2026-12-31T17:00:00Z',line:144},{snapshotTime:'2026-12-31T18:41:00Z',line:145},{snapshotTime:qt,line:149,moneyPct:60,betsPct:48}]});
 const prior={payload:JSON.stringify({schedule:game2,reason:'save deadline'}),sealedAt:'2026-12-31T19:55:00.000Z'};
 db2.prepare('INSERT INTO ncaam_totals_forward_decisions VALUES (?,?,?,?,?,?,?,?)').run(VERSION,'101',game2.Date,game2['Game Key'],nt,prior.sealedAt,'unavailable',prior.payload);
 const src=(dataset,payload,stamp)=>db2.prepare("INSERT INTO dataset_rows VALUES ('NCAAM',?,?,?,?,?)").run(dataset,game2.Date,game2['Game Key'],payload,stamp);
 src('schedule',JSON.stringify(game2),pt);src(scope,JSON.stringify({'Details JSON':JSON.stringify(f2)}),ft);
 src('ncaam_model_forecasts',JSON.stringify({'Details JSON':baselineDetails}),qt);
 raw.forEach(x=>src('public_split_snapshots',JSON.stringify(x),pt));
 const args={...proof,forecast:f2,recovery,priorUnavailable:prior};
 const value={schedule:game2,...output,recovery,priorUnavailable:prior};
 const run=()=>db2.exec(totalsDecisionSql(game2,value,'track',args).replaceAll("strftime('%Y-%m-%dT%H:%M:%fZ','now')","'"+pt+"'"));
 run();assert.equal(db2.prepare('SELECT state FROM ncaam_totals_forward_decisions').get().state,'unavailable');
 db2.prepare("UPDATE dataset_rows SET imported_at=? WHERE dataset='public_split_snapshots'").run(qt);
 run();run();const saved=db2.prepare('SELECT * FROM ncaam_totals_forward_decisions').get();
 assert.equal(saved.state,'track');assert.equal(JSON.parse(saved.payload_json).priorUnavailable.sealedAt,prior.sealedAt);
 assert.equal(publicTotalsReceipt(saved,game2,Date.parse(pt))[0].recoveredPregame,true);
 const later='2026-12-31T19:55:00.000Z',lateHistory=[{snapshotTime:'2026-12-31T17:00:00Z',line:144},{snapshotTime:'2026-12-31T18:41:00Z',line:145},{snapshotTime:later,line:149,moneyPct:60,betsPct:48}];
 const late={...exact,tip:nt,quoteAt:later,baseAt:'2026-12-31T18:30:00Z',ratingsAt:'2026-12-31T18:00:00Z',history:lateHistory};
 assert.throws(()=>calc.fromVerified(late),/T−15/);assert.equal(calc.fromVerified({...late,recovered:true}).decision.status,'track');
 db2.close();
}
