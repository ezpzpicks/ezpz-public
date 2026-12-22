const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),child=require('node:child_process');
const ts=require('typescript');
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,filename);
const flow=require('../lib/ncaamMarketFlow.ts');
const policy=require('../lib/ncaamMarketTrackingPolicy.ts');
const core=require('../lib/ncaamMarketTracking.ts');
const fixture=require('./fixtures/ncaam-market-tracking-flow.json');
const source=require('./fixtures/ncaam-v16-calibrated-spreads.json').cases[0].forecast;
const records=require('../lib/ncaamRecords.ts');
const trends=require('../lib/ncaamTrendLeaderboard.ts');
const store=require('../lib/ncaamMarketTrackingStore.ts');
const db=require('../lib/tursoStore.ts');
const iso=t=>new Date(t).toISOString();
const lock=Date.parse(source.lockedAt),clock=lock+3600_000;
const activation={policy:policy.NCAAM_MARKET_TRACKING.flow_policy,modelVersion:policy.NCAAM_MARKET_TRACKING_MODEL,activatedAt:iso(lock+60_000),gradingStatus:'ungraded'};
const game={Date:'2026-11-14','Game ID':source.gameId,'Game Key':`2026-11-14|ncaam|${source.gameId}`,'Game Time':source.tipoff,'Away Team':source.away_team,'Home Team':source.home_team,Status:'STATUS_SCHEDULED',Source:'ESPN NCAAM schedule; ScoresAndOdds market lines'};
const point=(t,line,bets=50,money=50)=>({snapshotTime:iso(t),line,betsPct:bets,moneyPct:money});
function splitRows({now=clock,spread,total,final=false}={}) {
 spread=spread||[point(lock+120_000,-3),point(clock,-5,60,70)];total=total||[point(lock+120_000,150),point(clock,152,60,70)];
 const rows=[];
 for(const [market,h] of [['Spread',spread],['Total',total]])for(const primary of [true,false]) {
  const history=h.map(p=>primary?p:{...p,line:market==='Spread'?-p.line:p.line,betsPct:p.betsPct==null?null:100-p.betsPct,moneyPct:p.moneyPct==null?null:100-p.moneyPct});
  const p=history.at(-1),selection=market==='Spread'?(primary?source.home_team:source.away_team):(primary?'Over':'Under');
  rows.push({...game,Market:market,Selection:selection,Side:market==='Total'?selection:'',Line:String(p.line),'Current Bets %':p.betsPct==null?'':String(p.betsPct),'Current Handle %':p.moneyPct==null?'':String(p.moneyPct),'Updated At':iso(now),'Frozen At':final?iso(now):'','Snapshot Status':final?'FINAL_PREGAME':'LIVE',Source:'ScoresAndOdds','Market Policy':'ncaam-scoresandodds-2026-11-01-v1','Details JSON':JSON.stringify({policy:'ncaam-scoresandodds-2026-11-01-v1',movementHistory:history})});
 }
 return rows;
}
function candidate({base=source,rows=splitRows(),now=clock,active=activation,capPolicy}={}) {
 const inputs=core.ncaamTrackingInputs(game,rows,now);const digest=store.ncaamTrackingDigest(core.ncaamTrackingFingerprint(base,inputs,capPolicy));
 return core.buildNcaamTrackedForecast(base,inputs,active,now,digest,capPolicy);
}
const close=(actual,expected,label)=>assert(Math.abs(actual-expected)<1e-8,`${label}: ${actual} != ${expected}`);

test('the revised Python baseline uses the same frozen market flow and qualifies through the flip rule',()=>{
 const base=require('./fixtures/ncaam-v21-native-forecast.json');
 const {ncaamPointProjection,ncaamPointGrade}=require('../lib/ncaamPointEdges.ts');
 const {conferenceHybridDecision}=require('../lib/ncaamConferenceHybrid.ts');
 const {hybridGradeCard,gradeWindow}=require('../lib/ncaamPublicGrades.ts');
 assert.ok(ncaamPointProjection(base));
 assert.equal(ncaamPointGrade(base,'Spread').grade,'B');
 assert.equal(ncaamPointGrade(base,'Total').grade,'B');
 const p=base.matchup_projection,reference=p.base_revision.reference;
 const old={...base,recordId:base.gameId+'|'+reference.model_version+'|early|fixture',modelVersion:reference.model_version,
   projection_engine:reference.model_version,matchup_projection:reference,fair_home_spread:-reference.margin,total:reference.total};
 const day='2026-12-07',g={...game,Date:day,'Game ID':base.gameId,'Game Key':day+'|ncaam|'+base.gameId,
   'Game Time':base.tipoff,'Away Team ID':base.away_id,'Home Team ID':base.home_id,Completed:'FALSE'};
 const {earliestFinal,decision}=gradeWindow(g['Game Time']),quote=earliestFinal+15_000;
 const spread=-Math.ceil(p.margin+1),total=Math.ceil(p.total+1);
 const rows=splitRows({now:quote,final:true,spread:[point(quote-300_000,spread+2),point(quote,spread,60,70)],
   total:[point(quote-300_000,total-2),point(quote,total,60,70)]})
   .map(r=>({...r,...g,Source:'ScoresAndOdds','Snapshot Time ET':iso(quote),
     'Source URL':'https://www.scoresandodds.com/ncaab/consensus-picks?date='+day}));
 const inputs=core.ncaamTrackingInputs(g,rows,quote),hybrid=conferenceHybridDecision({gameId:base.gameId,tipoff:base.tipoff});
 const track=b=>core.buildNcaamTrackedForecast(b,inputs,activation,quote,
   core.ncaamTrackingDigest(core.ncaamTrackingFingerprint(b,inputs,'uncapped-v1',hybrid)),'uncapped-v1',false,false,hybrid);
 const current=track(base),previous=track(old);
 for(const market of ['spread','total']) assert.equal(current.market_tracking[market+'_adjustment'],previous.market_tracking[market+'_adjustment']);
 const card=hybridGradeCard(g,current,base,rows,activation,decision,iso(quote));
 assert.deepEqual(card?.markets.map(m=>m.grade),['A','A']);
 assert.equal(card.baselineId,base.recordId);
 close(card.markets[0].baselineEdge,p.margin+spread,'spread on the frozen line');
 close(card.markets[1].baselineEdge,p.total-total,'total on the frozen line');
 assert(core.validNcaamTrackingForecast(previous,old,activation,decision));
 const changed=structuredClone(base);
 changed.matchup_projection.base_revision.team_history.home[8]+=100;
 assert.equal(ncaamPointProjection(changed),null);
});

test('90 frozen Python examples match JavaScript features, multipliers and adjusted projections',()=>{
 assert.deepEqual(policy.NCAAM_MARKET_TRACKING,fixture.parameters);
 for(const c of fixture.cases){
  const f=flow.ncaamFlowFeatures(c.history,c.asOf,c.tipoff,c.market),a=flow.ncaamMarketAdjustment(c.baseline,f);
  assert.equal(f.status,c.expected.status,c.name);
  f.features.forEach((v,i)=>close(v,c.expected.features[i],`${c.name} feature ${i}`));
  f.intervals.forEach((v,i)=>close(v.split_strength_multiplier,c.expected.multipliers[i],`${c.name} multiplier ${i}`));
  close(a.adjustment,c.expected.adjustment,c.name);close(a.projection,c.expected.projection,c.name);
 }
});
test('paired observations change both scores once and explicitly defer all A/B grades',()=>{
 const original=JSON.stringify(source),f=candidate();
 assert.equal(JSON.stringify(source),original);
 assert.equal(f.modelVersion,policy.NCAAM_MARKET_TRACKING_MODEL);
 assert.equal(f.spread_grade,'Ungraded');assert.equal(f.total_grade,'Ungraded');assert.equal(f.official_pick_eligible,false);
 assert.equal(f.matchup_total,undefined);assert.equal(f.matchup_spread,undefined);
 close(f.home_score+f.away_score,f.total,'score total');close(f.home_score-f.away_score,-f.fair_home_spread,'score margin');
 assert.equal(f.market_tracking.baseline_forecast_record_id,source.recordId);
 assert(core.validNcaamTrackingForecast(f,source,activation,clock));
});
test('updated snapshots always use the original baseline and freeze the input history',()=>{
 const a=candidate();const rows=splitRows({now:clock+600_000,total:[point(lock+120_000,150),point(clock,152,60,70),point(clock+600_000,153,60,75)]});
 const b=candidate({rows,now:clock+600_000});
 assert.notEqual(a.recordId,b.recordId);assert.equal(b.market_tracking.baseline_total,source.total);
 assert.throws(()=>candidate({base:a}));
 const original=JSON.stringify(a.market_tracking.histories);rows[0].Line='99';assert.equal(JSON.stringify(a.market_tracking.histories),original);
});
test('timestamp-only refreshes are idempotent while a true reversal creates a distinct saved identity',()=>{
 const h=[point(lock+120_000,150),point(clock,152,60,70)];
 const one=core.ncaamTrackingInputs(game,splitRows({total:h}),clock);
 const two=core.ncaamTrackingInputs(game,splitRows({now:clock+300_000,total:h}),clock+300_000);
 assert.equal(store.ncaamTrackingDigest(core.ncaamTrackingFingerprint(source,one)),store.ncaamTrackingDigest(core.ncaamTrackingFingerprint(source,two)));
 const reversal=core.ncaamTrackingInputs(game,splitRows({now:clock+600_000,total:[...h,point(clock+300_000,150),point(clock+600_000,152,60,70)]}),clock+600_000);
 assert.notEqual(store.ncaamTrackingDigest(core.ncaamTrackingFingerprint(source,one)),store.ncaamTrackingDigest(core.ncaamTrackingFingerprint(source,reversal)));
});
test('missing split percentages remain unknown and pure line movement still counts',()=>{
 const h=[point(lock+120_000,150,null,null),point(clock,152,null,null)];
 const f=candidate({rows:splitRows({total:h})});
 assert.equal(f.market_tracking.total_adjustment,2);
 assert.equal(f.market_tracking.histories.Total.at(-1).moneyPct,null);
});
test('missing public splits can use saved same-provider line movements without mixing sources or inventing money',()=>{
 const old={...source,recordId:'earlier-quote',lockedAt:iso(lock-1000),market:{...source.market,as_of:iso(lock-2000),total:source.market.total-2,home_spread:source.market.home_spread+1}};
 const other={...old,recordId:'other-source',market:{...old.market,source:'Other',total:50}};
 const inputs=core.ncaamBaselineTrackingInputs(source,[old,other,source],clock);
 assert.equal(inputs.histories.Total.length,2);assert(inputs.histories.Total.every(p=>p.moneyPct===null && p.betsPct===null));
 const f=core.buildNcaamTrackedForecast(source,inputs,activation,clock,store.ncaamTrackingDigest(core.ncaamTrackingFingerprint(source,inputs)));
 assert.equal(f.market_tracking.total_adjustment,2);assert.equal(f.market_tracking.spread_adjustment,1);
 const single=core.ncaamBaselineTrackingInputs(source,[other,source],clock);assert.equal(single.histories.Total.length,1);
});
test('mismatched, future and post-tipoff observations cannot create a forward snapshot',()=>{
 for(const change of [rows=>rows.pop(),rows=>rows[0]['Home Team']='Other',rows=>rows[0]['Updated At']=iso(clock+1),rows=>rows[0].Line='99']){
  const rows=splitRows();change(rows);assert.throws(()=>candidate({rows}));
 }
 assert.equal(core.ncaamTrackingInputs(game,splitRows(),Date.parse(source.tipoff)),null);
 assert.throws(()=>candidate({now:Date.parse(source.tipoff)}));
});
test('a saved score or grading alteration fails the new forecast proof',()=>{
 const f=candidate();for(const change of [f=>f.total++,f=>f.market_tracking.baseline_margin++,f=>f.spread_grade='A',f=>f.market_tracking.parameters={...f.market_tracking.parameters,spread_cap:99}]){
  const altered=structuredClone(f);change(altered);assert.equal(core.validNcaamTrackingForecast(altered,source,activation,clock),false);
 }
});
test('previous A/B records keep their captured side and price while new snapshots remain outside the ledger',()=>{
 const before=records.ncaamModelPlays([source],[game],clock),f=candidate();assert(before.length>0);
 const afterBase=structuredClone(source);afterBase.recordId+='-after';afterBase.lockedAt=iso(clock+1);afterBase.legacy_grade_eligible=false;
 const oldView={...source,grading_status:'awaiting_market_tracking_grades',market_tracking_effective_at:activation.activatedAt,legacy_grade_eligible:true};
 assert.deepEqual(records.ncaamModelPlays([oldView,f,afterBase],[game],clock+1000),before);
 assert.equal(records.ncaamModelPlays([f],[game],clock).length,0);
});
test('readers choose captured updates and suppress post-activation baseline grades without mutating archives',()=>{
 const original=JSON.stringify(source),f=candidate();
 const post={...source,recordId:source.recordId+'-new',lockedAt:iso(clock+1)};
 const view=core.mergeNcaamTrackingForecasts([source,post],[f],activation,clock+1000);
 assert.equal(JSON.stringify(source),original);assert(view.some(x=>x.recordId===source.recordId));assert(view.some(x=>x.recordId===f.recordId));assert(!view.some(x=>x.recordId===post.recordId));
 const noUpdate=core.mergeNcaamTrackingForecasts([post],[],activation,clock+1000)[0];assert.equal(noUpdate.legacy_grade_eligible,false);assert(policy.ncaamTrackingGradesPending(noUpdate));
 const notActivated=core.mergeNcaamTrackingForecasts([source],[],null,clock);assert.strictEqual(notActivated[0],source);
});
test('pending grading cannot cast a model vote even when the numerical edge is large',()=>{
 const f=candidate(),play={market:'Total',side:'Over',line:100,gameTime:source.tipoff,awayTeam:source.away_team,homeTeam:source.home_team,odds:'-110'};
 const vote=trends.ncaamModelFor(play,[f],clock);assert.equal(vote.active,false);assert.equal(vote.context.grade,'Ungraded');assert(vote.edge>0);
});

test('collector activation and every material update are insert-only; duplicate ticks and final/in-game revisions do not rewrite captures',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ncaam-tracking-')),file=path.join(dir,'store.sqlite');
 const python=process.env.CODEX_PRIMARY_RUNTIME_PYTHON||'python3';
 const invoke=(mode,input)=>JSON.parse(child.execFileSync(python,['-c',`
import sys,json,sqlite3
conn=sqlite3.connect(sys.argv[1]);conn.row_factory=sqlite3.Row
mode=sys.argv[2];payload=json.load(sys.stdin)
conn.execute('CREATE TABLE IF NOT EXISTS dataset_rows (sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,source_hash TEXT,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index))')
conn.execute('CREATE TABLE IF NOT EXISTS dataset_manifest (sport TEXT,dataset TEXT,source_workbook TEXT,source_worksheet TEXT,headers_json TEXT,row_count INTEGER,imported_at TEXT,source_kind TEXT,PRIMARY KEY(sport,dataset))')
if mode=='write':
 conn.execute('BEGIN IMMEDIATE')
 for sql in payload:conn.execute(sql)
 conn.commit();print('null')
elif mode=='query':
 print(json.dumps([[dict(row) for row in conn.execute(sql)] for sql in payload]))
else:
 rows=conn.execute('SELECT payload_json FROM dataset_rows WHERE sport=? AND dataset=? AND date_key IN ('+','.join('?' for _ in payload[2])+')',[payload[0],payload[1],*payload[2]])
 print(json.dumps([json.loads(r[0]) for r in rows]))
`,file,mode],{input:JSON.stringify(input),encoding:'utf8'}));
 const old={read:db.readTursoDatasetByDateKeys,sql:db.runTursoSql,write:db.runTursoAtomicSql,invalidate:db.invalidateTursoDatasetReadCache};let invalidated=0;
 db.readTursoDatasetByDateKeys=async(...args)=>invoke('read',args);db.runTursoSql=async statements=>invoke('query',statements);db.runTursoAtomicSql=async statements=>invoke('write',statements);db.invalidateTursoDatasetReadCache=()=>invalidated++;
 const row=f=>({Date:game.Date,'Game Key':game['Game Key'],Market:'Forecast',Selection:f.recordId,'Updated At':f.lockedAt,'Details JSON':JSON.stringify(f)});
 const replaceSplits=async rows=>{
  await db.runTursoAtomicSql([`DELETE FROM dataset_rows WHERE dataset='weekly_market_trends'`]);
  await store.appendNcaamTrackingRows('weekly_market_trends',rows);
 };
 try{
  await store.appendNcaamTrackingRows('ncaam_model_forecasts',[row(source)]);
  await replaceSplits(splitRows());
  const first=await store.refreshNcaamMarketTracking(game.Date,[game],clock);assert.equal(first.captured,1);assert.deepEqual(first.errors,[]);
  const activated=await store.readNcaamTrackingActivation();assert.equal(activated.activatedAt,iso(clock));
  const original=await db.readTursoDatasetByDateKeys('NCAAM',policy.NCAAM_TRACKING_FORECAST_TAB,[game.Date]);assert.equal(original.length,1);
  await replaceSplits(splitRows({now:clock+300_000}));
  const duplicate=await store.refreshNcaamMarketTracking(game.Date,[game],clock+300_000);assert.equal(duplicate.captured,0);
  const t=clock+600_000;
  await replaceSplits(splitRows({now:t,total:[point(lock+120_000,150),point(clock,152,60,70),point(t,153,60,75)]}));
  const changed=await store.refreshNcaamMarketTracking(game.Date,[game],t);assert.equal(changed.captured,1);
  await replaceSplits([]);
  const stale=await store.refreshNcaamMarketTracking(game.Date,[game],clock+2*3600_000);
  assert.equal(stale.captured,0);assert.equal(stale.waitingForFreshMarket,1);assert.deepEqual(stale.errors,[],'old backup quotes wait without failing the source refresh');
  const finalTime=Date.parse(source.tipoff)-15*60_000;
  await replaceSplits(splitRows({now:finalTime,final:true}));
  const final=await store.refreshNcaamMarketTracking(game.Date,[game],finalTime);assert.equal(final.captured,1);
  await replaceSplits(splitRows({now:finalTime+300_000,final:true}));
  assert.equal((await store.refreshNcaamMarketTracking(game.Date,[game],finalTime+300_000)).captured,0);
  assert.equal((await store.refreshNcaamMarketTracking(game.Date,[game],Date.parse(source.tipoff)+1)).captured,0);
  const captures=await db.readTursoDatasetByDateKeys('NCAAM',policy.NCAAM_TRACKING_FORECAST_TAB,[game.Date]);assert.equal(captures.length,3);
  assert.equal((await store.readNcaamTrackingLatestRows(game.Date)).length,1,'ordinary reads keep one latest update while the full audit history remains saved');
  assert.equal(captures[0]['Details JSON'],original[0]['Details JSON']);
  const reused={...original[0],'Details JSON':'changed'};await store.appendNcaamTrackingRows(policy.NCAAM_TRACKING_FORECAST_TAB,[reused]);
  assert.equal((await db.readTursoDatasetByDateKeys('NCAAM',policy.NCAAM_TRACKING_FORECAST_TAB,[game.Date]))[0]['Details JSON'],original[0]['Details JSON']);
  assert.equal((await store.readNcaamTrackingActivation()).activatedAt,iso(clock));assert(invalidated>0);
 }finally{db.readTursoDatasetByDateKeys=old.read;db.runTursoSql=old.sql;db.runTursoAtomicSql=old.write;db.invalidateTursoDatasetReadCache=old.invalidate;fs.rmSync(dir,{recursive:true,force:true});}
});

test('NCAAM saves a same-input capped comparator only for uncapped rows and replays historical and rollback rows',()=>{
 const rows=splitRows({spread:[point(lock+120_000,-3,null,null),point(clock,-11,null,null)],total:[point(lock+120_000,150,null,null),point(clock,159,null,null)]});
 const a=candidate({rows}), b=candidate({rows,capPolicy:'uncapped-v1'}),r=candidate({rows,capPolicy:'rollback-capped-v1'});
 assert.deepEqual([a.market_tracking.spread_adjustment,a.market_tracking.total_adjustment],[4,6]);
 assert.deepEqual([b.market_tracking.spread_adjustment,b.market_tracking.total_adjustment],[8,9]);
 assert.deepEqual([r.market_tracking.spread_adjustment,r.market_tracking.total_adjustment],[4,6]);
 assert.deepEqual(b.market_tracking.capped_comparator,{spread_adjustment:4,total_adjustment:6,projected_home_margin:-a.fair_home_spread,projected_total:a.total});
 assert.equal(new Set([a.recordId,b.recordId,r.recordId]).size,3);
 for(const f of [a,b,r])assert(core.validNcaamTrackingForecast(f,source,activation,clock));
 const corrupt=structuredClone(b);corrupt.market_tracking.capped_comparator.projected_total++;
 assert.equal(core.validNcaamTrackingForecast(corrupt,source,activation,clock),false);
 assert.equal(b.spread_grade,'Ungraded');assert.equal(b.official_pick_eligible,false);
});

test('forward total model reuses sizing, retains the original shadow and renders the saved total exactly once',()=>{
 const inputs=core.ncaamTrackingInputs(game,splitRows(),clock);
 const boundary=Date.parse(policy.NCAAM_REVERSED_TOTAL_FROM);
 const shifted=(object,offset)=>JSON.parse(JSON.stringify(object),(_,v)=>
   typeof v==='string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v)) ? iso(Date.parse(v)+offset) : v);
 const base=shifted(source,boundary-clock), paired=shifted(inputs,boundary-clock);
 base.matchup_projection.market_models.spread.calibration.parameters=structuredClone(source.matchup_projection.market_models.spread.calibration.parameters);
 const build=(reverse,obs=paired)=>core.buildNcaamTrackedForecast(base,obs,activation,boundary,'a'.repeat(64),'uncapped-v1',reverse);
 const old=build(false),next=build(true),shadow=next.market_tracking.original_total_shadow;
 assert.equal(next.modelVersion,policy.NCAAM_REVERSED_TOTAL_MODEL);
 assert.equal(shadow.projection,old.total);assert.equal(shadow.adjustment,old.market_tracking.total_adjustment);
 assert.equal(next.total,base.total-2*shadow.adjustment);assert.equal(next.fair_home_spread,old.fair_home_spread);
 assert.equal(next.market.total,shadow.line);assert.deepEqual(next.market_tracking.histories,old.market_tracking.histories);
 assert(core.validNcaamTrackingForecast(next,base,activation,boundary));assert(core.validNcaamTrackingForecast(old,base,activation,boundary));
 assert(!core.validNcaamTrackingForecast({...next,market_tracking:{...next.market_tracking,original_total_shadow:null}},base,activation,boundary));
 const view=require('../lib/ncaamTotalDisplay.ts').ncaamReversedTotalView(next);
 assert.equal(view.total,next.total);assert.equal(view.pick,next.total_pick);assert.equal(view.homeScore,next.home_score);
 assert.throws(()=>build(true,shifted(paired,-1)),/predates/);
 assert.throws(()=>build(true,{...paired,source:'unverified'}),/source/);
 const extreme=structuredClone(paired);extreme.histories.Total.at(-1).line+=500;
 assert.throws(()=>build(true,extreme),/positive/);
 const switchBefore=process.env.NCAAM_TOTAL_REVERSAL_DISABLED;
 try {
   delete process.env.NCAAM_TOTAL_REVERSAL_DISABLED;
   assert.equal(store.reversedTotalForNewCapture(boundary-1),false);
   assert.equal(store.reversedTotalForNewCapture(boundary),true);
   process.env.NCAAM_TOTAL_REVERSAL_DISABLED='1';
   assert.equal(store.reversedTotalForNewCapture(boundary),false);
   assert(core.validNcaamTrackingForecast(next,base,activation,boundary));
 } finally {
   if(switchBefore===undefined) delete process.env.NCAAM_TOTAL_REVERSAL_DISABLED;
   else process.env.NCAAM_TOTAL_REVERSAL_DISABLED=switchBefore;
 }
 const flat=structuredClone(paired);flat.histories.Total=flat.histories.Total.slice(-1);
 assert.equal(build(true,flat).total,base.total);
});

test('v0.19 inverts only the sized spread and retains frozen v0.18 totals and both same-line shadows',()=>{
 const at=Date.parse(policy.NCAAM_REVERSED_SPREAD_FROM);
 const shift=(obj,ms)=>JSON.parse(JSON.stringify(obj),(_,v)=>typeof v==='string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v)) ? iso(Date.parse(v)+ms) : v);
 const base=shift(source,at-clock);
 base.matchup_projection.market_models.spread.calibration.parameters=source.matchup_projection.market_models.spread.calibration.parameters;
 const obs=shift(core.ncaamTrackingInputs(game,splitRows(),clock),at-clock);
 for(const cap of ['uncapped-v1','rollback-capped-v1']) {
  const build=(forward,input=obs)=>core.buildNcaamTrackedForecast(base,input,activation,at,'b'.repeat(64),cap,true,forward);
  const old=build(false),next=build(true),shadow=next.market_tracking.original_spread_shadow;
  assert.equal(next.modelVersion,policy.NCAAM_REVERSED_SPREAD_MODEL);
  assert.equal(next.total,old.total);assert.deepEqual(next.market_tracking.original_total_shadow,old.market_tracking.original_total_shadow);
  assert.deepEqual(next.market_tracking.capped_comparator,old.market_tracking.capped_comparator);
  assert.equal(shadow.projection,-old.fair_home_spread);assert.equal(shadow.home_line,old.market.home_spread);
  assert.equal(next.market_tracking.spread_adjustment,-2*shadow.adjustment);
  close(-next.fair_home_spread,next.market_tracking.baseline_margin-2*shadow.adjustment,'new margin');
  close(next.home_score-next.away_score,-next.fair_home_spread,'score margin');
  close(next.home_score+next.away_score,old.total,'score sum');
  assert.equal(shadow.applied_side,Math.sign(next.home_spread_edge));
  assert(core.validNcaamTrackingForecast(next,base,activation,at));
  assert(core.validNcaamTrackingForecast(old,base,activation,at));
  const corrupt=structuredClone(next);corrupt.market_tracking.original_spread_shadow.projection++;
  assert(!core.validNcaamTrackingForecast(corrupt,base,activation,at));
  assert.throws(()=>build(true,shift(obs,-1)),/not active/);
  const flat=structuredClone(obs);flat.histories.Spread=flat.histories.Spread.slice(-1);
  assert.equal(build(true,flat).market_tracking.spread_adjustment,0);
 }
 const prior=process.env.NCAAM_SPREAD_REVERSAL_DISABLED;
 try {
  delete process.env.NCAAM_SPREAD_REVERSAL_DISABLED;
  assert.equal(store.reversedSpreadForNewCapture(at-1),false);assert.equal(store.reversedSpreadForNewCapture(at),true);
  process.env.NCAAM_SPREAD_REVERSAL_DISABLED='1';assert.equal(store.reversedSpreadForNewCapture(at),false);assert.equal(store.reversedTotalForNewCapture(at),true);
 } finally { if(prior===undefined) delete process.env.NCAAM_SPREAD_REVERSAL_DISABLED; else process.env.NCAAM_SPREAD_REVERSAL_DISABLED=prior; }
});

test("NCAAM conference hybrid is prospective, uses canonical sizing once, and survives the public Projections display",()=>{
 const hy=require("../lib/ncaamConferenceHybrid.ts");
 const display=require("../lib/ncaamTotalDisplay.ts");
 const completed=require("../lib/completedProjectionDisplay.ts");
 const arrows=require("../lib/ncaamProjectionAdjustments.ts");
 const offset=16*86400_000;
 const shift=obj=>JSON.parse(JSON.stringify(obj),(_,v)=>typeof v==='string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v)) ? iso(Date.parse(v)+offset) : v);
 const base=shift(source), active=shift(activation), day=iso(Date.parse(base.tipoff)).slice(0,10);
 base.matchup_projection.market_models.spread.calibration.parameters=structuredClone(source.matchup_projection.market_models.spread.calibration.parameters);
 const newGame={...shift(game),Date:day,"Away Team ID":"66","Home Team ID":"150"};
 const publish=clock+offset, inputs=core.ncaamTrackingInputs(newGame,shift(splitRows()),publish);
 const evidence={providerDate:day,season:2027,gameId:base.gameId,tipoff:base.tipoff,awayTeamId:"66",homeTeamId:"150",awayConferenceId:"10",homeConferenceId:"18"};
 const digest=decision=>store.ncaamTrackingDigest(core.ncaamTrackingFingerprint(base,inputs,"uncapped-v1",decision));
 const old=core.buildNcaamTrackedForecast(base,inputs,active,publish,digest(), "uncapped-v1",true,true);
 const utc=Date.parse(hy.NCAAM_CONFERENCE_HYBRID_FROM);
 assert.equal(hy.conferenceHybridActive("2026-11-30T04:59:59Z",utc),false);
 assert.equal(hy.conferenceHybridActive(base.tipoff,utc-1),false);
 assert.equal(hy.conferenceHybridActive(base.tipoff,utc),true);
 assert.equal(hy.conferenceHybridActive(base.tipoff,Date.parse(base.tipoff)),false);
 for (const [caseEvidence,scale,reason] of [[evidence,-2,"both_outside_big_five"],
   ...["2","4","7","8","23"].map(id=>[{...evidence,homeConferenceId:id},2,"big_five_present"]),
   [{...evidence,homeConferenceId:null},2,"unknown_or_ambiguous"],
   [{...evidence,homeConferenceId:undefined},2,"unknown_or_ambiguous"],
   [{...evidence,season:2026},2,"unknown_or_ambiguous"],
   [{...evidence,gameId:"bad"},2,"unknown_or_ambiguous"],
   [null,2,"unknown_or_ambiguous"]]) {
   const decision=hy.conferenceHybridDecision(base,caseEvidence);
   assert.equal(decision.reason,reason);
   assert.equal(decision.multiplier,scale);
   const f=core.buildNcaamTrackedForecast(base,inputs,active,publish,digest(decision),"uncapped-v1",false,false,decision);
   const t=f.market_tracking;
   assert.equal(f.modelVersion,hy.NCAAM_CONFERENCE_HYBRID_MODEL);
   assert.equal(f.official_pick_eligible,false);
   assert.equal(t.original_spread_shadow.adjustment,old.market_tracking.original_spread_shadow.adjustment);
   assert.equal(t.original_total_shadow.adjustment,old.market_tracking.original_total_shadow.adjustment);
   assert.notEqual(t.original_total_shadow.adjustment,0);
   assert.notEqual(t.original_spread_shadow.adjustment,0);
   close(t.spread_adjustment,scale*t.original_spread_shadow.adjustment,"same-input spread");
   close(t.total_adjustment,scale*t.original_total_shadow.adjustment,"same-input total");
   close(f.home_score-f.away_score,t.baseline_margin+t.spread_adjustment,"display margin");
   close(f.home_score+f.away_score,t.baseline_total+t.total_adjustment,"display total");
   for (const [name,n] of [["flipped_x2",-2],["normal_x2",2]]) {
     close(t.conference_hybrid_comparators[name].spread_adjustment,n*t.original_spread_shadow.adjustment,"spread comparator");
     close(t.conference_hybrid_comparators[name].total_adjustment,n*t.original_total_shadow.adjustment,"total comparator");
   }
   assert.equal(display.ncaamNormalDisplay(f,newGame).forecast,f);
   assert.equal(display.ncaamReversedTotalView(f),null);
   assert.equal(completed.completedBasketballProjection([f,old],newGame,"NCAAM").saved,f);
   assert.equal(arrows.ncaamProjectionAdjustments(f).total,t.total_adjustment);
   assert.equal(core.validNcaamTrackingForecast(f,base,active,publish),true);
   const wrong=structuredClone(f);wrong.market_tracking.conference_hybrid_comparators.normal_x2.total++;
   assert.equal(core.validNcaamTrackingForecast(wrong,base,active,publish),false);
 }
 assert.equal(old.modelVersion,policy.NCAAM_REVERSED_SPREAD_MODEL);
 assert.equal(core.validNcaamTrackingForecast(old,base,active,publish),true);
});

test('the tracker publishes a committed final and exact quartet through the pregame cutoff',async()=>{
 const {DatabaseSync}=require('node:sqlite'), sqlite=new DatabaseSync(':memory:');
 const {hybridGradeCard,gradeWindow}=require('../lib/ncaamPublicGrades.ts');
 const {readPublicHybridGrades}=require('../lib/ncaamPublicGradeStore.ts');
 const {archiveNcaamFinalMarkets}=require('../lib/ncaamMarketStore.ts');
 const offset=17*86400_000, shift=obj=>JSON.parse(JSON.stringify(obj),(_,v)=>typeof v==='string' && /^\d{4}-\d\d-\d\dT/.test(v) && Number.isFinite(Date.parse(v)) ? iso(Date.parse(v)+offset) : v);
 const base=shift(source), day=base.tipoff.slice(0,10);
 base.matchup_projection.market_models.spread.calibration.parameters=structuredClone(source.matchup_projection.market_models.spread.calibration.parameters);
 const g={...shift(game),Date:day,'Game Key':day+'|ncaam|'+source.gameId,'Game Time':base.tipoff.replace('.000Z','Z'),'Away Team ID':'66','Home Team ID':'150',Season:'2027',Completed:'FALSE'};
 const {earliestFinal,decision,deadline}=gradeWindow(g['Game Time']),quote=earliestFinal+15_000;
 assert.equal(decision,Date.parse(base.tipoff)-15*60_000);
 assert.equal(deadline,Date.parse(base.tipoff)-7*60_000);
 const sides=splitRows({now:quote,final:true,spread:[point(quote-300_000,-4),point(quote,-6,60,70)],total:[point(quote-300_000,162),point(quote,164,60,70)]})
  .map(r=>({...r,...g,Source:'ScoresAndOdds','Snapshot Time ET':iso(quote),'Source URL':'https://www.scoresandodds.com/ncaab/consensus-picks?date='+day}));
 const old={read:db.readTursoDatasetByDateKeys,sql:db.runTursoSql,write:db.runTursoAtomicSql,now:Date.now,env:process.env.VERCEL_ENV};
 let current=quote, dbNow=quote;
 sqlite.exec('CREATE TABLE dataset_rows(sport,dataset,row_index INTEGER,payload_json,source_hash,date_key,game_key,game,market,selection,result,snapshot_time,imported_at,PRIMARY KEY(sport,dataset,row_index));CREATE TABLE dataset_manifest(sport,dataset,source_workbook,source_worksheet,headers_json,row_count,imported_at,source_kind,PRIMARY KEY(sport,dataset));');
 sqlite.function('strftime',{varargs:true},()=>iso(dbNow));
 Date.now=()=>current;
 process.env.VERCEL_ENV='production';
 db.runTursoSql=async sql=>sql.map(s=>sqlite.prepare(s).all());
 db.runTursoAtomicSql=async sql=>{sqlite.exec('BEGIN IMMEDIATE');try{for(const s of sql)sqlite.exec(s);sqlite.exec('COMMIT');}catch(e){sqlite.exec('ROLLBACK');throw e;}};
 db.readTursoDatasetByDateKeys=async(s,d,dates)=>sqlite.prepare('SELECT payload_json FROM dataset_rows WHERE sport=? AND dataset=? AND date_key=?').all(s,d,dates[0]).map(r=>JSON.parse(r.payload_json));
 const read=()=>readPublicHybridGrades(day,[g]), refresh=()=>store.refreshNcaamMarketTracking(day,[g],current);
 const clearGrades=()=>sqlite.exec("DELETE FROM dataset_rows WHERE dataset='ncaam_public_flip_grades_v2' AND market IN ('Sealed','Published')");
 try{
  // The interrupted tick has committed its weekly freeze, but no archive.
  const weekly=sides.map(({['Snapshot Time ET']:unused,...row})=>row);
  for(const [d,rows] of [['schedule',[g]],['weekly_market_trends',weekly],['ncaam_model_forecasts',[{...g,Market:'Forecast',Selection:base.recordId,'Updated At':base.lockedAt,'Details JSON':JSON.stringify(base)}]]])
    await store.appendNcaamTrackingRows(d,rows);
  assert.equal((await refresh()).captured,1);
  assert.deepEqual(await read(),[]);
  const f=JSON.parse((await store.readNcaamTrackingLatestRows(day))[0]['Details JSON']);
  const activation=await store.readNcaamTrackingActivation();
  const card=(forecast=f,rows=sides,game=g,now=decision)=>hybridGradeCard(game,forecast,base,rows,activation,now,iso(quote));
  const pending=require('../lib/pendingBasketballGrades.ts').pendingBasketballGrades;
  const liveSides=sides.map(r=>({...r,'Frozen At':'','Snapshot Status':'LIVE'}));
  const liveInputs=core.ncaamTrackingInputs(g,liveSides,quote),hybrid=f.market_tracking.conference_hybrid;
  const live=core.buildNcaamTrackedForecast(base,liveInputs,activation,quote,
    core.ncaamTrackingDigest(core.ncaamTrackingFingerprint(base,liveInputs,'uncapped-v1',hybrid)),'uncapped-v1',false,false,hybrid);
  const preview=(fs=[live],quartet=liveSides,now=quote,publicCards=[])=>pending('NCAAM',day,[g],quartet,fs,[base],publicCards,now,iso(quote-3600000));
  assert.deepEqual(preview()[0].markets.map(m=>m.edge),[live.home_spread_edge,live.total_edge]);
  assert(preview([live],liveSides.map(r=>({...r,'Updated At':iso(quote+60000)})),quote+60000).length);
  assert.deepEqual(preview([live],liveSides.slice(1)),[]);
  assert.deepEqual(preview([base]),[]);
  assert.deepEqual(preview([live],liveSides.map(r=>({...r,'Source URL':'other'}))),[]);
  assert.deepEqual(preview([live],liveSides,deadline+1),[]);
  assert.deepEqual(preview([live],liveSides,quote,[{gameId:g['Game ID']}]),[]);
  // A missed collector tick changes the display label, not the checked decision.
  const earlyAt=quote-30*60_000, earlySides=splitRows({now:earlyAt,
    spread:[point(earlyAt-300_000,-4),point(earlyAt,-6,60,70)],
    total:[point(earlyAt-300_000,162),point(earlyAt,164,60,70)]})
    .map(r=>({...r,...g,Source:'ScoresAndOdds','Source URL':liveSides[0]['Source URL']}));
  const earlyInputs=core.ncaamTrackingInputs(g,earlySides,earlyAt);
  const early=core.buildNcaamTrackedForecast(base,earlyInputs,{...activation,activatedAt:iso(earlyAt-60_000)},earlyAt,
    core.ncaamTrackingDigest(core.ncaamTrackingFingerprint(base,earlyInputs,'uncapped-v1',hybrid)),'uncapped-v1',false,false,hybrid);
  const fresh=preview([early],earlySides,earlyAt)[0], gap=earlyAt+12*60_000;
  assert.equal(fresh.expiresAt,earlyAt+10*60_000);
  assert.equal(fresh.displayUntil,deadline);
  assert.deepEqual(preview([early],earlySides,gap),[fresh],'keeps original line, check time and markets through the gap');
  assert.deepEqual(preview([early],earlySides,gap,[{gameId:g['Game ID']}]),[],'published final supersedes receipt');
  assert.deepEqual(preview([early],earlySides,deadline),[],'missed final window closes pending display');
  assert.deepEqual(preview([early],earlySides,Date.parse(base.tipoff)),[]);
  assert.deepEqual(preview([early],earlySides.slice(1),gap),[],'a successful incomplete quartet cannot revive an old selection');
  assert.deepEqual(preview([early],earlySides.map((r,i)=>i?r:{...r,Line:'-7'}),gap),[]);
  const expected=card();assert.ok(expected);assert.deepEqual(expected.markets.map(m=>m.grade),['A','A']);
  assert(f.market_tracking.baseline_margin+f.market.home_spread<0 && f.home_spread_edge>0);
  assert(f.market_tracking.baseline_total-f.market.total<0 && f.total_edge>0);
  for(const rows of [sides.slice(1),[...sides,sides[0]],sides.map((r,i)=>i?r:{...r,'Updated At':iso(quote+1)}),
   sides.map((r,i)=>i?r:{...r,Line:'99'}),sides.map((r,i)=>i===1?{...r,Line:String(Number(r.Line)+1e-9)}:r),sides.map(r=>({...r,Source:'ESPN'})),sides.map(r=>({...r,'Snapshot Status':'LIVE'}))])
    assert.equal(card(f,rows),null);
  for(const bad of [{...f,modelVersion:policy.NCAAM_REVERSED_SPREAD_MODEL},{...f,home_spread_edge:f.home_spread_edge+1},
    {...f,market_tracking:{...f.market_tracking,final_pregame:false}},{...f,lockedAt:iso(decision+1)}]) assert.equal(card(bad),null);
  assert.equal(card(f,sides,{...g,'Game Time':iso(Date.parse(g['Game Time'])+1000)}),null);
  assert.equal(card(f,sides,{...g,Status:'STATUS_IN_PROGRESS'}),null);
  assert.equal(card(f,sides,g,deadline+1),null);
  current=dbNow=decision-1;await refresh();assert.deepEqual(await read(),[]);
  current=dbNow=decision;
  await refresh();assert.deepEqual(await read(),[],'the weekly freeze alone is not a grade receipt');
  dbNow=deadline+1;
  await archiveNcaamFinalMarkets(day,[g],current);
  assert.deepEqual(await db.readTursoDatasetByDateKeys('NCAAM','public_split_snapshots',[day]),[],'late database archive refused');
  current=dbNow=decision+500;
  await archiveNcaamFinalMarkets(day,[g],current);
  const archived=await db.readTursoDatasetByDateKeys('NCAAM','public_split_snapshots',[day]);
  assert.equal(archived.length,4);
  assert.deepEqual(archived,sides);
  await archiveNcaamFinalMarkets(day,[g],current);
  assert.deepEqual(await db.readTursoDatasetByDateKeys('NCAAM','public_split_snapshots',[day]),archived);
  await refresh();await refresh();
  const published=await read();assert.equal(published.length,1);assert.deepEqual(published[0],{...expected,publishedAt:iso(current)});
  const records = require('../lib/ncaamPublicGradeStore.ts').readFlipRecords;
  assert.deepEqual((await records(day)).map(m=>m.result),['Pending','Pending']);
  const completed={...g,Status:'STATUS_FINAL',Completed:'TRUE','Result Updated':iso(deadline+3*3600000),'Home Score':'85','Away Score':'79'};
  current=deadline+4*3600000;
  sqlite.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='schedule'").run(JSON.stringify(completed));
  assert.deepEqual((await records(day)).map(m=>m.result),['P','P']);
  sqlite.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='schedule'").run(JSON.stringify(g));
  clearGrades();
  sqlite.prepare('DELETE FROM dataset_rows WHERE dataset=?').run(policy.NCAAM_TRACKING_FORECAST_TAB);
  current=dbNow=decision+11_946;
  assert.equal((await refresh()).captured,1);
  const recovered=await read();
  assert.equal(recovered.length,1,'a final first saved just after T−15 publishes on the same tick');
  assert.equal(recovered[0].quoteAt,iso(quote));
  assert.equal(recovered[0].lockedAt,iso(current));
  assert.equal(recovered[0].publishedAt,iso(current));
  assert.deepEqual(recovered[0].markets,expected.markets);
  await refresh();assert.deepEqual(await read(),recovered);

  clearGrades();
  current=dbNow=deadline;
  await refresh();assert.equal((await read())[0]?.publishedAt,iso(deadline));
  clearGrades();
  current=deadline;dbNow=deadline+1;
  await refresh();assert.deepEqual(await read(),[],'the database blocks both writes after the cutoff');
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM dataset_rows WHERE market='Sealed'").get().count,0);
  current=dbNow=Date.parse(base.tipoff);
  await refresh();assert.deepEqual(await read(),[]);
  assert.equal(f.spread_grade,'Ungraded');assert.equal(f.official_pick_eligible,false);
 }finally{
  db.readTursoDatasetByDateKeys=old.read;db.runTursoSql=old.sql;db.runTursoAtomicSql=old.write;Date.now=old.now;
  if(old.env===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=old.env;
  sqlite.close();
 }
});

test('slow latest-snapshot read retries with metadata and bounded payload batches without changing the exact selected rows', async () => {
 const {DatabaseSync}=require('node:sqlite');
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,date_key TEXT,game_key TEXT,snapshot_time TEXT,PRIMARY KEY(sport,dataset,row_index)); CREATE INDEX idx_dataset_rows_date ON dataset_rows(sport,dataset,date_key)');
 const put=sqlite.prepare('INSERT INTO dataset_rows VALUES(?,?,?,?,?,?,?)');
 const day='2026-12-20', tab=policy.NCAAM_TRACKING_FORECAST_TAB;
 let row=0;
 const insert=(sport,dataset,date,key,time,body)=>put.run(sport,dataset,++row,body,date,key,time);
 // Reverse game order, same timestamp ties, and a later row index that
 // is older rather than newer. Exact Details JSON bytes must survive.
 for(let i=30;i>=1;i--){
  const key='game-'+String(i).padStart(2,'0');
  const raw=JSON.stringify({'Details JSON':'{ "game": '+i+', "home_score": 0.0, "team": "\\u00e9" }'});
  insert('NCAAM',tab,day,key,'2026-12-20T10:00:00Z','{"old":true}');
  insert('NCAAM',tab,day,key,'2026-12-20T11:00:00Z','{"earlierTie":true}');
  insert('NCAAM',tab,day,key,'2026-12-20T11:00:00Z',raw);
  insert('NCAAM',tab,day,key,'2026-12-20T09:00:00Z','{"wrongLaterIndex":true}');
 }
 insert('NCAAM',tab,'2026-12-21','game-01','2026-12-21T09:00:00Z','{"wrongDate":true}');
 insert('NBA',tab,day,'game-01','2026-12-20T20:00:00Z','{"wrongSport":true}');
 insert('NCAAM','other',day,'game-01','2026-12-20T20:00:00Z','{"wrongDataset":true}');
 const original=db.runTursoSql, calls=[];
 const dbRead=sql=>sql.map(q=>sqlite.prepare(q).all().map(r=>Object.fromEntries(Object.entries(r).map(([key,value])=>[key,String(value)]))));
 db.runTursoSql=async (sql,signal)=>{
  calls.push({sql:sql[0],signal});
  assert.ok(signal instanceof AbortSignal);
  return dbRead(sql);
 };
 try{
  const normal=await store.readNcaamTrackingLatestRows(day);
  assert.equal(normal.length,30);
  assert.ok(normal.every(r=>r['Details JSON'].includes('0.0')));
  assert.ok(normal.every(r=>r['Details JSON'].includes('\\u00e9')));
  calls.length=0;
  let insertedAfterFreeze=false;
  db.runTursoSql=async (sql,signal)=>{
   calls.push({sql:sql[0],signal});
   if(calls.length===1) throw new DOMException('initial request stalled','TimeoutError');
   const result=dbRead(sql);
   if(calls.length===2){
    // A fresh capture arriving between the metadata and payload reads
    // must not silently replace the chosen immutable receipt.
    insert('NCAAM',tab,day,'game-01','2026-12-20T12:00:00Z','{"newAfterFreeze":true}');
    insertedAfterFreeze=true;
   }
   return result;
  };
  const recovered=await store.readNcaamTrackingLatestRows(day);
  assert.equal(insertedAfterFreeze,true);
  assert.deepEqual(recovered,normal);
  assert.equal(calls.length,5);
  assert.match(calls[1].sql,/INDEXED BY idx_dataset_rows_date/);
  assert.doesNotMatch(calls[1].sql,/payload_json/);
  for(const call of calls.slice(2)){
   assert.match(call.sql,/row_index IN \(/);
   assert.match(call.sql,/date_key='2026-12-20'/);
   assert.equal(call.signal,calls[2].signal,'all payload batches use a single deadline');
   assert.ok(call.sql.match(/row_index IN \(([^)]+)\)/)[1].split(',').length<=12);
  }
 }finally{db.runTursoSql=original;sqlite.close();}
});

test('latest-snapshot retry fails closed when a selected immutable payload is missing or duplicated',async()=>{
 const original=db.runTursoSql;
 try{
  for(const payloads of [[{row_index:'3',payload_json:'{}'}],[
    {row_index:'3',payload_json:'{}'},{row_index:'3',payload_json:'{}'}
  ]]){
   let attempts=0;
   db.runTursoSql=async ()=>{
    attempts++;
    if(attempts===1) throw new DOMException('initial request stalled','TimeoutError');
    if(attempts===2) return [[{row_index:'3'},{row_index:'9'}]];
    return [payloads];
   };
   await assert.rejects(store.readNcaamTrackingLatestRows('2026-12-20'),/Incomplete NCAAM tracking retry/);
   assert.equal(attempts,3);
  }
 }finally{db.runTursoSql=original;}
});

test('latest-snapshot read never treats repeated timeout or invalid data as an empty archive', async () => {
 const original=db.runTursoSql;
 let attempts=0;
 try{
  db.runTursoSql=async ()=>{attempts++;throw new DOMException('request stalled','TimeoutError');};
  await assert.rejects(store.readNcaamTrackingLatestRows('2026-12-20'),{name:'TimeoutError'});
  assert.equal(attempts,2);
  attempts=0;
  db.runTursoSql=async ()=>{attempts++;return [[{payload_json:'{invalid'}]];};
  await assert.rejects(store.readNcaamTrackingLatestRows('2026-12-20'),SyntaxError);
  assert.equal(attempts,1);
 }finally{db.runTursoSql=original;}
});

test('collector reads only active game keys and retries only the imminent group without touching later games', async () => {
 const original={sql:db.runTursoSql,read:db.readTursoDatasetByDateKeys};
 const date='2026-12-20', now=Date.parse('2026-12-20T19:45:00.000Z'), calls=[];
 const make=(id,time,status='STATUS_SCHEDULED')=>({Date:date,Status:status,'Game Time':new Date(now+time*60_000).toISOString(),'Game ID':id});
 db.readTursoDatasetByDateKeys=async (_sport,dataset)=>dataset===policy.NCAAM_TRACKING_ACTIVATION_TAB
  ? [{"Details JSON":JSON.stringify({policy:policy.NCAAM_MARKET_TRACKING.flow_policy,
    modelVersion:policy.NCAAM_MARKET_TRACKING.model_version,activatedAt:new Date(now-3600000).toISOString()})}] : [];
 db.runTursoSql=async ([sql])=>{
  calls.push(sql);
  if(calls.length===1) throw new DOMException('initial request stalled','TimeoutError');
  return [[]];
 };
 try{
  const result=await store.refreshNcaamMarketTracking(date,[make('401920433',15),make('401918062',15),
    make('401911259',45),make('ended',-1),make('cancelled',10,'STATUS_CANCELED')],now);
  assert.equal(calls.length,2);
  assert.match(calls[0],/401920433.*401918062.*401911259/);
  assert.match(calls[1],/401920433.*401918062/);
  assert.doesNotMatch(calls[1],/401911259/);
  for(const sql of calls) assert.doesNotMatch(sql,/ended|cancelled/);
  assert.equal(result.waitingForBaseline,2,'the later game is deferred, not counted as missing data');
  assert.equal(result.captured,0);
 }finally{db.runTursoSql=original.sql;db.readTursoDatasetByDateKeys=original.read;}
});
