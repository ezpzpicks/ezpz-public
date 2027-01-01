const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript'),{DatabaseSync}=require('node:sqlite');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const core=require('../lib/marketProjectionTracking.ts'),policy=require('../lib/marketProjectionPolicy.ts');
const store=require('../lib/marketProjectionStore.ts'),db=require('../lib/tursoStore.ts');
const nbaRecords=require('../lib/nbaRecords.ts'),nbaModel=require('../lib/nbaTrendLeaderboard.ts');
const {buildFootballSignalsState}=require('../lib/footballSignals.ts');
const {buildTeamTrendHistory}=require('../lib/footballTeamTrends.ts');
const standalone=require('../lib/ncaafStandalone.ts');
const date='2035-11-23',clock=Date.parse(date+'T18:00:00Z'),tip=clock+3600000,lock=clock-3600000;
test('frozen cross-sport weights and all 90 approved movement examples retain the same numerical behavior',()=>{
 const config=require('../lib/config/market-projection-tracking.json'),fixture=require('./fixtures/ncaam-market-tracking-flow.json');
 const flow=require('../lib/ncaamMarketFlow.ts'),p=policy.MARKET_PROJECTION_PARAMETERS;
 assert.deepEqual(p,config.parameters);assert.deepEqual(config.sports,['NBA','NFL','NCAAF']);assert.equal(config.grading_status,'ungraded');
 for(const name of Object.keys(p).filter(k=>k!=='flow_policy'))assert.deepEqual(p[name],fixture.parameters[name]);
 for(const c of fixture.cases){const f=flow.ncaamFlowFeatures(c.history,c.asOf,c.tipoff,c.market,p),a=flow.ncaamMarketAdjustment(c.baseline,f,p);
  f.features.forEach((v,i)=>assert(Math.abs(v-c.expected.features[i])<1e-10));assert(Math.abs(a.adjustment-c.expected.adjustment)<1e-8);}
});
const iso=n=>new Date(n).toISOString(),close=(a,b)=>assert(Math.abs(a-b)<1e-8,`${a} != ${b}`);
function activation(sport){return {sport,policy:policy.MARKET_PROJECTION_POLICY,modelVersion:policy.trackingModelVersion(sport),activatedAt:iso(lock+60000),gradingStatus:'ungraded'};}
function native(sport){return sport==='NBA'?{recordId:'native',gameId:'one',modelVersion:'nba-v0.5',lockedAt:iso(lock),tipoff:iso(tip),away_team:'Away',home_team:'Home',away_score:100,home_score:110,total:210,fair_home_spread:-10,
 spread_grade:'A',total_grade:'B',spread_pick:'Home -10',total_pick:'Over 210',market:{home_spread:-10,total:210,source:'ScoresAndOdds',as_of:iso(lock)}}
 :{Date:date,'Game ID':'one','Game Time':iso(tip),'Away Team':'Away','Home Team':'Home',Game:'Away @ Home','Build At':iso(lock),'Build Captured At':iso(lock),'Model Version':sport.toLowerCase()+'-native','Projected Home':'30','Projected Away':'20','Projected Total':'50','Projected Margin':'10','Spread Grade':'A Spread','Total Grade':'Over'};}
const baseline=s=>({...core.normalizeProjectionBaseline(s,native(s),date,iso(tip)),...(s==='NCAAF'?{sourceDataset:'daily_slate'}:{})});
const point=(t,line,bets=50,money=50)=>({snapshotTime:iso(t),line,betsPct:bets,moneyPct:money});
function rows(sport,{spread,total,at=clock,final=false}={}){
 spread=spread||[point(lock,-10),point(at,-12,60,70)];total=total||[point(lock,sport==='NBA'?210:50),point(at,sport==='NBA'?212:52,60,70)];
 return [['Spread',spread],['Total',total]].flatMap(([market,h])=>[true,false].map(primary=>{
  const history=h.map(p=>primary?p:{...p,line:market==='Spread'?-p.line:p.line,betsPct:p.betsPct==null?null:100-p.betsPct,moneyPct:p.moneyPct==null?null:100-p.moneyPct});
  const p=history.at(-1),selection=market==='Spread'?primary?'Home':'Away':primary?'Over':'Under';
  return {Date:date,'Game ID':'one','Game Time':iso(tip),'Away Team':'Away','Home Team':'Home',Source:'ScoresAndOdds',Market:market,Selection:selection,Side:market==='Total'?selection:'',Line:String(p.line),'Current Bets %':p.betsPct==null?'':String(p.betsPct),'Current Handle %':p.moneyPct==null?'':String(p.moneyPct),'Updated At':iso(at),'Frozen At':final?iso(at):'','Snapshot Status':final?'FINAL_PREGAME':'LIVE','Details JSON':JSON.stringify({movementHistory:history})};
 }));
}
function candidate(sport,options={}){
 const b=options.base||baseline(sport),now=options.now||clock,inputs=core.projectionTrackingInputs(b,options.rows||rows(sport),now),a=options.activation||activation(sport);
 return core.buildMarketTrackedProjection(b,inputs,a,now,store.projectionDigest(core.projectionFingerprint(b,inputs,options.capPolicy)),options.capPolicy);
}

function standaloneBaseline() {
 const config=require('../lib/config/ncaaf_standalone_2026-12-07.json');
 const inputs=Object.fromEntries(Object.entries(config.models).map(([key,model])=>[key,{...model.fill}]));
 const score=kind=>Object.entries(config.models[kind].weights)
  .reduce((sum,[name,weight])=>sum+weight*inputs[kind][name],config.models[kind].intercept);
 const pace=Math.max(7.5,Math.min(16,score('pace')));
 inputs.total.pace=pace;
 const margin=score('margin'),total=score('total'),home=(total+margin)/2,away=(total-margin)/2;
 const row={...native('NCAAF'),'Model Version':config.model_version,'Projection Engine':config.model_version,
  'Projected Home':home.toFixed(4),'Projected Away':away.toFixed(4),'Projected Total':total.toFixed(4),'Projected Margin':margin.toFixed(4)};
 row['Matchup Projection JSON']=JSON.stringify({model_version:config.model_version,status:'provisional',
  game_id:'one',kickoff:iso(tip),away_team:'Away',home_team:'Home',away_id:'1',home_id:'2',
  data_as_of:iso(lock),feature_cutoff:iso(lock),latest_history_tip:iso(lock-86400000),
  inputs,expected_tempo:pace,margin,total,home_points:home,away_points:away,sha256:'c'.repeat(64)});
 const b=core.normalizeProjectionBaseline('NCAAF',row,date,iso(tip));
 assert(b);
 return {...b,sourceDataset:'daily_slate'};
}

test('standalone NCAAF applies original spread flow once and freezes paper B from the final price',()=>{
 const base=standaloneBaseline(), a=activation('NCAAF'), margin=-base.fair_home_spread;
 const homeLine=Math.round((3.5-margin-5)*2)/2,totalLine=Math.round((base.total-4)*2)/2, cap='uncapped-v1';
 const pricedRows=(at,final,line,odds)=>rows('NCAAF',{at,final,
  spread:[point(lock,homeLine+5,null,null),point(at,homeLine,null,null)],
  total:[point(lock,totalLine+2,null,null),point(at,line,null,null)],
 }).map((r,i)=>({...r,Odds:[odds,'+100','-104','-116'][i]}));
 const build=(r,at)=>{
  const inputs=core.projectionTrackingInputs(base,r,at);
  return core.buildMarketTrackedProjection(base,inputs,a,at,store.projectionDigest(core.projectionFingerprint(base,inputs,cap)),cap,true);
 };
 const early=build(pricedRows(clock,false,totalLine,'-108'),clock);
 assert.equal(early.modelVersion,standalone.NCAAF_STANDALONE_TRACKING_MODEL);
 close(early.home_margin,margin+5);
 close(early.total,base.total);
 close(early.home_score+early.away_score,base.total);
 assert.equal(early.market_tracking.paper_grades.Spread.status,'pending');
 assert.equal(early.market_tracking.paper_grades.Spread.odds,-108);
 assert.equal(early.market_tracking.paper_grades.Total.status,'pending');
 const final=tip-15*60000, quotes=pricedRows(final,true,totalLine-3,'-112'), forecast=build(quotes,final);
 assert.equal(forecast.market_tracking.paper_grades.Spread.status,'locked');
 assert.equal(forecast.market_tracking.paper_grades.Spread.odds,-112);
 assert.equal(forecast.market_tracking.paper_grades.Total,null);
 assert.equal(forecast.market_tracking.total_adjustment,0);
 assert.equal(forecast.spread_grade,'Ungraded');
 assert.equal(forecast.total_grade,'Ungraded');
 assert.equal(forecast.official_pick_eligible,false);
 assert.equal(forecast.eligible_for_posting,false);
 assert.equal(store.verifiedMarketProjections([forecast],a,tip+3600000).length,1);
 const row=core.trackedFootballRow({...base.original,'Game Date':date,'Source Game Time':iso(tip)},forecast,a);
 const {footballProjectionDisplay}=require('../lib/footballProjectionDisplay.ts');
 const shown=footballProjectionDisplay(row,'NCAAF');
 assert.notEqual(shown,row);
 assert.equal(shown['Projected Margin'],String(forecast.home_margin));
 assert.equal(shown['Spread Odds'],'-112');
 assert.equal(standalone.ncaafPaperOutcome('Spread',forecast.market_tracking.paper_grades.Spread,10,35),'Win');
 assert.equal(standalone.ncaafPaperOutcome('Spread',early.market_tracking.paper_grades.Spread,10,35),undefined);
 const modified=structuredClone(forecast);
 modified.market_tracking.paper_prices.Spread.high=-105;
 assert.equal(store.verifiedMarketProjections([modified],a,tip+3600000).length,0);
 const noPrice=build(pricedRows(final,true,totalLine,''),final);
 assert.equal(noPrice.market_tracking.paper_grades.Spread,null);
 assert.throws(()=>build(quotes.map(r=>({...r,'Frozen At':''})),final));
});

test('paper grade thresholds are exact and standalone scores require a pregame proof',()=>{
 const prices={Spread:{high:-110,low:105},Total:{high:-110,low:-110}};
 const grades=(margin,total,homeLine)=>standalone.ncaafPaperGrades(margin,total,homeLine,45,prices,true);
 assert.equal(grades(22,48,-19).Spread.edge,3);
 assert.equal(grades(23,51,-20).Spread,null);
 assert.equal(grades(21.99,47.99,-19).Spread,null);
 assert.equal(grades(22,48,-19).Total.edge,3);
 assert.equal(grades(22,50.99,-19).Total.tier,'B');
 assert.equal(grades(22,51,-19).Total,null);
 assert.equal(grades(22,47.99,-19).Total,null);
 assert.equal(standalone.ncaafPaperOutcome('Total',grades(22,41,-19).Total,20,25),'Push');
 const b=standaloneBaseline();
 const proof=JSON.parse(b.original['Matchup Projection JSON']);
 proof.latest_history_tip=iso(tip);
 assert.equal(core.normalizeProjectionBaseline('NCAAF',{...b.original,'Matchup Projection JSON':JSON.stringify(proof)},date,iso(tip)),null);
 assert.equal(core.normalizeProjectionBaseline('NCAAF',{...b.original,'Projected Total':'90'},date,iso(tip)),null);
});
for(const sport of ['NBA','NFL','NCAAF']){
 test(`${sport}: approved directional math adjusts scores once and carries no grades`,()=>{
  const b=baseline(sport),original=JSON.stringify(b),f=candidate(sport);
  assert(b);assert.equal(JSON.stringify(b),original);assert.equal(f.spread_grade,'Ungraded');assert.equal(f.total_grade,'Ungraded');assert.equal(f.official_pick_eligible,false);
  close(f.home_score+f.away_score,f.total);close(f.home_score-f.away_score,-f.fair_home_spread);
  assert(core.validMarketTrackedProjection(f,activation(sport),clock));
  assert.equal(store.verifiedMarketProjections([f],activation(sport),clock).length,1);
  assert.equal(core.normalizeProjectionBaseline(sport,f,date,iso(tip)),null);
  const a=policy.projectionAdjustments(f);assert.equal(a.awaySpread,-a.homeSpread);close(a.homeScore+a.awayScore,a.total);
 });
 test(`${sport}: missing splits are neutral, line movement counts, and a flat line damps money`,()=>{
  const line=candidate(sport,{rows:rows(sport,{spread:[point(lock,-10,null,null),point(clock,-12,null,null)],total:[point(lock,50,null,null),point(clock,48,null,null)]})});
  assert.equal(line.market_tracking.spread_adjustment,2);assert.equal(line.market_tracking.total_adjustment,-2);
  const value=(move)=>candidate(sport,{rows:rows(sport,{total:[point(lock,50),point(clock,50+move,50,70)]})}).market_tracking.total_adjustment;
  assert(value(0)>0);assert(value(2)>value(1));assert(value(1)>value(0));
  const adverse=candidate(sport,{rows:rows(sport,{total:[point(lock,50,12,95),point(clock,49,26,66)]})});
  assert(adverse.market_tracking.total_adjustment<0);
 });
 test(`${sport}: incomplete, contradictory, stale, future and post-start quotes cannot publish`,()=>{
  for(const change of [r=>r.pop(),r=>r[0]['Home Team']='Other',r=>r[0].Line='99',r=>r[0]['Updated At']=iso(clock+1),r=>r[0]['Updated At']=iso(clock-91*60000)]){
   const r=rows(sport);change(r);assert.throws(()=>candidate(sport,{rows:r}));
  }
  assert.throws(()=>candidate(sport,{now:tip}));assert.throws(()=>candidate(sport,{activation:{...activation(sport),sport:sport==='NBA'?'NFL':'NBA'}}));
  const f=candidate(sport);for(const mutate of [f=>f.total++,f=>f.spread_grade='A',f=>f.market_tracking.spread_adjustment++,f=>f.market_tracking.parameters={...f.market_tracking.parameters,total_cap:99},f=>f.market_tracking.input_digest='a'.repeat(64)]){
   const bad=structuredClone(f);mutate(bad);assert.equal(store.verifiedMarketProjections([bad],activation(sport),clock).length,0);
  }
 });
}
test('NFL baseline reads independent spread and total precision and refuses an inconsistent score proof',()=>{
 const row={...native('NFL'),'Projected Margin':'9.9','Projected Total':'49.9','Projected Home':'29.9','Projected Away':'20.0',
  'Spread Model JSON':JSON.stringify({ready:true,margin:9.876}),'Total Model JSON':JSON.stringify({ready:true,tree_total:49.912})};
 const b=core.normalizeProjectionBaseline('NFL',row,date,iso(tip));assert(b);assert.equal(-b.fair_home_spread,9.876);assert.equal(b.total,49.912);
 assert.equal(core.normalizeProjectionBaseline('NFL',{...row,'Projected Home':'99'},date,iso(tip)),null);
});
test('unchanged heartbeats keep one identity; a new baseline or reversal has its own captured identity',()=>{
 const b=baseline('NBA'),first=core.projectionTrackingInputs(b,rows('NBA'),clock),r=rows('NBA',{at:clock+300000});
 for(const row of r){const h=JSON.parse(row['Details JSON']).movementHistory;h[1].snapshotTime=iso(clock);row['Details JSON']=JSON.stringify({movementHistory:h});}
 const second=core.projectionTrackingInputs(b,r,clock+300000);
 assert.equal(store.projectionDigest(core.projectionFingerprint(b,first)),store.projectionDigest(core.projectionFingerprint(b,second)));
 const next={...b,recordId:'new-baseline',total:212,home_score:111,away_score:101};
 assert.notEqual(store.projectionDigest(core.projectionFingerprint(b,first)),store.projectionDigest(core.projectionFingerprint(next,first)));
});
test('NBA original A/B records survive while adjusted forecasts and later baselines cannot become recorded bets',()=>{
 const b=native('NBA'),f=candidate('NBA'),a=activation('NBA');
 const old=nbaRecords.nbaModelPlays([b],[],clock);assert.equal(old.length,2);
 const later={...b,recordId:'later',lockedAt:iso(clock+1000)};
 const merged=store.mergeTrackedBasketballForecasts([b,later],[f],a,clock+1000);
 assert.deepEqual(nbaRecords.nbaModelPlays(merged,[],clock+1000),old);
 assert.equal(nbaRecords.currentNbaModelPlays(merged,[],clock+1000).length,0,'the current tile and plays cannot inherit the older grade');
 assert.deepEqual(nbaRecords.currentNbaModelPlays([b],[],clock),old,'a legacy slate keeps its original current plays');
 const waiting=store.mergeTrackedBasketballForecasts([b],[],a,clock);
 assert.equal(nbaRecords.currentNbaModelPlays(waiting,[],clock).length,0,'grades are held even before the first complete market pair');
 assert.deepEqual(nbaRecords.nbaModelPlays(waiting,[],clock),old,'waiting does not rewrite the record ledger');
 const play={market:'Total',side:'Over',line:100,gameTime:iso(tip),awayTeam:'Away',homeTeam:'Home'};
 const vote=nbaModel.nbaModelFor(play,merged,clock+1000);assert.equal(vote.active,false);assert.equal(vote.context.grade,'Ungraded');assert(vote.context.projectionAdjustment>0);
});
test('football overlay preserves the original ledger and props and cannot cast a new model vote',async()=>{
 const adapter=require('../lib/footballMarketProjection.ts'),oldRead=store.readMarketProjectionBundle,oldDatasetRead=db.readTursoDatasetByDateKeys;
 db.readTursoDatasetByDateKeys=async()=>[];
 try{for(const sport of ['NFL','NCAAF']){
  const f=candidate(sport),a=activation(sport),r=native(sport),before={today:date,slateToday:[r],bestPlays:[{game:'Away @ Home',role:'Total',play:'Over 50'},
   {game:'Away @ Home',role:'Player Prop',playerName:'Player',play:'Over 50'}],betTrackerRows:[{Selection:'Over 50',Grade:'A',Line:'50'}],tiles:{bestPlaysToday:2}};
  const original=JSON.stringify(before);store.readMarketProjectionBundle=async()=>({activation:a,forecasts:[f]});
  const view=await adapter.applyFootballMarketProjections(sport,before,clock);
  assert.equal(JSON.stringify(before),original);assert.strictEqual(view.betTrackerRows,before.betTrackerRows);
  assert.equal(view.bestPlays.length,1);assert.equal(view.bestPlays[0].playerName,'Player');assert.equal(view.slateToday[0]['Spread Grade'],'Ungraded');
  const plays=rows(sport).map(r=>({date,game:'Away @ Home',gameTime:iso(tip),awayTeam:'Away',homeTeam:'Home',market:r.Market,side:r.Side,selection:r.Selection,selectionTeam:r.Market==='Spread'?r.Selection:'',line:Number(r.Line),odds:'-110',betsPct:Number(r['Current Bets %']),moneyPct:Number(r['Current Handle %']),updatedAt:iso(clock),snapshotStatus:'LIVE',movementHistory:[]}));
  const result=buildFootballSignalsState({sport,core:{...view,trendPlays:plays,trendRecordRows:[]},history:buildTeamTrendHistory(sport,[],[],[]),storedRows:[],now:clock,capture:false,leaderboard:[]});
  assert.equal(result.board.sides.length,4);
  for(const side of result.board.sides){assert.equal(side.signals.find(s=>s.key==='model').active,false);assert.equal(side.modelContext.grade,'Ungraded');}
  const total=result.board.sides.find(s=>s.market==='Total');assert.equal(total.modelContext.projection,f.total);assert.equal(total.modelContext.projectionAdjustment,f.market_tracking.total_adjustment);
  const early=buildFootballSignalsState({sport,core:{...view,trendPlays:plays,trendRecordRows:[]},history:buildTeamTrendHistory(sport,[],[],[]),storedRows:[],now:lock+30000,capture:false,leaderboard:[]});
  assert.equal(early.board.sides.find(s=>s.market==='Total').modelContext.projection,50);
 }}finally{store.readMarketProjectionBundle=oldRead;db.readTursoDatasetByDateKeys=oldDatasetRead;}
});
test('insert-only collector isolates sports, dedupes refreshes, saves material changes and freezes before play',async()=>{
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(`CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,source_hash TEXT,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));CREATE TABLE dataset_manifest(sport TEXT,dataset TEXT,source_workbook TEXT,source_worksheet TEXT,headers_json TEXT,row_count INTEGER,imported_at TEXT,source_kind TEXT,PRIMARY KEY(sport,dataset));`);
 const old={read:db.readTursoDatasetByDateKeys,sql:db.runTursoSql,atomic:db.runTursoAtomicSql,invalidate:db.invalidateTursoDatasetReadCache},calls=[];
 const query=sql=>{calls.push(sql);return sqlite.prepare(sql).all().map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,String(v??'')])));};
 db.runTursoSql=async sql=>sql.map(query);db.runTursoAtomicSql=async sql=>{sqlite.exec('BEGIN IMMEDIATE');try{const out=sql.map(query);sqlite.exec('COMMIT');return out;}catch(e){sqlite.exec('ROLLBACK');throw e;}};
 db.readTursoDatasetByDateKeys=async(s,d,dates)=>sqlite.prepare(`SELECT payload_json FROM dataset_rows WHERE sport=? AND dataset=? AND date_key IN (${dates.map(()=>'?').join(',')})`).all(s,d,...dates).map(r=>JSON.parse(r.payload_json));db.invalidateTursoDatasetReadCache=()=>{};
 try{
  const snapshots=[];
  for(const sport of ['NBA','NFL','NCAAF']){
   const b=baseline(sport),one=await store.refreshMarketProjections(sport,[b],rows(sport),[date],clock);
   assert.equal(one.captured,1);assert.deepEqual(one.errors,[]);
   assert.equal((await store.refreshMarketProjections(sport,[b],rows(sport),[date],clock)).captured,0);
   const later=clock+300000,r=rows(sport,{at:later,total:[point(lock,50),point(clock,52,60,70),point(later,51,55,60)]});
   assert.equal((await store.refreshMarketProjections(sport,[b],r,[date],later)).captured,1);
   if(sport==='NCAAF') sqlite.prepare("INSERT INTO dataset_rows(sport,dataset,row_index,payload_json,date_key,game_key) VALUES('NCAAF','daily_slate',1,?,?,?)").run(JSON.stringify(native(sport)),date,'one');
   const final=tip-15*60000;
   assert.equal((await store.refreshMarketProjections(sport,[b],rows(sport,{at:final,final:true}),[date],final)).captured,1);
   const before=sqlite.prepare('SELECT payload_json FROM dataset_rows WHERE sport=? ORDER BY dataset,row_index').all(sport);
   const finalRow=JSON.parse(sqlite.prepare("SELECT payload_json FROM dataset_rows WHERE sport=? AND dataset='market_projection_updates' AND market='Final Forecast'").get(sport).payload_json);
   await store.appendMarketProjectionRows(sport,policy.MARKET_PROJECTION_UPDATES,[{...finalRow,Market:'Forecast',Selection:'concurrent-late-update','Snapshot Time ET':iso(final+60000),'Updated At':iso(final+60000)}]);
   assert.deepEqual(sqlite.prepare('SELECT payload_json FROM dataset_rows WHERE sport=? ORDER BY dataset,row_index').all(sport),before,'an in-flight live writer cannot overtake a frozen projection');
   assert.equal((await store.refreshMarketProjections(sport,[b],rows(sport,{at:final+60000}),[date],final+60000)).captured,0);
   assert.equal((await store.refreshMarketProjections(sport,[b],rows(sport),[date],tip+1000)).captured,0);
   assert.deepEqual(sqlite.prepare('SELECT payload_json FROM dataset_rows WHERE sport=? ORDER BY dataset,row_index').all(sport),before);
   snapshots.push(...await store.readMarketProjectionUpdates(sport,[date]));
  }
  assert.equal(snapshots.length,3);assert.equal(new Set(snapshots.map(f=>f.sport)).size,3);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM dataset_rows WHERE dataset='market_projection_updates'").get().n,9);
  assert(calls.every(sql=>!/^UPDATE|^DELETE/.test(sql)));
 }finally{db.readTursoDatasetByDateKeys=old.read;db.runTursoSql=old.sql;db.runTursoAtomicSql=old.atomic;db.invalidateTursoDatasetReadCache=old.invalidate;sqlite.close();}
});

module.exports={baseline,native,rows,candidate,activation,clock,tip,date};

test('NCAAF morning preview is visible before save, never replaces a final model, and expires at kickoff',()=>{
 const {mergeNcaafPreviews}=require('../lib/footballMarketProjection.ts');
 const preview={...native('NCAAF'),'Build Phase':'preview'};
 const shell={Date:date,'Game ID':'one','Game Time':iso(tip),'Away Team':'Away','Home Team':'Home'};
 const merged=mergeNcaafPreviews([shell],[preview],clock);
 assert.equal(merged.length,1);assert.equal(merged[0]['Projected Home'],'30');
 assert.equal(merged[0]['Spread Grade'],'Ungraded preview');
 assert.deepEqual(mergeNcaafPreviews([native('NCAAF')],[preview],clock),[native('NCAAF')]);
 assert.deepEqual(mergeNcaafPreviews([shell],[preview],tip),[shell]);
 assert.deepEqual(mergeNcaafPreviews([shell],[{...preview,'Build At':iso(clock+1)}],clock),[shell]);
 assert.deepEqual(mergeNcaafPreviews([shell],[{...preview,'Projected Total':''}],clock),[shell]);
 const b=core.normalizeProjectionBaseline('NCAAF',merged[0],date,iso(tip));
 const one=candidate('NCAAF',{base:b}),two=candidate('NCAAF',{base:b,rows:rows('NCAAF',{spread:[point(lock,-10),point(clock,-8,40,30)]})});
 assert.notEqual(one.home_score,two.home_score);
 assert.equal(two.official_pick_eligible,false);assert.equal(two.market_tracking.grade_status,'ungraded');
});

test('NCAAF preview adapter reads a bounded dataset and never casts a graded model vote without activation',async()=>{
 const adapter=require('../lib/footballMarketProjection.ts');
 const old={read:db.readTursoDatasetByDateKeys,bundle:store.readMarketProjectionBundle,refresh:store.refreshMarketProjections,sql:db.runTursoSql};
 const preview={...native('NCAAF'),'Build Phase':'preview','Grading Policy Version':'ncaaf-sp-edge-test'};
 const shell={Date:date,'Game ID':'one','Game Time':iso(tip),'Away Team':'Away','Home Team':'Home'};
 db.runTursoSql=async()=>[[{payload_json:JSON.stringify(shell)}]];
 const calls=[];
 db.readTursoDatasetByDateKeys=async(s,d,dates)=>{calls.push([s,d,dates]);return d==='game_previews'?[preview]:d==='weekly_market_trends'?rows(s):[];};
 store.readMarketProjectionBundle=async()=>({activation:null,forecasts:[]});
 store.refreshMarketProjections=async(s,bases)=>{assert.equal(s,'NCAAF');assert.equal(bases.length,1);assert.equal(bases[0].original['Build Phase'],'preview');return {captured:1};};
 try{
  assert.equal((await adapter.refreshFootballMarketProjections('NCAAF',clock)).captured,1);
  const view=await adapter.applyFootballMarketProjections('NCAAF',{today:date,slateToday:[shell],bestPlays:[]},clock);
  assert.equal(view.slateToday.length,1);
  assert.deepEqual(calls.at(-1),['NCAAF','game_previews',[date]]);
  const plays=rows('NCAAF').map(r=>({date,game:'Away @ Home',gameTime:iso(tip),awayTeam:'Away',homeTeam:'Home',market:r.Market,side:r.Side,selection:r.Selection,selectionTeam:r.Market==='Spread'?r.Selection:'',line:Number(r.Line),odds:'-110',betsPct:Number(r['Current Bets %']),moneyPct:Number(r['Current Handle %']),updatedAt:iso(clock),snapshotStatus:'LIVE',movementHistory:[]}));
  const result=buildFootballSignalsState({sport:'NCAAF',core:{...view,trendPlays:plays,trendRecordRows:[]},history:buildTeamTrendHistory('NCAAF',[],[],[]),storedRows:[],now:clock,capture:false,leaderboard:[]});
  assert.equal(result.board.sides.length,4);
  for(const side of result.board.sides){assert.equal(side.signals.find(s=>s.key==='model').active,false);assert.equal(side.modelContext.grade,'Ungraded');}
 }finally{db.readTursoDatasetByDateKeys=old.read;store.readMarketProjectionBundle=old.bundle;store.refreshMarketProjections=old.refresh;db.runTursoSql=old.sql;}
});

test('NCAAF real storage: preview cannot freeze; authoritative baseline wins and its final stays immutable',async(t)=>{
 const adapter=require('../lib/footballMarketProjection.ts'),sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,source_hash TEXT,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));CREATE TABLE dataset_manifest(sport TEXT,dataset TEXT,source_workbook TEXT,source_worksheet TEXT,headers_json TEXT,row_count INTEGER,imported_at TEXT,source_kind TEXT,PRIMARY KEY(sport,dataset));`);
 const old={read:db.readTursoDatasetByDateKeys,sql:db.runTursoSql,atomic:db.runTursoAtomicSql,invalidate:db.invalidateTursoDatasetReadCache},queries=[];
 const query=sql=>{queries.push(sql);return sqlite.prepare(sql).all().map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,String(v??'')])));};
 db.runTursoSql=async sql=>sql.map(query);db.runTursoAtomicSql=async sql=>{sqlite.exec('BEGIN IMMEDIATE');try{const out=sql.map(query);sqlite.exec('COMMIT');return out;}catch(e){sqlite.exec('ROLLBACK');throw e;}};
 db.readTursoDatasetByDateKeys=async(s,d,dates)=>sqlite.prepare(`SELECT payload_json FROM dataset_rows WHERE sport=? AND dataset=? AND date_key IN (${dates.map(()=>'?').join(',')})`).all(s,d,...dates).map(r=>JSON.parse(r.payload_json));db.invalidateTursoDatasetReadCache=()=>{};
 t.after(()=>{db.readTursoDatasetByDateKeys=old.read;db.runTursoSql=old.sql;db.runTursoAtomicSql=old.atomic;db.invalidateTursoDatasetReadCache=old.invalidate;sqlite.close();});
 const put=(dataset,items,indexedDate=date)=>{sqlite.prepare('DELETE FROM dataset_rows WHERE sport=? AND dataset=?').run('NCAAF',dataset);items.forEach((r,i)=>sqlite.prepare('INSERT INTO dataset_rows(sport,dataset,row_index,payload_json,date_key,game_key) VALUES(?,?,?,?,?,?)').run('NCAAF',dataset,i+1,JSON.stringify(r),indexedDate,r['Game ID']||'one'));};
 const preview={...native('NCAAF'),'Build Phase':'preview','Build At':iso(clock-30*60000)};
 put('schedule',[{'Game ID':'one','Game Date':date,'Game Time':iso(tip),'Away Team':'Away','Home Team':'Home',Completed:'False'}],'');
 put('game_previews',[preview]);put('weekly_market_trends',rows('NCAAF'));
 const trusted={'Game ID':'one','Game Date':date,'Game Time':iso(tip),'Away Team':'Away','Home Team':'Home',Completed:'False'};
 for(const scheduleRows of [[],[{...trusted,'Game Time':iso(tip+30*60000)}],[{...trusted,Completed:'TRUE'}],
   [{...trusted,Status:'POSTPONED'}],[{...trusted,Status:'CANCELED'}],[{...trusted,'Away Team':'Other'}],
   [{...trusted,'Game Time':iso(tip+86400000)}]]){
   put('schedule',scheduleRows,'');
   assert.equal((await adapter.refreshFootballMarketProjections('NCAAF',clock)).captured,0,'collector rejects stale/removed preview');
 }
 put('schedule',[trusted],'');
 assert.equal((await adapter.refreshFootballMarketProjections('NCAAF',clock)).captured,1);
 const final=tip-15*60000;
 put('weekly_market_trends',rows('NCAAF',{at:final,final:true}));
 assert.equal((await adapter.refreshFootballMarketProjections('NCAAF',final)).waitingForBaseline,1);
 const finalCount=()=>sqlite.prepare("SELECT COUNT(*) n FROM dataset_rows WHERE market='Final Forecast'").get().n;
 assert.equal(finalCount(),0,'preview-only final quote must not mint immutable lock');
 // Legacy persisted schedule has Game Date, blank date_key, and indexed Game ID.
 put('schedule',[{'Game ID':'one','Game Date':date,'Game Time':iso(tip),'Away Team':'Away','Home Team':'Home','Away Classification':'fbs','Home Classification':'fbs',Completed:'False'}],'');
 const authoritative={...native('NCAAF'),'Projected Home':'31','Projected Away':'21','Projected Total':'52'};
 delete authoritative['Game Time'];
 put('daily_slate',[{...authoritative,'Build At':iso(final+60000)}]);
 assert.equal((await adapter.refreshFootballMarketProjections('NCAAF',final+60000)).waitingForBaseline,1,'later build cannot look back into frozen quote');
 assert.equal(finalCount(),0);
 // Clock is older than preview but the authoritative source must win.
 put('daily_slate',[authoritative]);put('weekly_market_trends',rows('NCAAF'));
 const before=await adapter.applyFootballMarketProjections('NCAAF',{today:date,slateToday:[{...authoritative,'Game Time':iso(tip)}],bestPlays:[]},clock);
 assert.equal(before.slateToday[0]['Projected Home'],'31','old preview overlay must not replace authoritative display');
 assert.equal((await adapter.refreshFootballMarketProjections('NCAAF',clock)).captured,1);
 let saved=await store.readMarketProjectionUpdates('NCAAF',[date]);
 assert.equal(saved[0].market_tracking.baseline.sourceDataset,'daily_slate');
 assert.equal(saved[0].market_tracking.baseline.home_score,31);
 assert(queries.some(q=>q.includes("dataset='schedule'")&&q.includes('game_key IN')),'schedule lookup uses Game ID, not missing date index');
 // If multiple saved authoritative captures exist, final uses the earliest
 // eligible one, never a revision that arrived after the frozen quote.
 put('daily_slate',[authoritative,{...authoritative,'Build At':iso(clock-10*60000),'Projected Home':'32','Projected Away':'22','Projected Total':'54'},
   {...authoritative,'Build At':iso(final+60000),'Projected Home':'33','Projected Away':'23','Projected Total':'56'}]);
 put('weekly_market_trends',rows('NCAAF',{at:final,final:true}));
 assert.equal((await adapter.refreshFootballMarketProjections('NCAAF',final)).captured,1);
 assert.equal(finalCount(),1);
 const frozen=sqlite.prepare("SELECT payload_json FROM dataset_rows WHERE market='Final Forecast'").get().payload_json;
 assert.equal(JSON.parse(JSON.parse(frozen)['Details JSON']).market_tracking.baseline.home_score,31);
 assert.equal((await adapter.refreshFootballMarketProjections('NCAAF',final+60000)).captured,0);
 assert.equal((await adapter.refreshFootballMarketProjections('NCAAF',tip+1)).captured,0);
 assert.equal(sqlite.prepare("SELECT payload_json FROM dataset_rows WHERE market='Final Forecast'").get().payload_json,frozen);
 // Direct insertion also requires actual persisted authority, not a provenance tag alone.
 const row=JSON.parse(frozen);sqlite.exec("DELETE FROM dataset_rows WHERE market='Final Forecast' OR dataset='daily_slate'");
 await store.appendMarketProjectionRows('NCAAF',policy.MARKET_PROJECTION_UPDATES,[row]);
 assert.equal(finalCount(),0);
 put('daily_slate',[{...authoritative,'Build At':iso(final+60000)}]);
 await store.appendMarketProjectionRows('NCAAF',policy.MARKET_PROJECTION_UPDATES,[row]);assert.equal(finalCount(),0);
 const forged=JSON.parse(row['Details JSON']);forged.market_tracking.baseline.sourceDataset='game_previews';
 await assert.rejects(store.appendMarketProjectionRows('NCAAF',policy.MARKET_PROJECTION_UPDATES,[{...row,'Details JSON':JSON.stringify(forged)}]),/authoritative/);
});

test('NCAAF saved schedule clock rejects wrong identity, ambiguity and midnight placeholders',()=>{
 const {withNcaafScheduleClock}=require('../lib/footballMarketProjection.ts');
 const row={...native('NCAAF')};delete row['Game Time'];
 const schedule={'Game ID':'one','Game Date':date,'Game Time':iso(tip),'Away Team':'Away','Home Team':'Home'};
 assert.equal(withNcaafScheduleClock(row,[schedule])['Game Time'],iso(tip));
 for(const list of [[{...schedule,'Game ID':'other'}],[{...schedule,'Away Team':'Other'}],[{...schedule,'Game Date':'2035-11-22'}],[schedule,{...schedule,'Game Time':iso(tip+3600000)}],[{...schedule,'Game Time':date+'T00:00:00-05:00'}]])assert.equal(withNcaafScheduleClock(row,list)['Game Time'],undefined);
});

test('NCAAF stale previews cannot reschedule, resurrect, or overlay trusted schedule shells',async(t)=>{
 const adapter=require('../lib/footballMarketProjection.ts');
 const oldRead=db.readTursoDatasetByDateKeys,oldBundle=store.readMarketProjectionBundle;
 t.after(()=>{db.readTursoDatasetByDateKeys=oldRead;store.readMarketProjectionBundle=oldBundle;});
 const date='2035-11-23',now=Date.parse(date+'T18:00:00Z'),oldTip='2035-11-24T00:00:00Z',newTip='2035-11-24T00:30:00Z';
 const preview={...native('NCAAF'),Date:date,'Game Time':oldTip,'Build Phase':'preview'};
 const shell={Date:'','Game Date':date,'Game ID':'one','Game Time':oldTip,'Away Team':'Away','Home Team':'Home',Completed:'False'};
 const b={...core.normalizeProjectionBaseline('NCAAF',preview,date,oldTip),sourceDataset:'game_previews'};
 const markets=rows('NCAAF').map(r=>({...r,'Game Time':oldTip}));
 const f=candidate('NCAAF',{base:b,rows:markets}),a=activation('NCAAF');
 db.readTursoDatasetByDateKeys=async()=>[preview];store.readMarketProjectionBundle=async()=>({activation:a,forecasts:[f]});
 for(const shells of [[],[{...shell,'Game Time':newTip}],[{...shell,Completed:'TRUE'}],
   [{...shell,Status:'POSTPONED'}],[{...shell,Status:'CANCELED'}],[{...shell,'Away Team':'Other'}],
   [{...shell,'Away Score':'0','Home Score':'0'}],[{...shell,'Game Time':'2035-11-25T00:00:00Z'}]]){
   assert.deepEqual(adapter.mergeNcaafPreviews(shells,[preview],now),shells);
   const view=await adapter.applyFootballMarketProjections('NCAAF',{today:date,slateToday:shells,bestPlays:[]},now);
   assert.equal(view.slateToday.length,shells.length);
   for(let i=0;i<shells.length;i++){
    assert.equal(view.slateToday[i]['Game Time'],shells[i]['Game Time']);
    assert.equal(view.slateToday[i]['Away Team'],shells[i]['Away Team']);
    assert.equal(view.slateToday[i]['Projected Home'],undefined);
   }
 }
 const merged=adapter.mergeNcaafPreviews([shell],[preview],now);
 assert.equal(merged[0]['Projected Home'],'30');assert.equal(merged[0]['Game Time'],oldTip);
 assert.equal(merged[0]['Game Date'],date);assert.equal(merged[0].Date,'');
 const rebound={...preview,'Game Time':'2035-11-25T00:00:00Z'};
 assert.deepEqual(adapter.mergeNcaafPreviews([shell],[rebound],now),[shell]);
});

test('NCAAF bowl schedule display clock joins only when its verified source instant agrees',()=>{
 const adapter=require('../lib/footballMarketProjection.ts');
 const date='2026-12-22',now=Date.parse(date+'T14:10:00Z'),captured='2026-12-22T13:00:00Z';
 // Exact public schedule shape and three observed event identities. Native
 // model values below are synthetic test fixtures, not historical forecasts.
 for(const [id,away,home,nativeAway,nativeHome,wall,source] of [
   ['401874409','Delaware','Miami OH','Delaware','Miami (OH)','1:30 PM','2026-12-22T18:30Z'],
   ['401874410','Toledo','GA Southern','Toledo','Georgia Southern','5:00 PM','2026-12-22T22:00Z'],
   ['401874411','Arizona St','Washington','Arizona State','Washington','8:30 PM','2026-12-23T01:30Z']
 ]){
   const shell={Date:date,'Game Date':date,'Game ID':id,'Game Time':wall,'Source Game Time':source,
     'Time Valid':'TRUE',Status:'STATUS_SCHEDULED',Completed:'FALSE','Away Team':away,'Home Team':home,'Away Score':'','Home Score':''};
   const row=standaloneBaseline().original;
   const proof=JSON.parse(row['Matchup Projection JSON']);
   Object.assign(proof,{game_id:id,away_team:nativeAway,home_team:nativeHome,kickoff:source,
     data_as_of:captured,feature_cutoff:captured,latest_history_tip:'2026-12-21T13:00:00Z'});
   const preview={...row,Date:date,'Game ID':id,'Game Time':source,'Away Team':nativeAway,'Home Team':nativeHome,
     'Build Phase':'preview','Build At':captured,'Build Captured At':captured,'Matchup Projection JSON':JSON.stringify(proof)};
   assert(core.normalizeProjectionBaseline('NCAAF',preview,date,source),'fixture has valid standalone projection proof');
   assert(adapter.currentNcaafPreview(preview,[shell],now),id);
   const merged=adapter.mergeNcaafPreviews([shell],[preview],now);
   assert.equal(merged[0]['Projected Home'],preview['Projected Home'],id);
   assert.equal(merged[0]['Projected Away'],preview['Projected Away'],id);
   assert.equal(merged[0]['Game Time'],wall);
   assert.equal(merged[0]['Source Game Time'],source);
   assert.equal(merged[0]['Time Valid'],'TRUE');
   assert.equal(merged[0]['Away Team'],away);
   assert.equal(merged[0]['Home Team'],home);
   assert.equal(merged[0]['Spread Grade'],'Ungraded preview');
   assert.equal(merged[0]['Total Grade'],'Ungraded preview');
   assert(adapter.currentNcaafPreview(preview,merged,now));
   for(const wrong of [
     {...shell,'Time Valid':'FALSE'}, {...shell,'Source Game Time':''},
     {...shell,'Source Game Time':iso(Date.parse(source)+3600000)},
     {...shell,'Source Game Time':iso(Date.parse(source)-86400000)},
     {...shell,'Game Time':'12:30 PM'}, {...shell,Status:'STATUS_IN_PROGRESS'},
     {...shell,'Away Score':'0'}, {...shell,Completed:'TRUE'},
     {...shell,'Away Team':home,'Home Team':away}
   ]) assert.deepEqual(adapter.mergeNcaafPreviews([wrong],[preview],now),[wrong]);
   for(const wrong of [{...preview,'Game Time':wall},{...preview,'Matchup Projection JSON':'{}'}])
     assert.deepEqual(adapter.mergeNcaafPreviews([shell],[wrong],now),[shell]);
   assert.deepEqual(adapter.mergeNcaafPreviews([shell,shell],[preview],now),[shell,shell]);
   assert.deepEqual(adapter.mergeNcaafPreviews([shell],[preview],Date.parse(source)),[shell]);
 }
});

test('uncapped edits change only new NBA/NFL/NCAAF game sizing and old capped rows still validate',()=>{
 for(const sport of ['NBA','NFL','NCAAF']){
  const total=sport==='NBA'?210:50;
  const q=rows(sport,{spread:[point(lock,-10,null,null),point(clock,-18,null,null)],total:[point(lock,total,null,null),point(clock,total+9,null,null)]});
  const a=candidate(sport,{rows:q}),b=candidate(sport,{rows:q,capPolicy:'uncapped-v1'}),r=candidate(sport,{rows:q,capPolicy:'rollback-capped-v1'});
  assert.equal(a.market_tracking.adjustment_cap_policy,undefined);
  assert.equal(b.market_tracking.adjustment_cap_policy,'uncapped-v1');
  assert.equal(r.market_tracking.adjustment_cap_policy,'rollback-capped-v1');
  assert.equal(new Set([a.recordId,b.recordId,r.recordId]).size,3);
  assert.deepEqual([a.market_tracking.spread_adjustment,a.market_tracking.total_adjustment],[4,6]);
  assert.deepEqual([b.market_tracking.spread_adjustment,b.market_tracking.total_adjustment],[8,9]);
  assert.deepEqual([r.market_tracking.spread_adjustment,r.market_tracking.total_adjustment],[4,6]);
  assert.deepEqual(b.market_tracking.capped_comparator,{spread_adjustment:4,total_adjustment:6,projected_home_margin:14,projected_total:total+6});
  assert.deepEqual(b.market_tracking.market_models.total.contributions,a.market_tracking.market_models.total.contributions);
  assert.equal(b.spread_grade,'Ungraded');assert.equal(b.official_pick_eligible,false);
  assert.equal(store.verifiedMarketProjections([a,b,r],activation(sport),clock).length,3);
  const corrupt=structuredClone(b);corrupt.market_tracking.capped_comparator.projected_total++;
  assert.equal(store.verifiedMarketProjections([corrupt],activation(sport),clock).length,0);
  const invalid=rows(sport,{total:[point(lock,total,null,null),point(clock,1-total*2,null,null)]});
  assert.throws(()=>candidate(sport,{rows:invalid,capPolicy:'uncapped-v1'}),/scores must remain positive/);
 }
});
test('cap rollback switch is writer-only and preserves the one-point floor and zero',()=>{
 const scorer=require('../lib/ncaamMarketFlow.ts'),p=policy.MARKET_PROJECTION_PARAMETERS;
 const prior=process.env.EZPZ_MARKET_PROJECTION_CAPS;
 try{
  delete process.env.EZPZ_MARKET_PROJECTION_CAPS;assert.equal(scorer.marketCapPolicyForNewCapture(),'uncapped-v1');
  process.env.EZPZ_MARKET_PROJECTION_CAPS='on';assert.equal(scorer.marketCapPolicyForNewCapture(),'rollback-capped-v1');
  for(const raw of [0,0.1,-0.1])assert.equal(scorer.ncaamMarketAdjustment(100,{policy:p.flow_policy,market:'Total',features:[raw,0,0,0,0,0]},p,'uncapped-v1').adjustment,Math.sign(raw));
 }finally{if(prior===undefined)delete process.env.EZPZ_MARKET_PROJECTION_CAPS;else process.env.EZPZ_MARKET_PROJECTION_CAPS=prior;}
});

for(const sport of ['NBA','NFL','NCAAF']) test(sport+' forward reversal and same-line shadows reproduce both saved directions',()=>{
 const base=baseline(sport),a=activation(sport),input=core.projectionTrackingInputs(base,rows(sport),clock),cap='uncapped-v1';
 const digest=store.projectionDigest(core.projectionFingerprint(base,input,cap));
 const build=(reversed,inputs=input)=>core.buildMarketTrackedProjection(base,inputs,a,clock,digest,cap,reversed);
 const old=build(false),f=build(true),t=f.market_tracking;
 assert.equal(f.modelVersion,policy.trackingModelVersion(sport,true));assert.notEqual(f.recordId,old.recordId);
 for(const [market,shadow,edge] of [['spread',t.original_spread_shadow,f.home_spread_edge],['total',t.original_total_shadow,f.total_edge]]){
  const original=old.market_tracking.market_models[market],applied=t.market_models[market];
  close(shadow.projection,original.projection);close(shadow.adjustment,original.adjustment);
  close(applied.adjustment,-2*original.adjustment);close(applied.projection,original.baseline-2*original.adjustment);
  assert.equal(shadow.applied_side,Math.sign(edge));assert.deepEqual(shadow.contributions,original.contributions);
 }
 close(t.original_spread_shadow.home_line,f.market.home_spread);close(t.original_total_shadow.line,f.market.total);
 close(f.home_score+f.away_score,f.total);close(f.home_score-f.away_score,-f.fair_home_spread);
 assert.deepEqual(t.capped_comparator,old.market_tracking.capped_comparator);assert.equal(f.official_pick_eligible,false);
 assert.equal(store.verifiedMarketProjections([old,f],a,clock).length,2);
 const corrupt=structuredClone(f);corrupt.market_tracking.original_total_shadow.projection++;
 assert(!core.validMarketTrackedProjection(corrupt,a,clock));assert.equal(core.normalizeProjectionBaseline(sport,f,date,iso(tip)),null);
 assert.throws(()=>build(true,{...input,source:'unknown'}));
 const prior=process.env.EZPZ_THREE_SPORT_REVERSAL_DISABLED;
 try{
  delete process.env.EZPZ_THREE_SPORT_REVERSAL_DISABLED;
  assert.equal(policy.reversedMarketForCapture(Date.parse(policy.REVERSED_MARKET_FROM)-1),false);
  assert.equal(policy.reversedMarketForCapture(Date.parse(policy.REVERSED_MARKET_FROM)),true);
  process.env.EZPZ_THREE_SPORT_REVERSAL_DISABLED='1';
  assert.equal(policy.reversedMarketForCapture(clock),false);assert(core.validMarketTrackedProjection(f,a,clock));
 }finally{if(prior===undefined)delete process.env.EZPZ_THREE_SPORT_REVERSAL_DISABLED;else process.env.EZPZ_THREE_SPORT_REVERSAL_DISABLED=prior;}
});

test('football Projections uses matched original shadows once and preserves the canonical row',()=>{
 const view=require('../lib/footballProjectionDisplay.ts').footballProjectionDisplay;
 for(const sport of ['NFL','NCAAF']){
  const row={'Model Version':policy.trackingModelVersion(sport,true),'Game Date':date,'Game Time':'2:00 PM','Source Game Time':new Date(tip).toISOString(),
   'Away Team':'Chicago','Home Team':'Detroit','Projected Margin':'-1','Projected Total':'40','Projected Away':'20.5','Projected Home':'19.5','Market Home Spread':'-1','Market Total':'43'};
  const info={sport,policy:policy.MARKET_PROJECTION_POLICY,status:'applied',adjustment_policy:policy.REVERSED_MARKET_POLICY,
   adjustment_policy_effective_at:policy.REVERSED_MARKET_FROM,baseline_forecast_record_id:core.projectionGameKey(sport,date,'Chicago','Detroit',row['Source Game Time'])+'|base',
   baseline_margin:5,baseline_total:46,spread_adjustment:-6,total_adjustment:-6,
   original_spread_shadow:{baseline:5,adjustment:3,projection:8,home_line:-1},original_total_shadow:{baseline:46,adjustment:3,projection:49,line:43}};
  row['Market Tracking JSON']=JSON.stringify(info);row['Market Tracking Updated At']=new Date(clock).toISOString();
  Object.assign(info,{decision_as_of:new Date(clock).toISOString(),published_at:new Date(clock).toISOString(),baseline_captured_at:new Date(lock).toISOString(),source:'ScoresAndOdds'});
  row['Market Tracking JSON']=JSON.stringify(info);const original=JSON.stringify(row),v=view(row,sport);
  assert.equal(v['Spread Pick'],'Detroit -1');assert.equal(v['Total Pick'],'Over 43');assert.equal(v['Projected Margin'],'11');assert.equal(v['Projected Total'],'52');assert.equal(v['Projected Home'],'31.5');assert.equal(v['Projected Away'],'20.5');
  assert.equal(policy.projectionAdjustments(v).homeSpread,6);assert.equal(JSON.stringify(row),original);
  for(const bad of [{'Market Home Spread':'0'},{'Market Total':'42'},{'Home Team':'Other'},{'Market Tracking JSON':'{}'},{'Projected Total':'41'},{'Model Version':'legacy'}]){
   const r={...row,...bad};assert.strictEqual(view(r,sport),r);
  }
 }
});

test('NBA normal display uses original signed shadows from the selected pretip capture',()=>{
 const sport='NBA',base=baseline(sport),input=core.projectionTrackingInputs(base,rows(sport),clock);
 const f=core.buildMarketTrackedProjection(base,input,activation(sport),clock,store.projectionDigest(core.projectionFingerprint(base,input)),'uncapped-v1',true);
 const game={'Away Team':f.away_team,'Home Team':f.home_team,'Game ID':f.gameId,'Game Time':f.tipoff};
 const {nbaNormalDisplay:view}=require('../lib/normalMarketDisplay.ts'),before=JSON.stringify(f),v=view(f,game);
 close(v.home_margin,f.market_tracking.baseline_margin+2*f.market_tracking.original_spread_shadow.adjustment);
 close(v.total,f.market_tracking.baseline_total+2*f.market_tracking.original_total_shadow.adjustment);
 assert.notStrictEqual(v,f);assert.equal(JSON.stringify(f),before);
 for(const bad of [{...f,market:{...f.market,as_of:f.tipoff}},{...f,lockedAt:f.tipoff},{...f,modelVersion:'legacy'}]) assert.strictEqual(view(bad,game),bad);
 assert.strictEqual(view(f,{...game,'Game ID':'other'}),f);
});

const cfb = require('../lib/ncaafProgressive.ts');
test('NCAAF line model pins the frozen weights and gates on unrounded probability and price',()=>{
 const hash = require('node:crypto').createHash('sha256').update(fs.readFileSync(require.resolve('../lib/config/ncaaf-progressive-v1.json'))).digest('hex');
 assert.equal(hash,cfb.NCAAF_PROGRESSIVE_HASH);
 assert(cfb.qualifiesSpread(.55,null));
 assert(!cfb.qualifiesSpread(.55-1e-10,-110));
 assert(!cfb.qualifiesSpread(.55,-125));
 assert(!cfb.qualifiesSpread(.6,-150));
 assert(cfb.qualifiesSpread(.60001,-150));
 assert.equal(cfb.progressiveStatus(false,tip,clock,clock,true),'pending');
 assert.equal(cfb.progressiveStatus(true,tip,tip-900000,tip-800000,true),'locked');
 assert.equal(cfb.progressiveStatus(true,tip,tip-899999,tip-800000,true),'locked');
 assert.equal(cfb.progressiveStatus(true,tip,tip-960000,tip,true),'ungraded');
 assert.equal(cfb.spreadOutcome('away',3,'14','17'),'Push');
 assert.equal(cfb.spreadOutcome('away',3,14,16),'Win');
 assert.equal(cfb.spreadOutcome('home',-3,14,16),'Loss');
 assert.equal(cfb.spreadOutcome('home',-3,null,16),undefined);
});
function lineFixture(at=tip-960000,final=true){
 const base=standaloneBaseline(),a=activation('NCAAF');
 const quotes=rows('NCAAF',{at,final,spread:[point(lock,-7,39,68),point(at,-6.5,70,44)]});
 const input=core.projectionTrackingInputs(base,quotes,at);
 const digest=store.projectionDigest(core.projectionFingerprint(base,input,'uncapped-v1',true));
 const build=(b=base,i=input)=>core.buildMarketTrackedProjection(b,i,a,at,digest,'uncapped-v1',true,true);
 return {base,a,quotes,input,build};
}
test('NCAAF verified spread replaces the old margin once, keeps the native total and rejects edits',()=>{
 const {base,a,input,build}=lineFixture(),f=build(),p=f.market_tracking.progressive;
 assert.equal(f.modelVersion,cfb.NCAAF_PROGRESSIVE);
 assert.equal(p.status,'locked');assert.equal(p.odds,null);assert.equal(p.side,'home');
 assert.equal(f.spread_pick,'Home -6.5');assert.equal(p.line,-6.5);
 assert.equal(f.total,base.total);assert.equal(f.market_tracking.paper_grades.Spread,null);
 assert.equal(f.eligible_for_posting,false);assert.equal(f.official_pick_eligible,false);
 close(f.home_score-f.away_score,p.margin);close(f.home_score+f.away_score,base.total);
 close(f.home_spread_edge,p.edge);assert.equal(p.push,0);
 assert.equal(store.verifiedMarketProjections([f],a,tip).length,1);
 for (const change of [
   g=>g.market_tracking.progressive.status='pending',g=>g.market_tracking.progressive.probability=.99,
   g=>g.market_tracking.histories.Spread[0].moneyPct++,g=>g.market_tracking.input_digest='0'.repeat(64),
   g=>g.market_tracking.paper_prices.Spread.high=-140,g=>g.market_tracking.baseline.original['Projected Total']='0',
   g=>g.spread_probability_estimate=1,g=>g.spread_pick='Away +6.5',g=>g.market_tracking.progressive.gameId='wrong']){
   const copy=structuredClone(f);change(copy);assert.equal(store.verifiedMarketProjections([copy],a,tip).length,0);
 }
 assert.throws(()=>build({...base,sourceDataset:'game_previews'}));
 assert.throws(()=>build({...base,original:{...base.original,'Game Time':iso(tip+60000)}}));
 assert.throws(()=>build(base,{...input,histories:{...input.histories,Spread:input.histories.Spread.slice(1)}}));
 const bad=structuredClone(input);bad.histories.Spread[0].moneyPct=null;assert.throws(()=>build(base,bad));
 const ui=require('../lib/footballProjectionDisplay.ts').footballProjectionDisplay;
 const row=core.trackedFootballRow(base.original,f,a);
 assert.notEqual(ui(row,'NCAAF'),row);
 for(const field of ['Game ID','Home Team','Market Home Spread','Spread Pick','Projected Total','Spread Probability','Total Pick']){
  const bad={...row,[field]:'0'};assert.equal(ui(bad,'NCAAF'),bad);
 }
 assert.equal(lineFixture(clock,false).build().market_tracking.progressive.status,'pending');
 assert.equal(lineFixture(tip-720000).build().market_tracking.progressive.status,'locked');
 if (process.env.NCAAF_SMOKE) fs.writeFileSync(process.env.NCAAF_SMOKE,JSON.stringify(row));
});

test('NCAAF opt-in records a single pregame decision and preserves it through rollback',async t=>{
 const adapter=require('../lib/footballMarketProjection.ts'),sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,source_hash TEXT,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));CREATE TABLE dataset_manifest(sport TEXT,dataset TEXT,source_workbook TEXT,source_worksheet TEXT,headers_json TEXT,row_count INTEGER,imported_at TEXT,source_kind TEXT,PRIMARY KEY(sport,dataset));`);
 const old={read:db.readTursoDatasetByDateKeys,sql:db.runTursoSql,atomic:db.runTursoAtomicSql,invalidate:db.invalidateTursoDatasetReadCache},queries=[];
 const query=sql=>{queries.push(sql);return sqlite.prepare(sql).all().map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,String(v??'')])));};
 db.runTursoSql=async sql=>sql.map(query);db.runTursoAtomicSql=async sql=>{sqlite.exec('BEGIN IMMEDIATE');try{const out=sql.map(query);sqlite.exec('COMMIT');return out;}catch(e){sqlite.exec('ROLLBACK');throw e;}};
 db.readTursoDatasetByDateKeys=async(s,d,dates)=>sqlite.prepare(`SELECT payload_json FROM dataset_rows WHERE sport=? AND dataset=? AND date_key IN (${dates.map(()=>'?').join(',')})`).all(s,d,...dates).map(r=>JSON.parse(r.payload_json));db.invalidateTursoDatasetReadCache=()=>{};
 t.after(()=>{db.readTursoDatasetByDateKeys=old.read;db.runTursoSql=old.sql;db.runTursoAtomicSql=old.atomic;db.invalidateTursoDatasetReadCache=old.invalidate;sqlite.close();});
 const put=(dataset,items,indexedDate=date)=>{sqlite.prepare('DELETE FROM dataset_rows WHERE sport=? AND dataset=?').run('NCAAF',dataset);items.forEach((r,i)=>sqlite.prepare('INSERT INTO dataset_rows(sport,dataset,row_index,payload_json,date_key,game_key) VALUES(?,?,?,?,?,?)').run('NCAAF',dataset,i+1,JSON.stringify(r),indexedDate,r['Game ID']||'one'));};

 const flag=process.env.EZPZ_NCAAF_PROGRESSIVE;
 t.after(()=>{if(flag===undefined)delete process.env.EZPZ_NCAAF_PROGRESSIVE;else process.env.EZPZ_NCAAF_PROGRESSIVE=flag;});
 const {base,quotes}=lineFixture(),at=tip-960000;
 let now=clock;
 sqlite.function('julianday', x=>(x==='now'?now:Date.parse(x))/86400000);
 put('daily_slate',[base.original]);put('weekly_market_trends',lineFixture(clock,false).quotes);
 const read=async()=> (await store.readMarketProjectionBundle('NCAAF',[date],now)).forecasts[0];
 delete process.env.EZPZ_NCAAF_PROGRESSIVE;
 await adapter.refreshFootballMarketProjections('NCAAF',now);
 assert.equal((await read()).modelVersion,standalone.NCAAF_STANDALONE_TRACKING_MODEL);
 process.env.EZPZ_NCAAF_PROGRESSIVE='1';
 await adapter.refreshFootballMarketProjections('NCAAF',now);
 assert.equal((await read()).market_tracking.progressive.status,'pending');
 put('weekly_market_trends',quotes);now=tip+1;
 await adapter.refreshFootballMarketProjections('NCAAF',at);
 assert.equal((await read()).market_tracking.progressive.status,'pending','database rejects a late insert');
 now=at;
 await adapter.refreshFootballMarketProjections('NCAAF',now);
 const saved=await read();assert.equal(saved.market_tracking.progressive.status,'locked');
 process.env.EZPZ_NCAAF_PROGRESSIVE='0';now+=1000;
 await adapter.refreshFootballMarketProjections('NCAAF',now);
 assert.deepEqual(await read(),saved);
 assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM dataset_rows WHERE market='Final Forecast'").get().n,1);
});

test('NCAAF dual spread retains model 1, requires model 2 on the same exact side and publishes an ungraded line-based total',()=>{
 const {base,a,input}=lineFixture();
 const combo=require('../lib/ncaafCombined.ts');
 const proof=JSON.parse(base.original['Matchup Projection JSON']);
 const prepared={...base,original:{...base.original,'Neutral Site':'False','Conference Game':'True','Matchup Projection JSON':JSON.stringify(proof)}};
 const fixed=(intercept)=>combo.parseCombinedModel(JSON.stringify({intercept,terms:Object.fromEntries(combo.NCAAF_COMBINED_FEATURES.map(k=>[k,[0,1,0]]))}));
 const models={spread:fixed(.5),total:fixed(-.4)};
 const build=(b,m=models,i=input)=>core.buildMarketTrackedProjection(b,i,a,Date.parse(i.observedAt),
   store.projectionDigest(core.projectionFingerprint(b,i,'uncapped-v1',true,true)),'uncapped-v1',true,true,m);
 const f=build(prepared),p=f.market_tracking.progressive;
 assert.equal(p.side,'home');assert.equal(p.line,-6.5);assert.equal(p.status,'locked');
 assert.equal(p.confirmation.policy,combo.NCAAF_COMBINED);
 assert.equal(p.confirmation.homeCover,1/(1+Math.exp(-.5)));
 assert(f.total<input.histories.Total.at(-1).line && f.total!==base.total);
 assert.equal(f.market_tracking.baseline_total,base.total);
 assert.equal(f.total_grade,'Ungraded');assert.equal(f.market_tracking.paper_grades.Total,null);
 assert.equal(f.official_pick_eligible,false);
 assert(core.validMarketTrackedProjection(f,a,tip,models));
 assert(!core.validMarketTrackedProjection(f,a,tip));
 for (const change of [
  t=>t.market_tracking.progressive.confirmation.homeCover=.7,
  t=>t.market_tracking.progressive.lineTotal.projection+=.5,
  t=>t.market_tracking.progressive.status='pending',
  t=>t.market_tracking.paper_grades.Total={tier:'B'},
 ]) {
   const bad=structuredClone(f);change(bad);assert(!core.validMarketTrackedProjection(bad,a,tip,models));
 }
 const view=require('../lib/footballProjectionDisplay.ts').footballProjectionDisplay;
 const publicRow=core.trackedFootballRow(prepared.original,f,a);
 assert.notEqual(view(publicRow,'NCAAF'),publicRow);
 const muted=build(prepared,{...models,spread:fixed(-.5)}).market_tracking.progressive;
 assert.equal(muted.qualifies,true,'model 1 remains independently qualified');assert.equal(muted.status,'ungraded');
 assert.equal(build(prepared,{...models,spread:fixed(.201)}).market_tracking.progressive.status,'locked');
 const overpriced={...input,prices:{...input.prices,Spread:{...input.prices.Spread,high:-125}}};
 assert.equal(build(prepared,{...models,spread:fixed(.201)},overpriced).market_tracking.progressive.status,'ungraded');
 const missing=build({...prepared,original:{...prepared.original,'Conference Game':''}});
 assert.equal(missing.market_tracking.progressive.confirmation.homeCover,null);
 assert.equal(missing.market_tracking.progressive.status,'ungraded');
 assert.equal(missing.market_tracking.progressive.lineTotal,null);
 assert.equal(missing.total,base.total);
});

test('dual NCAAF total: same line, same side, unrounded thresholds, paired time and unchanged spread',()=>{
 const {base,a,input}=lineFixture(), c=require('../lib/ncaafCombined.ts');
 const b={...base,original:{...base.original,'Neutral Site':'False','Conference Game':'True'}};
 const model=(x,fields,matchup=false)=>c.parseCombinedModel(JSON.stringify({intercept:Math.log(x/(1-x)),
   terms:Object.fromEntries(fields.map(k=>[k,[0,1,0]]))}),matchup?true:undefined);
 const M=x=>model(x,c.TOTAL_MATCHUP_FEATURES,true), C=x=>model(x,c.NCAAF_COMBINED_FEATURES);
 const models={spread:C(.60),total:C(.60),totalMatchup:M(.56)};
 const now=Date.parse(input.observedAt);
 const build=(m=models,i=input)=>core.buildMarketTrackedProjection(b,i,a,Date.parse(i.observedAt),
  store.projectionDigest(core.projectionFingerprint(b,i,'uncapped-v1',true,true,!!m.totalMatchup)),'uncapped-v1',true,true,m);
 const odds=(high,low)=>({...input,prices:{...input.prices,Total:{high,low}}});
 const f=build(models,odds(-112,-105)),p=f.market_tracking.progressive;
 assert.equal(p.totalGrade.status,'locked');assert.equal(p.totalGrade.side,'Over');assert.equal(p.totalGrade.odds,-112);
 assert.equal(p.totalGrade.line,input.histories.Total.at(-1).line);
 const historical=build({spread:models.spread,total:models.total},odds(-112,-105));
 assert.equal(historical.market_tracking.progressive.totalGrade,undefined);
 assert.notEqual(f.recordId,historical.recordId);
 assert.equal(f.total,historical.total);
 assert.equal(p.status,historical.market_tracking.progressive.status);
 assert.equal(f.official_pick_eligible,false);
 assert.equal(f.total_grade,'Ungraded','generic legacy grading does not change');
 assert(core.validMarketTrackedProjection(historical,a,now,models));
 assert(core.validMarketTrackedProjection(f,a,now,models));
 const altered=structuredClone(f);altered.market_tracking.progressive.totalGrade.odds=-109;
 assert(!core.validMarketTrackedProjection(altered,a,now,models));
 assert.equal(build({...models,totalMatchup:M(.5499)}).market_tracking.progressive.totalGrade.status,'ungraded');
 assert.equal(build({...models,totalMatchup:M(.42)}).market_tracking.progressive.totalGrade.status,'ungraded');
 assert.equal(build(models,odds(-130,-105)).market_tracking.progressive.totalGrade.status,'ungraded');
 assert.equal(build(models,odds(null,-105)).market_tracking.progressive.totalGrade.odds,null);
 assert.equal(build({...models,total:C(.40),totalMatchup:M(.43)},odds(-140,-112)).market_tracking.progressive.totalGrade.status,'locked');
 assert.equal(c.dualTotalReceipt(p.lineTotal,.56,{high:-112,low:-105},true,tip,tip-899999,tip-899999).status,'locked');
 assert.equal(c.dualTotalReceipt(p.lineTotal,.56,{high:-112,low:-105},true,tip,tip-1200001,tip-1200001).status,'locked');
 assert.equal(c.dualTotalReceipt(p.lineTotal,.56,{high:-112,low:-105},true,tip,tip-1800000,tip-1800000).status,'locked');
 assert.equal(c.dualTotalReceipt(p.lineTotal,.56,{high:-112,low:-105},true,tip,tip-1800001,tip-1800001).status,'ungraded');
 const historicalTip=Date.parse('2026-12-28T20:00:00Z');
 assert.equal(c.dualTotalReceipt(p.lineTotal,.56,{high:-112,low:-105},true,historicalTip,historicalTip-1200001,historicalTip-1200001).status,'ungraded');
 assert.equal(c.dualTotalReceipt(p.lineTotal,.56,{high:-112,low:-105},false,tip,tip-1000000,tip-1000000).status,'pending');
});

test('active NCAAF board shows only verified progressive projections and separates market line from model output',()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{parseHTML}=require('linkedom');
 require.extensions['.tsx']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
   fileName:f,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,jsx:ts.JsxEmit.ReactJSX}
 }).outputText,f);
 const scoreboardHook=require('../app/useNcaafScoreboardLines.ts'),clockHook=require('../app/usePendingGradeClock.ts');
 const old={lines:scoreboardHook.useNcaafScoreboardLines,clock:clockHook.usePendingGradeClock};
 let readAt=clock,lines=[];
 scoreboardHook.useNcaafScoreboardLines=()=>lines;clockHook.usePendingGradeClock=()=>readAt;
 try{
  const Board=require('../app/NcaafModelBoard.tsx').default;
  const render=(rows,day=date,fullSlate=true)=>renderToStaticMarkup(React.createElement(Board,{sport:'NCAAF',fullSlate,rows,groups:[],today:day}));
  const legacy={...native('NCAAF'),'Game Time':iso(tip),'Source Game Time':iso(tip),'Time Valid':'TRUE',
    Status:'STATUS_SCHEDULED',Completed:'FALSE','Build Phase':'preview',
    'Model Version':standalone.NCAAF_STANDALONE_MODEL,'Market Home Spread':'-7','Market Total':'45.5',
    'Spread Pick':'Away +7','Total Pick':'Over 45.5','Spread Edge':'8.5','Total Edge':'9.5'};
  const legacyBefore=JSON.stringify(legacy);
  const missing=render([legacy]);
  assert.match(missing,/Waiting for verified NCAAF inputs/);
  assert.match(missing,/data-primary="false"/);
  assert.match(missing,/Home -7/);assert.match(missing,/O\/U 45\.5/);
  assert.match(missing,/Last saved market line/);
  assert.doesNotMatch(missing,/20\.0|30\.0|Away \+7|Over 45\.5|8\.5 pt edge|9\.5 pt edge|Graded Play|Grade A/);
  assert.equal(JSON.stringify(legacy),legacyBefore);
  lines=[{date,id:'one',tip,observed:clock,away:'Away',home:'Home',spread:-8.5,total:46.5,providerId:'test',sourceUrl:'https://example.test'}];
  const market=render([legacy]);
  assert.match(market,/Home -8\.5/);assert.match(market,/O\/U 46\.5/);assert.match(market,/Market line only/);
  assert.doesNotMatch(market,/Last saved market line|pt edge|Graded Play/);
  const dup=render([legacy,legacy]);assert.doesNotMatch(dup,/Home -8\.5|Home -7|O\/U 46\.5|O\/U 45\.5/);
  readAt=tip+1000;
  const completed=render([{...legacy,Status:'STATUS_FINAL',Completed:'TRUE','Away Score':'24','Home Score':'31'}]);
  assert.match(completed,/No verified pregame projection/);assert.match(completed,/>24</);assert.match(completed,/>31</);
  assert.doesNotMatch(completed,/20\.0|30\.0|Graded Play|pt edge/);
  const older=render([{...legacy,Date:'2026-12-14','Build Phase':'pregame'}],'2026-12-14');
  assert.match(older,/20\.0/);assert.match(older,/30\.0/);assert.doesNotMatch(older,/Waiting for verified NCAAF inputs/);
  for(const [at,final,label] of [[clock,false,'Pending'],[tip-960000,true,'Graded Play']]){
   readAt=at;lines=[];
   const {base,a,build}=lineFixture(at,final),f=build();
   const row=core.trackedFootballRow(base.original,f,a);
   const original=JSON.stringify(row);
   const s=render([row]);
   const {document}=parseHTML(s);
   const tile=document.querySelector('.astraSlateTile');
   assert.ok(tile);
   const scores=tile.querySelectorAll('.nflAstraScore');
   assert.equal(scores[1].querySelector('strong').textContent,Number(row['Projected Away']).toFixed(1));
   assert.equal(scores[2].querySelector('strong').textContent,Number(row['Projected Home']).toFixed(1));
   assert.match(s,new RegExp(label));assert.doesNotMatch(s,/Waiting for verified NCAAF inputs/);
   assert.equal(JSON.stringify(row),original);
   const invalid=render([{...row,'Market Tracking JSON':'{}'}]);
   assert.match(invalid,/Waiting for verified NCAAF inputs/);assert.doesNotMatch(invalid,/Graded Play|pt edge/);
   if(final){
    readAt=tip+1000;
    const finalized={...row,Status:'STATUS_FINAL',Completed:'TRUE','Away Score':'24','Home Score':'31'};
    const archived=render([finalized]);
    assert.match(archived,/Graded Play/);assert.match(archived,/>24</);assert.match(archived,/>31</);
    assert.match(render([finalized],date,false),/Graded Play/);
   }
  }
 } finally {scoreboardHook.useNcaafScoreboardLines=old.lines;clockHook.usePendingGradeClock=old.clock;}
});

test('NCAAF recovers a delayed grade using the last complete archive captured AND persisted before kickoff',async t=>{
 const {base,a}=lineFixture(),recovery=require('../lib/ncaafPregameRecovery.ts'),combo=require('../lib/ncaafCombined.ts');
 const raw=[];
 function quartet(t,line,total,saved=t+1000){
  for(const [market,selection,n,b,m,odds] of [
   ['Spread','Home',line,70,44,-110],['Spread','Away',-line,30,56,-110],
   ['Total','Over',total,63,62,-108],['Total','Under',total,37,38,'']]){
    const payload={Date:date,'Game Time':iso(tip),'Away Team':'Away','Home Team':'Home',Source:'ScoresAndOdds',Market:market,Selection:selection,
      Side:market==='Total'?selection:'',Line:String(n),Odds:String(odds),'Bets %':String(b),'Handle %':String(m),'Snapshot Time ET':iso(t)};
    raw.push({row_index:String(raw.length+1), imported_at:iso(saved), payload_json:JSON.stringify(payload)});
  }
 }
 quartet(lock,-7,50);quartet(tip-630000,-6.5,48.5);
 quartet(tip-60000,-20,80,tip+1000); // late ingestion cannot count
 quartet(tip+10000,-20,90); // live stats cannot count
 const now=tip+180000,inputs=recovery.recoverNcaafInputs(base,raw,now);
 assert(inputs);assert.equal(inputs.observedAt,iso(tip-630000));assert.equal(inputs.prices.Total.high,-108);
 assert.equal(inputs.histories.Total.at(-1).line,48.5);
 assert.equal(inputs.histories.Total.length,2);
 const newer={...base,lockedAt:iso(tip-120000),recordId:'too-late'};
 assert.equal(recovery.selectNcaafRecoveryCandidate([newer],raw,now),null);
 assert.equal(recovery.selectNcaafRecoveryCandidate([newer,base],raw,now).candidate.recordId,base.recordId);

 const make=(p,fields,matchup=false)=>combo.parseCombinedModel(JSON.stringify({intercept:Math.log(p/(1-p)),terms:Object.fromEntries(fields.map(k=>[k,[0,1,0]]))}),matchup);
 const combined={spread:make(.60,combo.NCAAF_COMBINED_FEATURES),total:make(.60,combo.NCAAF_COMBINED_FEATURES),totalMatchup:make(.56,combo.TOTAL_MATCHUP_FEATURES,true)};
 const b={...base,original:{...base.original,'Neutral Site':'False','Conference Game':'True'}};
 const digest=store.projectionDigest(core.projectionFingerprint(b,inputs,'uncapped-v1',true,true,true));
 const f=core.buildMarketTrackedProjection(b,inputs,a,now,digest,'uncapped-v1',true,true,combined);
 assert.equal(f.market_tracking.progressive.totalGrade.status,'locked');
 assert.equal(f.market_tracking.published_at,iso(now));assert.equal(f.market_tracking.decision_as_of,iso(tip-630000));
 assert(core.validMarketTrackedProjection(f,a,now,combined));
 assert.equal(f.official_pick_eligible,false);
 const records=require('../lib/ncaafCurrentRecords.ts').ncaafCurrentRecords([f],[],now);
 assert(records.some(r=>r.market==='Total'&&r.selection==='Over 48.5'&&r.recovered));
 const marked=core.trackedFootballRow(b.original,f,a);
 assert(standalone.standaloneMarketDisplay(marked,f.market_tracking,tip,n=>n.toLowerCase()));
 // Validate the same completed receipt through the actual progressive tile.
 require.extensions['.tsx']=(m,file)=>m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
   compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}
 }).outputText,file);
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const {default:Progressive,checkedSpread}=require('../app/NcaafProgressiveCard.tsx');
 const live={...marked,Status:'STATUS_IN_PROGRESS',Completed:'FALSE'};
 const accepted=checkedSpread(live,date,true);assert.ok(accepted);
 const html=renderToStaticMarkup(React.createElement(Progressive,{row:live,decision:accepted,now,stale:false,time:'8 PM ET',status:'In progress',grades:false}));
 const doc=require('linkedom').parseHTML(html).document;
 assert.match(html,/Recovered pregame lock/);
 assert.match(doc.querySelector('[aria-label="Total projection"]').textContent,/Graded Play.*Over 48\.5/);
 assert.match(doc.querySelector('[aria-label="Spread projection"]').textContent,/pt edge/);
 const tampered=structuredClone(f);tampered.market_tracking.pregame_recovery.rawRows[0].persistedAt=iso(tip+1);
 assert(!core.validMarketTrackedProjection(tampered,a,now,combined));
 const biased=structuredClone(inputs);biased.histories.Total.at(-1).line=25;
 assert.throws(()=>core.buildMarketTrackedProjection(b,biased,a,now,digest,'uncapped-v1',true,true,combined));
 assert.equal(recovery.recoverNcaafInputs(base,raw.filter(r=>JSON.parse(r.payload_json).Selection!=='Under'),now),null);
 // Verify the actual guarded SQL, not just the pure forecast calculation.
 const sql=new DatabaseSync(':memory:'); const old=db.runTursoAtomicSql;
 sql.exec("CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,source_hash TEXT,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));CREATE TABLE dataset_manifest(sport TEXT,dataset TEXT,source_workbook TEXT,source_worksheet TEXT,headers_json TEXT,row_count INTEGER,imported_at TEXT,source_kind TEXT,PRIMARY KEY(sport,dataset));");
 sql.function('julianday',x=>(x==='now'?now:Date.parse(x))/86400000);
 db.runTursoAtomicSql=async statements=>{sql.exec('BEGIN');try{for(const statement of statements)sql.exec(statement);sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}};
 t.after(()=>{db.runTursoAtomicSql=old;sql.close();});
 const insert=sql.prepare("INSERT INTO dataset_rows(sport,dataset,row_index,payload_json,date_key,game_key,imported_at) VALUES('NCAAF',?,?,?,?,?,?)");
 insert.run('daily_slate',1,JSON.stringify(b.original),date,b.gameId,b.lockedAt);
 for(const r of raw)insert.run('odds_snapshot',Number(r.row_index),r.payload_json,date,date+'|away|home',r.imported_at);
 const row={Date:date,'Game Key':'test-game','Game ID':b.gameId,Game:'Away @ Home',Market:'Final Forecast',Selection:f.recordId,'Updated At':f.lockedAt,'Details JSON':JSON.stringify(f)};
 const count=()=>sql.prepare("SELECT COUNT(*) n FROM dataset_rows WHERE dataset='market_projection_updates'").get().n;
 const last=inputs.recovery.rawRows[0];
 sql.prepare("UPDATE dataset_rows SET imported_at=? WHERE dataset='odds_snapshot' AND row_index=?").run(iso(tip+1),last.index);
 await store.appendMarketProjectionRows('NCAAF',policy.MARKET_PROJECTION_UPDATES,[row]);assert.equal(count(),0);
 sql.prepare("UPDATE dataset_rows SET imported_at=? WHERE dataset='odds_snapshot' AND row_index=?").run(last.persistedAt,last.index);
 await store.appendMarketProjectionRows('NCAAF',policy.MARKET_PROJECTION_UPDATES,[row]);assert.equal(count(),1);
 await store.appendMarketProjectionRows('NCAAF',policy.MARKET_PROJECTION_UPDATES,[row]);assert.equal(count(),1);

});
