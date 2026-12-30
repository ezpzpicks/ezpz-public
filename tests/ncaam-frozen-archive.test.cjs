const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const ts=require('typescript');
const {DatabaseSync}=require('node:sqlite');
const {NextRequest}=require('next/server');
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,filename);

const {game,quotes,forecast}=require('./fixtures/ncaam-bucknell-frozen-market.json');
const schedule={...game,Status:'STATUS_SCHEDULED'};
const tip=Date.parse(game['Game Time']), checked=Date.parse('2026-12-08T22:45:33Z');
const deadline=tip-7*60_000;
const iso=clock=>new Date(clock).toISOString();
const turso=require('../lib/tursoStore.ts');
const {advanceNcaamMarkets}=require('../lib/ncaamMarketCore.ts');
const {archiveNcaamFinalMarkets,saveNcaamMarketRows}=require('../lib/ncaamMarketStore.ts');
const {ncaamRestoredHybridGrades}=require('../lib/ncaamRestoredHybridGrades.ts');
const weekly='weekly_market_trends', archive='public_split_snapshots';

function database(t) {
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,source_hash TEXT,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));
    CREATE TABLE dataset_manifest(sport TEXT,dataset TEXT,source_workbook TEXT,source_worksheet TEXT,headers_json TEXT,row_count INTEGER,imported_at TEXT,source_kind TEXT,PRIMARY KEY(sport,dataset));`);
  let clock=checked, beforeWrite=()=>{};
  sqlite.function('strftime',{varargs:true},()=>iso(clock));
  const read=dataset=>sqlite.prepare('SELECT * FROM dataset_rows WHERE dataset=? ORDER BY row_index').all(dataset);
  const payloads=dataset=>read(dataset).map(row=>JSON.parse(row.payload_json));
  const seed=(dataset,rows)=>{
    const statement=sqlite.prepare(`INSERT INTO dataset_rows
      (sport,dataset,row_index,payload_json,date_key,game_key,market,selection,snapshot_time)
      VALUES ('NCAAM',?,?,?,?,?,?,?,?)`);
    let index=read(dataset).length;
    for(const row of rows) statement.run(dataset,++index,JSON.stringify(row),row.Date,row['Game Key'],row.Market||'',row.Selection||'',row['Snapshot Time ET']||'');
  };
  seed('schedule',[schedule]);
  t.mock.method(turso,'runTursoSql',async statements=>statements.map(sql=>sqlite.prepare(sql).all()));
  t.mock.method(turso,'readTursoDatasetByDateKeys',async (_sport,dataset)=>payloads(dataset));
  t.mock.method(turso,'runTursoAtomicSql',async statements=>{
    beforeWrite();
    sqlite.exec('BEGIN IMMEDIATE');
    try { for(const sql of statements) sqlite.exec(sql); sqlite.exec('COMMIT'); }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  });
  t.after(()=>sqlite.close());
  return {sqlite,read,payloads,seed,setClock:value=>{clock=value;},onWrite:callback=>{beforeWrite=callback;}};
}

test('an interrupted collector recovers the exact Bucknell quartet without a new freeze',async t=>{
  const db=database(t);
  db.seed(weekly,quotes);
  const incoming=quotes.map(row=>({...row,'Updated At':iso(checked),'Snapshot Status':'LIVE','Frozen At':''}));
  assert.deepEqual(advanceNcaamMarkets(incoming,quotes,checked),{latest:[],history:[],finals:[]});
  assert.deepEqual(db.read(archive),[]);
  const recover=()=>archiveNcaamFinalMarkets(game.Date,[schedule],checked);
  await recover();
  const original=db.read(archive), freeze=quotes[0]['Frozen At'];
  assert.equal(original.length,4);
  assert.deepEqual(db.payloads(archive),quotes.map(row=>({...row,'Snapshot Time ET':freeze})));
  assert(original.every(row=>row.snapshot_time===freeze && row.imported_at===iso(checked)));
  db.setClock(checked+60_000);
  await recover();
  assert.deepEqual(db.read(archive),original);
  assert.deepEqual(db.payloads(weekly),quotes);
  assert.deepEqual(db.read('odds_snapshot'),[]);
  assert.equal(db.sqlite.prepare('SELECT row_count FROM dataset_manifest WHERE dataset=?').get(archive).row_count,4);
});

test('source ambiguity, a partial or conflicting archive, and an expired window fail closed',async t=>{
  const change=fields=>quotes.map((row,i)=>i===0?{...row,...fields}:row);
  const invalid={
    'missing side':quotes.slice(1),
    'duplicate side':[...quotes.slice(1),quotes[1]],
    'wrong team ID':change({'Away Team ID':'100'}),
    'wrong kickoff':change({'Game Time':'2026-12-08T23:01:00Z'}),
    'wrong game key':change({'Game Key':game['Game Key']+'|previous'}),
    'different observation time':change({'Updated At':iso(checked)}),
    'unfrozen quote':change({'Snapshot Status':'LIVE'}),
    'wrong provider':change({Source:'ESPN'}),
    'invalid quote':change({Line:'10.5'}),
    'missing movement history':change({'Details JSON':'{"movementHistory":[]}'})
  };
  for(const [name,rows] of Object.entries(invalid)) await t.test(name,async st=>{
    const db=database(st);
    db.seed(weekly,rows);
    await archiveNcaamFinalMarkets(game.Date,[schedule],checked);
    assert.deepEqual(db.read(archive),[]);
  });
  for(const existing of [[quotes[0]],change({Line:'14.5'})]) await t.test('existing archive is preserved',async st=>{
    const db=database(st);
    db.seed(weekly,quotes);
    db.seed(archive,existing);
    const before=db.read(archive);
    await archiveNcaamFinalMarkets(game.Date,[schedule],checked);
    assert.deepEqual(db.read(archive),before);
  });
  await t.test('the actual write clock enforces the inclusive T−7 deadline',async st=>{
    const db=database(st);
    db.seed(weekly,quotes);
    for(const clock of [deadline+1,tip,tip+1]) {
      db.setClock(clock);
      await archiveNcaamFinalMarkets(game.Date,[schedule],deadline);
      assert.deepEqual(db.read(archive),[]);
    }
    db.setClock(deadline);
    await archiveNcaamFinalMarkets(game.Date,[schedule],deadline+1);
    assert.deepEqual(db.read(archive),[]);
    await archiveNcaamFinalMarkets(game.Date,[schedule],deadline);
    assert.equal(db.read(archive).length,4);
  });
});

test('the write transaction rechecks the source and blocks a concurrent refreeze',async t=>{
  const db=database(t);
  db.seed(weekly,quotes);
  db.onWrite(()=>db.sqlite.prepare('UPDATE dataset_rows SET payload_json=? WHERE dataset=? AND row_index=1')
    .run(JSON.stringify({...quotes[0],Line:'12.5'}),weekly));
  await archiveNcaamFinalMarkets(game.Date,[schedule],checked);
  assert.deepEqual(db.read(archive),[]);
  db.onWrite(()=>{});
  db.sqlite.prepare('UPDATE dataset_rows SET payload_json=? WHERE dataset=? AND row_index=1').run(JSON.stringify(quotes[0]),weekly);
  const before=db.read(weekly);
  const later=checked+5*60_000;
  await saveNcaamMarketRows(weekly,quotes.map(row=>({...row,'Updated At':iso(later),'Frozen At':iso(later)})));
  assert.deepEqual(db.read(weekly),before);
});

test('a schedule change under the write lock blocks the entire quartet',async t=>{
  const db=database(t);
  db.seed(weekly,quotes);
  db.onWrite(()=>db.sqlite.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='schedule'")
    .run(JSON.stringify({...schedule,Status:'STATUS_IN_PROGRESS'})));
  await archiveNcaamFinalMarkets(game.Date,[schedule],checked);
  assert.deepEqual(db.read(archive),[]);
});

test('the dated Bucknell exception is exact, read-only and independent of the final score',()=>{
  const restored=(options={})=>ncaamRestoredHybridGrades(options.date??game.Date,options.games??[game],
    options.quotes??quotes,options.forecasts??[forecast],options.published??[],options.now??tip+1);
  const [card]=restored();
  assert.equal(card.restoredAfterTip,true);
  assert.equal(card.publishedAt,undefined);
  assert.equal(card.policy,undefined);
  assert.equal(card.evidence.preTipBoardSha256,'dc01bee49f2a2bb2612114beb524d96fb1a231cb60fbf56a7ce4cea895ba7531');
  assert.deepEqual(card.markets.map(m=>[m.market,m.grade,m.pick,m.line,m.change]),[['Spread','B','Bucknell Bison +4.5',4.5,2]]);
  for(const scores of [[62,64],[72,65]]) {
    assert.deepEqual(restored({games:[{...game,Status:'STATUS_FINAL',Completed:'TRUE','Away Score':String(scores[0]),'Home Score':String(scores[1])}]}),[card]);
  }
  for(const options of [
    {now:tip-1},{date:'2026-12-09'},{games:[{...game,Status:'STATUS_POSTPONED'}]},
    {games:[{...game,'Home Team ID':'100'}]},{games:[game,game]},{quotes:quotes.slice(1)},
    {quotes:quotes.map((r,i)=>i?r:{...r,'Opening Line':'5.5'})},
    {forecasts:[{...forecast,recordId:forecast.recordId+'-different'}]},
    {forecasts:[{...forecast,market_tracking:{...forecast.market_tracking,baseline_forecast_record_id:'different'}}]},
    {published:[{...card,publishedAt:iso(checked)}]},
  ]) assert.deepEqual(restored(options),[]);
});

test('the exact-date board API keeps the restoration separate from publication and records',async t=>{
  const gradeStore=require('../lib/ncaamPublicGradeStore.ts');
  const published=[];
  const records=[{date:'2026-12-07',market:'Spread',grade:'A',result:'W'}];
  t.mock.method(Date,'now',()=>tip+1);
  t.mock.method(turso,'readTursoDatasetByDateKeys',async (_sport,dataset)=>dataset==='schedule'?[game]:dataset===weekly?quotes:[]);
  t.mock.method(turso,'runTursoAtomicSql',()=>{throw new Error('The board must remain read-only');});
  t.mock.method(turso,'runTursoSql',async statements=>statements.map(s=>{
    assert.match(s,/ncaam_primary_spreads_v1/);
    return [];
  }));
  t.mock.method(gradeStore,'readPublicHybridGrades',async()=>published);
  t.mock.method(gradeStore,'readFlipRecords',async()=>records);
  t.mock.method(gradeStore,'flipActivation',async()=>undefined);
  t.mock.method(require('../lib/ncaamForecasts.ts'),'readNcaamForecastBundle',async()=>({forecasts:[forecast],baseline:[],activation:null}));
  t.mock.method(require('../lib/ncaamAnalysis.ts'),'readNcaamAnalysis',async()=>({archiveDates:[],leaderboard:[],tests:{}}));
  t.mock.method(require('../lib/ncaamAnalysisCore.ts'),'buildNcaamSignals',()=>({board:{sides:[]},plays:[],tests:{}}));
  t.mock.method(require('../lib/ncaamSos.ts'),'loadNcaamSos',async()=>null);
  t.mock.method(require('../lib/ncaamLineups.ts'),'readNcaamSavedLineups',async()=>[]);
  t.mock.method(require('../lib/situationStore.ts'),'attachSituationBoard',async board=>board);
  t.mock.method(require('../lib/signalPicks.ts'),'signalEzpzPayload',()=>({aiPicks:[],aiPickRecordRows:[],ezpzRecords:{overall:{},last7Days:{}}}));
  const {GET}=require('../app/api/ncaam-public-data/route.ts');
  const request=()=>GET(new NextRequest(`https://example.test/api/ncaam-public-data?date=${game.Date}`));
  const response=await request(), board=await response.json();
  assert.equal(response.status,200,board.error);
  assert.equal(board.ncaamMarket.restoredHybridGrades[0].markets[0].pick,'Bucknell Bison +4.5');
  assert.deepEqual(board.ncaamMarket.publicHybridGrades,[]);
  assert.deepEqual(board.ncaamMarket.flipRecords,records);
  assert.deepEqual(board.ncaamMarket.modelPlays,[]);
  assert.deepEqual(board.aiPicks,[]);
  const {restoredAfterTip,evidence,...ordinary}=board.ncaamMarket.restoredHybridGrades[0];
  published.push({...ordinary,policy:'ncaam-public-same-line-flips-v2',publishedAt:iso(checked)});
  const ordinaryBoard=await (await request()).json();
  assert.deepEqual(ordinaryBoard.ncaamMarket.restoredHybridGrades,[]);
  assert.deepEqual(ordinaryBoard.ncaamMarket.publicHybridGrades,published);
});

// Fixture revision regression coverage runs with the existing archive CI suite.
require("./ncaam-fixture-recovery.test.cjs");
