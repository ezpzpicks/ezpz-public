const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript');
const {DatabaseSync}=require('node:sqlite');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,f);
const turso=require('../lib/tursoStore.ts');
const {fixtureRecoverySchema,fixtureRevisionSql,revisedFixture,validFixtureWitness,recoverNcaamFixtures,readRevisionMarketSeed}=require('../lib/ncaamFixtureRecovery.ts');
const {fixtureForecastMatches}=require('../lib/ncaamFixtureIdentity.ts');
const {advanceNcaamMarkets,ncaamMarketReferenceReady}=require('../lib/ncaamMarketCore.ts');
const {verifiedNcaamFrozenMarket}=require('../lib/ncaamFrozenMarket.ts');
const {saveNcaamMarketRows}=require('../lib/ncaamMarketStore.ts');
const date='2026-12-29', key=date+'|ncaam|401921196', iso=n=>new Date(n).toISOString();
const oldTip='2026-12-30T00:00:00Z', newTip='2026-12-30T00:30:00Z';
const observed=Date.parse('2026-12-30T00:06:00Z'), fresh=Date.parse('2026-12-30T00:10:00Z');
const old={Date:date,'Game Key':key,'Game ID':'401921196','Game Time':oldTip,'Away Team':'Iona Gaels','Home Team':'Merrimack Warriors',
  'Away Team ID':'314','Home Team ID':'2771',Status:'STATUS_SCHEDULED',Completed:'FALSE','Away Score':'','Home Score':'',
  'Neutral Site':'false','Venue ID':'1218','Venue Name':'Lawler Arena','Schedule Observed At':'2026-12-29T23:50:00Z',
  Season:'2027',Source:'ESPN NCAAM schedule; ScoresAndOdds market lines',Game:'Iona Gaels @ Merrimack Warriors'};
const next={...old,'Game Time':newTip,'Venue ID':'9012','Venue Name':'Kennedy Family Athletic Complex','Schedule Observed At':iso(observed)};
const sourceUrl='https://www.scoresandodds.com/ncaab/consensus-picks?date='+date;
const quote='2026-12-29T23:40:00.000Z',opening='2026-12-29T12:00:00.000Z';
const quotes=[['Spread',old['Away Team'],'',2.5,50,40],['Spread',old['Home Team'],'',-2.5,50,60],['Total','Over','Over',145.5,60,65],['Total','Under','Under',145.5,40,35]].map(([market,selection,side,line,bets,money])=>{
 const point=snapshotTime=>({snapshotTime,line,betsPct:bets,moneyPct:money,odds:'-110'});
 return {...old,Market:market,Selection:selection,Side:side,Line:String(line),Odds:'-110',
  'Current Bets %':String(bets),'Current Handle %':String(money),'Opening Line':String(line),
  'Opening Bets %':String(bets),'Opening Handle %':String(money),'First Tracked At':opening,'Updated At':quote,
  'Snapshot Status':'FINAL_PREGAME','Frozen At':quote,Source:'ScoresAndOdds','Source URL':sourceUrl,
  'Market Policy':'ncaam-scoresandodds-2026-11-01-v1','Details JSON':JSON.stringify({movementHistory:[point(opening),point(quote)],policy:'ncaam-scoresandodds-2026-11-01-v1'})};
});
function setup(t) {
 const db=new DatabaseSync(':memory:'); let clock=observed;
 db.function('strftime',{varargs:true},()=>iso(clock));
 db.exec(`CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,source_hash TEXT,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));
 CREATE TABLE dataset_manifest(sport TEXT,dataset TEXT,source_workbook TEXT,source_worksheet TEXT,headers_json TEXT,row_count INTEGER,imported_at TEXT,source_kind TEXT,PRIMARY KEY(sport,dataset));`);
 for(const sql of fixtureRecoverySchema)db.exec(sql);
 db.exec('CREATE TABLE ezpz_publishing_journal_v1(sport TEXT, payload_json TEXT)');
 db.prepare('INSERT INTO ezpz_publishing_journal_v1 VALUES(?,?)').run('NCAAM',JSON.stringify({eventId:'401921196',pick:{line:2.5,result:'PENDING'}}));
 function seed(dataset,rows){
  let i=db.prepare('SELECT COALESCE(MAX(row_index),0) AS n FROM dataset_rows WHERE dataset=?').get(dataset).n;
  for (const r of rows) db.prepare('INSERT INTO dataset_rows VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('NCAAM',dataset,++i,JSON.stringify(r),'source-hash',r.Date,r['Game Key'],r.Game||'',r.Market||'',r.Selection||'',r.Status||'',r['Frozen At']||'',quote);
 }
 const rows=(dataset)=>db.prepare('SELECT * FROM dataset_rows WHERE dataset=? ORDER BY row_index').all(dataset);
 const payloads=(dataset)=>rows(dataset).map(r=>JSON.parse(r.payload_json));
 const execute=statements=>{db.exec('BEGIN IMMEDIATE');try {for(const s of statements)db.exec(s);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}};
 t.mock.method(turso,'runTursoSql',async ss=>ss.map(s=>db.prepare(s).all()));
 t.mock.method(turso,'runTursoAtomicSql',async ss=>execute(ss));
 t.mock.method(turso,'readTursoDatasetByDateKeys',async (_s,d)=>payloads(d));
 seed('schedule',[old]);
 seed('weekly_market_trends',quotes);seed('public_split_snapshots',quotes);
 seed('odds_snapshot',quotes);seed('ncaam_primary_spreads_v1',[{...old,Market:'Enrolled'},{...old,Market:'Locked'}]);
 seed('ncaam_market_projection_updates',[{...old,Market:'Forecast',Selection:'old'}]);
 seed('ncaam_public_flip_grades_v2',[{...old,Market:'Published'}]);
 seed('ncaam_model_forecasts',[{...old,Market:'Forecast',Selection:'baseline'}]);
 seed('weekly_market_trends',[{...quotes[0],'Game Key':date+'|ncaam|999999999','Game ID':'999999999'}]);
 db.prepare('INSERT INTO ncaam_totals_forward_decisions VALUES(?,?,?,?,?,?,?,?)').run('ncaam-totals-1.0.0','401921196',date,key,oldTip,quote,'track',JSON.stringify({old:'immutable'}));
 t.after(()=>db.close());return {db,seed,rows,payloads,execute,clock:n=>{clock=n}};
}
const witness={header:{id:"401921196",competitions:[{id:'401921196',date:newTip,neutralSite:false,status:{type:{name:'STATUS_SCHEDULED',state:'pre',completed:false}},competitors:[{homeAway:'away',team:{id:'314'}},{homeAway:'home',team:{id:'2771'}}]}]},gameInfo:{venue:{id:'9012'}}};
test('same ordered game, changed tip plus venue are independently witnessed; started, ambiguous, stale or unknown rejected',()=>{
 assert(revisedFixture(old,next,observed));
 assert(validFixtureWitness(next,witness,observed));
 for(const change of [{'Home Team ID':'99'}, {Status:'STATUS_IN_PROGRESS'}, {'Venue ID':''}, {'Game Time':oldTip,'Venue ID':'1218'}, {'Neutral Site':''}])assert(!revisedFixture(old,{...next,...change},observed));
 assert(!revisedFixture({...old,Status:'STATUS_FINAL',Completed:'TRUE'},next,observed));
 assert(!validFixtureWitness(next,{...witness,gameInfo:{venue:{id:'1218'}}},observed));
 assert(!validFixtureWitness(next,witness,Date.parse(newTip)));
 const playing=structuredClone(witness);playing.header.competitions[0].status.type.state='in';
 assert(!validFixtureWitness(next,playing,observed));
});
test('atomic revision archives exact active evidence, preserves unrelated rows/history/baselines, retry is idempotent',async t=>{
 const d=setup(t), previous=d.rows('weekly_market_trends').filter(r=>r.game_key===key);
 const tx=fixtureRevisionSql(old,next,observed);
 d.execute(tx.statements);
 const active=d.payloads('schedule')[0];
 assert.equal(active['Fixture Revision'],tx.revision);assert.equal(active['Game Time'],newTip);
 assert.equal(d.rows('weekly_market_trends').length,1);assert.equal(d.rows('odds_snapshot').length,4);
 assert.equal(d.rows('ncaam_primary_spreads_v1').length,0);assert.equal(d.rows('ncaam_model_forecasts').length,1);
 assert.equal(d.db.prepare('SELECT payload_json FROM ezpz_publishing_journal_v1').get().payload_json,JSON.stringify({eventId:'401921196',pick:{line:2.5,result:'PENDING'}}));
 const archive=d.db.prepare('SELECT * FROM ncaam_fixture_superseded_rows_v1 WHERE dataset=? ORDER BY CAST(original_key AS INTEGER)').all('weekly_market_trends');
 assert.deepEqual(archive.map(x=>JSON.parse(x.original_json)),previous.map(x=>({...x})));
 assert.equal(d.db.prepare('SELECT COUNT(*) n FROM ncaam_totals_forward_decisions').get().n,0);
 assert.equal(d.db.prepare("SELECT COUNT(*) n FROM ncaam_fixture_superseded_rows_v1 WHERE dataset='ncaam_totals_forward_decisions'").get().n,1);
 const count=d.db.prepare('SELECT COUNT(*) n FROM ncaam_fixture_superseded_rows_v1').get().n;
 d.execute(tx.statements); assert.equal(d.db.prepare('SELECT COUNT(*) n FROM ncaam_fixture_superseded_rows_v1').get().n,count);
 // Old, concurrent market writer cannot recreate superseded state.
 d.clock(fresh);await saveNcaamMarketRows('weekly_market_trends',quotes);
 assert.equal(d.rows('weekly_market_trends').length,1);
 await saveNcaamMarketRows('schedule',[old]);assert.equal(d.payloads('schedule')[0]['Game Time'],newTip);
 const seed=await readRevisionMarketSeed([active]);assert.equal(seed.length,4);
 const incoming=seed.map(r=>({...r,'Game Time':newTip,'Fixture Revision':tx.revision,'Fixture Revision At':iso(observed),
   'Updated At':iso(fresh),'Frozen At':'','Snapshot Status':'LIVE'}));
 // Fresh revised baseline and enrollment must already be verified by collector.
 const pending=advanceNcaamMarkets(incoming,seed,fresh,{gameKeys:new Set(),errors:[]},new Set(),new Set([key]));
 assert.equal(pending.finals.length,0);assert.equal(pending.latest.length,4);
 const ready=advanceNcaamMarkets(incoming,seed,fresh,{gameKeys:new Set(),errors:[]},new Set([key]),new Set([key]));
 assert.equal(ready.finals.length,4);assert.equal(ready.finals[0]['Frozen At'],iso(fresh));
 assert.equal(JSON.parse(ready.finals[0]['Details JSON']).movementHistory[0].snapshotTime,opening);
 assert(verifiedNcaamFrozenMarket(active,ready.finals));
 assert(!verifiedNcaamFrozenMarket(active,seed));
});
test('fixture-specific failure and expired database clock cannot reopen old states',async t=>{
 const d=setup(t);
 let result=await recoverNcaamFixtures([next],observed,async()=>false);
 assert.equal(result.rejected.has(old['Game ID']),true);
 assert.equal(d.rows('weekly_market_trends').length,5);
 d.clock(Date.parse(newTip));const tx=fixtureRevisionSql(old,next,observed);d.execute(tx.statements);
 assert.equal(d.rows('weekly_market_trends').length,5);
 assert.equal(d.db.prepare('SELECT COUNT(*) n FROM ncaam_fixture_revisions_v1').get().n,0);
});
test('venue-only and clock-only revisions require fresh exact revision-aware baseline; no neutral inference',()=>{
 const venueOnly={...next,'Game Time':'2026-12-30T01:00:00Z'}, previous={...old,'Game Time':venueOnly['Game Time']};
 assert(revisedFixture(previous,venueOnly,observed));assert(revisedFixture(old,{...next,'Venue ID':old['Venue ID']},observed));
 const {revised}=fixtureRevisionSql(old,next,observed);
 const base={fixture_revision:revised['Fixture Revision'],fixture_venue_id:'9012',tipoff:newTip,neutral_site:false,home_id:'2771',away_id:'314',schedule_observed_at:iso(observed+1000),lockedAt:iso(observed+2000)};
 assert(fixtureForecastMatches(revised,base));
 for(const change of [{fixture_revision:''},{fixture_venue_id:'1218'},{tipoff:oldTip},{neutral_site:true},{schedule_observed_at:quote}])assert(!fixtureForecastMatches(revised,{...base,...change}));
});


test('short-history revised fixture can freeze at standard window without relaxing totals',()=>{
 const tip=Date.parse('2026-12-31T22:00:00Z'), game={...next,'Game Time':iso(tip),'Fixture Revision':'signed-revision'};
 assert.equal(ncaamMarketReferenceReady(game,tip-25*60000,false),false);
 assert.equal(ncaamMarketReferenceReady(game,tip-19*60000,false),true);
 assert.equal(ncaamMarketReferenceReady(game,tip-9*60000,false),false);
 assert.equal(ncaamMarketReferenceReady(game,tip,false),false);
 assert.equal(ncaamMarketReferenceReady({...game,'Fixture Revision':''},tip-19*60000,false),false);
 assert.equal(ncaamMarketReferenceReady(game,tip-25*60000,true),true);
});

test('verified adjacent-date rotation archives the old active grade and blocks stale old-date writers',async t=>{
 const d=setup(t), now=Date.parse('2026-12-30T05:10:00Z'), newDate='2026-12-30', newKey=newDate+'|ncaam|401921196';
 const changed={...next,Date:newDate,'Game Key':newKey,'Game Time':'2026-12-30T06:00:00Z','Schedule Observed At':iso(now)};
 d.clock(now);
 const f=require('../lib/ncaamFixtureRecovery.ts');
 assert(f.revisedDateFixture(old,changed,now));
 const tx=f.fixtureDateRevisionSql(old,changed,now);
 d.execute(tx.statements);
 const a=d.payloads('schedule').find(x=>x.Date===date),b=d.payloads('schedule').find(x=>x.Date===newDate);
 assert.equal(a.Status,'STATUS_POSTPONED');assert.equal(a['Rescheduled To'],newDate);assert.equal(b['Fixture Revision'],tx.revision);
 assert.equal(d.rows('weekly_market_trends').length,1);assert.equal(d.rows('odds_snapshot').length,4);
 assert.equal(d.db.prepare('SELECT COUNT(*) n FROM ncaam_totals_forward_decisions').get().n,0);
 assert.equal(d.db.prepare('SELECT COUNT(*) n FROM ezpz_publishing_journal_v1').get().n,1);
 const n=d.db.prepare('SELECT COUNT(*) n FROM ncaam_fixture_superseded_rows_v1').get().n;
 d.execute(tx.statements);assert.equal(d.db.prepare('SELECT COUNT(*) n FROM ncaam_fixture_superseded_rows_v1').get().n,n);
 await saveNcaamMarketRows('schedule',[{...old,'Schedule Observed At':iso(now+1)}]);
 assert.equal(d.payloads('schedule').find(x=>x.Date===date).Status,'STATUS_POSTPONED');
 const result=await recoverNcaamFixtures([changed],now+1000,async()=>true);
 assert.equal(result.rejected.size,0);assert.equal(result.schedule[0]['Fixture Revision'],tx.revision);
});
test('date move honors verified pregame identity and preserves settled or populated destination evidence',t=>{
 const d=setup(t), now=Date.parse('2026-12-30T05:10:00Z'), newDate='2026-12-30', newKey=newDate+'|ncaam|401921196';
 const changed={...next,Date:newDate,'Game Key':newKey,'Game Time':'2026-12-30T06:00:00Z','Schedule Observed At':iso(now)};
 d.clock(now);
 const f=require('../lib/ncaamFixtureRecovery.ts');
 assert(!f.revisedDateFixture({...old,Completed:'TRUE',Status:'STATUS_FINAL'},changed,now));
 assert(!f.revisedDateFixture(old,{...changed,'Away Team ID':'x'},now));
 assert(!f.revisedDateFixture(old,changed,Date.parse(changed['Game Time'])));
 // Destination may have been discovered as tomorrow's schedule already.
 d.seed('schedule',[changed]);
 d.seed('weekly_market_trends',[{...quotes[0],Date:newDate,'Game Key':newKey,'Game Time':changed['Game Time']}]);
 d.execute(f.fixtureDateRevisionSql(old,changed,now,changed).statements);
 assert.equal(d.rows('weekly_market_trends').length,6);assert.equal(d.payloads('schedule')[0].Status,'STATUS_SCHEDULED');
});
test('collector rotates a verified changed Eastern date using destination schedule and never reanimates old date',async t=>{
 const d=setup(t), now=Date.parse('2026-12-30T05:10:00Z'), newDate='2026-12-30', newKey=newDate+'|ncaam|401921196';
 const changed={...next,Date:newDate,'Game Key':newKey,'Game Time':'2026-12-30T06:00:00Z','Schedule Observed At':iso(now)};
 d.clock(now);d.seed('schedule',[changed]);
 const denied=await recoverNcaamFixtures([changed],now,async()=>false);
 assert(denied.rejected.has(old['Game ID']));assert.equal(d.rows('weekly_market_trends').length,5);
 const ok=await recoverNcaamFixtures([changed],now,async()=>true);
 assert.equal(ok.rejected.size,0);assert(ok.schedule[0]['Fixture Revision']);
 assert.equal(d.rows('weekly_market_trends').length,1);
 assert.equal(d.payloads('schedule').find(x=>x.Date===date).Status,'STATUS_POSTPONED');
 const stale=await recoverNcaamFixtures([old],now+1000,async()=>false);
 assert(stale.rejected.has(old['Game ID']));assert.equal(d.payloads('schedule').find(x=>x.Date===date).Status,'STATUS_POSTPONED');
});
test('cross-date rotation refuses old settled spread evidence',t=>{
 const d=setup(t), now=Date.parse('2026-12-30T05:10:00Z'), day='2026-12-30';
 const changed={...next,Date:day,'Game Key':day+'|ncaam|401921196','Game Time':'2026-12-30T06:00:00Z','Schedule Observed At':iso(now)};
 d.clock(now);d.seed('ncaam_primary_spreads_v1',[{...old,Market:'Settled',Result:'W'}]);
 d.execute(require('../lib/ncaamFixtureRecovery.ts').fixtureDateRevisionSql(old,changed,now).statements);
 assert.equal(d.rows('ncaam_primary_spreads_v1').length,3);assert.equal(d.rows('schedule').length,1);
});
