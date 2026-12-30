const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ts = require('typescript');
const recovery = require('./load-typescript.cjs')(path.join(__dirname,'../lib/gameRecoveryDiagnostics.ts'));
const { NextRequest } = require('next/server');

function cron(options = {}) {
  const calls = [], saved = [], deferred = [], investigations = [];
  const api = {};
  const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../app/api/cron/nba-market/route.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const collect = sport => async () => {
    calls.push(sport);
    if (options[`${sport}Error`]) throw new Error('provider unavailable');
    return { ok: true, sport, refreshCompleted: !options.partial, recoveryCandidates:options.recoveryCandidates || [] };
  };
  const imports = {
    'next/server': {...require('next/server'),after:fn=>deferred.push(fn)},
    '../../../../lib/tursoStore': { withTursoReadCache: fn => fn() },
    '../../../../lib/gameRecoveryDiagnostics': {...recovery,investigatePublicGameFailures:async(sport,candidates)=>investigations.push({sport,candidates})},
    '../../../../lib/nbaMarket': { collectNbaMarket: collect('NBA') },
    '../../../../lib/ncaamMarket': { collectNcaamMarket: collect('NCAAM') },
    '../../../../lib/nbaAnalysis': { migrateNbaConsolidation: async () => ({ ok: true }) },
    '../../../../lib/ncaamAnalysis': { migrateNcaamConsolidation: async () => ({ ok: true }) },
    '../../../../lib/nbaMarketCore': { nbaDate: () => '2026-11-02' },
    '../../../../lib/scheduledMarketRefresh': {
      scheduledMarketRefresh: async sport => ({ due: options.skip !== sport, intervalMinutes: 30, policy: '30m-until-90m-v1' }),
      recordScheduledMarketRefresh: async sport => saved.push(sport),
    },
  };
  vm.runInNewContext(source, { exports: api, Date, console: { error() {} }, process: { env: { CRON_SECRET: 'test', VERCEL_ENV: 'production' } },
    require: name => { assert(name in imports, name); return imports[name]; } });
  const request = (authorized, query = '') => new NextRequest('https://example.test/api/cron/nba-market' + query,
    authorized ? { headers: { authorization: 'Bearer test' } } : {});
  return { get: (authorized, query) => api.GET(request(authorized, query)), calls, saved, deferred, investigations };
}

test('only authorized partial collection schedules its exact-game post-response investigation',async()=>{
  const candidates=[{gameId:'401910210',date:'2026-12-28',category:'market_missing'}];
  const run=cron({partial:true,recoveryCandidates:candidates});
  assert.equal((await run.get(false,'?sport=NBA')).status,401);
  assert.equal(run.deferred.length,0);
  assert.equal((await run.get(true,'?sport=NBA')).status,200);
  assert.equal(run.deferred.length,1);
  assert.equal(run.investigations.length,0);
  await run.deferred[0]();
  assert.deepEqual(run.investigations,[{sport:'NBA',candidates}]);
  const dry=cron({partial:true,recoveryCandidates:candidates});
  assert.equal((await dry.get(true,'?sport=NCAAM&dryRun=1')).status,200);
  assert.equal(dry.deferred.length,0);
});
test('the existing basketball cron collects and saves NCAAM without enabling official selections', async () => {
  const run = cron();
  assert.equal((await run.get(false)).status, 401);
  assert.deepEqual(run.calls, []);
  const response = await run.get(true), body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ncaam.ok, true);
  assert.deepEqual(run.calls, ['NBA', 'NCAAM']);
  assert.deepEqual(run.saved, ['NBA', 'NCAAM']);
});

test('one basketball provider failure cannot skip the other sport and remains visible to cron monitoring', async () => {
  for (const sport of ['NBA', 'NCAAM']) {
    const run = cron({ [`${sport}Error`]: true });
    const response = await run.get(true), body = await response.json();
    assert.equal(response.status, 500);
    assert.equal(body.ok, false);
    assert.deepEqual(run.calls, ['NBA', 'NCAAM']);
    assert.deepEqual(run.saved, [sport === 'NBA' ? 'NCAAM' : 'NBA']);
    assert.equal(body.ncaam.ok, sport !== 'NCAAM');
  }
});

test('NCAAM obeys its independent refresh clock and incomplete saves never advance source freshness', async () => {
  const skipped = cron({ skip: 'NCAAM' });
  assert.equal((await skipped.get(true)).status, 200);
  assert.deepEqual(skipped.calls, ['NBA']);
  assert.deepEqual(skipped.saved, ['NBA']);
  const partial = cron({ partial: true });
  await partial.get(true);
  assert.deepEqual(partial.calls, ['NBA', 'NCAAM']);
  assert.deepEqual(partial.saved, []);
});

test('the NCAAM collector attempts archive and grade publication before ancillary odds writes',async()=>{
  const source=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/ncaamMarket.ts'),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  const calls=[], api={};
  const imports={
    './ncaamEspnSchedule':{createNcaamEspnScheduleReader:()=>async()=>({games:[],following:[]})},
    './scoresAndOddsBettingSplits':{loadScoresAndOddsConsensus:async()=>{calls.push('odds-fetch');throw new Error('Provider unavailable');}},
    './tursoStore':{readTursoDatasetByDateKeys:async()=>[]},
    './ncaamFixtureRecovery':{recoverNcaamFixtures:async schedule=>({schedule,rejected:new Set(),errors:[]}),readRevisionMarketSeed:async()=>[]},
    './ncaamMarketCore':{ncaamDate:()=> '2026-12-08',bindNcaamSplits:()=>({rows:[],missing:[]}),ncaamRowKey:r=>r['Game Key'],
      advanceNcaamMarkets:()=>({latest:[],history:[{}],finals:[]})},
    './ncaamAnalysis':{ncaamScheduleRows:()=>[]},
    './ncaamMarketStore':{
      archiveNcaamFinalMarkets:async()=>{calls.push('archive');},
      saveNcaamMarketRows:async dataset=>{
        calls.push(dataset);
        if(dataset==='odds_snapshot')throw new Error('Ancillary history timed out');
      },
    },
    './ncaamMarketTrackingStore':{refreshNcaamMarketTracking:async()=>{calls.push('grade');}},
  };
  vm.runInNewContext(source,{exports:api,Date,require:name=>name==='./gameRecoveryDiagnostics'?recovery:imports[name]??{}});
  await assert.rejects(()=>api.collectNcaamMarket(),/Ancillary history timed out/);
  assert.deepEqual(calls,['odds-fetch','schedule','weekly_market_trends','archive','grade','posted_games','odds_snapshot']);
});

test('scheduled NBA and NCAAM collections are independent and require authentication', async () => {
  const crons=JSON.parse(fs.readFileSync(path.join(__dirname,'../vercel.json'),'utf8')).crons
    .filter(c=>c.path.startsWith('/api/cron/nba-market'));
  assert.deepEqual(crons.map(c=>c.path), ['/api/cron/nba-market?sport=NBA','/api/cron/nba-market?sport=NCAAM']);
  assert.equal(crons[0].schedule,crons[1].schedule);
  for (const [league,other] of [['NCAAM','NBA'],['NBA','NCAAM']]) {
    const run=cron({[`${other}Error`]:true});
    const query='?sport='+league;
    assert.equal((await run.get(false,query)).status,401);
    assert.deepEqual(run.calls,[]);
    const response=await run.get(true,query);
    assert.equal(response.status,200);
    assert.equal((await response.json()).sport,league);
    assert.deepEqual(run.calls,[league]);
    assert.deepEqual(run.saved,[league]);
  }
  const invalid=cron();
  assert.equal((await invalid.get(true,'?sport=unknown')).status,400);
  assert.deepEqual(invalid.calls,[]);
});

test('a post-grade analysis timeout is explicit and does not erase successful current market collection', async () => {
  const source = ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/ncaamMarket.ts'),'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  const api={}, calls=[];
  const deps={
    './ncaamEspnSchedule':{createNcaamEspnScheduleReader:()=>async()=>({games:[],following:[]})},
    './scoresAndOddsBettingSplits':{loadScoresAndOddsConsensus:async()=>({splits:[]})},
    './tursoStore':{readTursoDatasetByDateKeys:async()=>[]},
    './ncaamFixtureRecovery':{recoverNcaamFixtures:async schedule=>({schedule,rejected:new Set(),errors:[]}),readRevisionMarketSeed:async()=>[]},
    './ncaamMarketCore':{ncaamDate:()=> '2026-12-20',ncaamRowKey:r=>r['Game Key'],bindNcaamSplits:()=>({rows:[],missing:[],errors:[]}),
      advanceNcaamMarkets:()=>({latest:[],history:[],finals:[]})},
    './ncaamAnalysis':{ncaamScheduleRows:()=>[],refreshNcaamAnalysis:async()=>{calls.push('analysis');throw new Error('old slate timed out');}},
    './ncaamMarketStore':{archiveNcaamFinalMarkets:async()=>calls.push('archive'),saveNcaamMarketRows:async()=>{}},
    './ncaamMarketTrackingStore':{refreshNcaamMarketTracking:async()=>{calls.push('grade');return {errors:[], captured:2};}},
    './ncaamLineups':{refreshNcaamLineups:async()=>calls.push('lineups')},
  };
  vm.runInNewContext(source,{exports:api,Date,Error,console:{warn(){}},require:name=>name==='./gameRecoveryDiagnostics'?recovery:deps[name]??{}});
  const result=await api.collectNcaamMarket();
  assert.deepEqual(calls,['archive','grade','analysis','lineups']);
  assert.equal(result.refreshCompleted,true);
  assert.equal(result.marketTracking.captured,2);
  assert.equal(result.partial,true);
  assert.equal(result.analysisStatus,'deferred');
  assert.match(result.errors.join(' '),/Analysis deferred: old slate timed out/);
});

test('failed older forecast reads retain pending dates and prior results while current analysis saves', async () => {
  const source = ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/ncaamAnalysis.ts'),'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  const date='2026-12-20', old='2026-11-24', done='2026-11-25';
  const api={}, emitted=[], updates=[], stored=[];
  const mockState={version:'v',season:'2026',teamHistory:[],leaderboard:[],pendingDates:[old,done],archiveDates:[old,done],
    tests:{},modelRecords:{version:'m',days:{[old]:{wins:3}}},selectionThreshold:2,signalResearch:{version:'r'}};
  let currentFails=false;
  const deps={
    './ncaamAnalysisCore':{ncaamSeason:()=> '2026',NCAAM_ANALYSIS_VERSION:'v',settleNcaamTrendRows:()=>[],
      mergeNcaamTeamHistory:()=>[],buildNcaamSignals:({date})=>{emitted.push(date);return {changedRows:[],board:{sides:[]}};}},
    './ncaamTrendLeaderboard':{NCAAM_ANALYSIS_TAB:'analysis',NCAAM_SIGNALS_TAB:'signals',NCAAM_SIGNALS_POLICY:{version:'s'}},
    './ncaamForecasts':{readNcaamForecasts:async day=>{if(day===old || (day===date && currentFails))throw Error('snapshot timeout');return [{day}];}},
    './ncaamEspnSchedule':{createNcaamEspnScheduleReader:()=>async()=>({games:[],following:[]})},
    './ncaamDivisionOne':{ncaamDivisionOneSchedule:rows=>[...rows]},
    './tursoStore':{readTursoDatasetByDateKeys:async(_sport,key)=>key==='analysis'?[{'Details JSON':JSON.stringify(mockState)}]:[]},
    './ncaamMarketStore':{saveNcaamMarketRows:async(key,rows)=>{if(key==='analysis')stored.push(JSON.parse(rows[0]['Details JSON']));}},
    './ncaamSos':{loadNcaamSos:async()=>[]},
    './ncaamRecords':{NCAAM_POINT_MODEL_RECORD_POLICY:'m', updateNcaamModelRecords:(state,rows,_schedule,_now,days)=>{updates.push({rows,days});return state;}},
    './signalPicks':{signalPickThreshold:()=>2,signalEzpzPayload:()=>({}),selectSignalEzpzPicks:()=>[]},
    './signalCombinationResearch':{SIGNAL_RESEARCH_VERSION:'r'},
    './situationStore':{attachSituationBoard:async board=>board},
    './ezpzCurrentPicks':{persistEzpzCurrentPicks:async()=>{}},
    './selectionTrialStore':{captureSelectionTrial:async()=>{}},
    './matchupContextStore':{captureMatchupContext:async()=>{}},
  };
  vm.runInNewContext(source,{exports:api,Date,Error,console:{warn(){},info(){},error(){}},require:name=>name==='./gameRecoveryDiagnostics'?recovery:deps[name]??{}});
  const result=await api.refreshNcaamAnalysis(date,[],Date.parse(date+'T20:00:00Z'));
  assert.equal(Array.from(result.deferredForecastDays).join(),old);
  assert.equal(Array.from(updates[0].days).join(),[done,date].join());
  assert.equal(Array.from(updates[0].rows, row=>row.day).join(),[done,date].join());
  assert.deepEqual(emitted,[done,date]);
  assert.deepEqual(stored[0].pendingDates,[old]);
  assert.deepEqual(stored[0].modelRecords.days[old],{wins:3});
  currentFails=true;
  await assert.rejects(()=>api.refreshNcaamAnalysis(date,[],Date.parse(date+'T20:05:00Z')),/snapshot timeout/);
  assert.equal(stored.length,1,'no current analysis replaces saved results for a failed current read');
});

test('NCAAM overlaps book and schedule reads and preserves the actual quote clock across slow writes', async()=>{
  const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/ncaamMarket.ts'),'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  const date='2026-12-22', calls=[], api={};
  const quote=Date.parse(date+'T23:43:30Z');
  let clock=quote-200, finishSchedule;
  const deps={
    './ncaamEspnSchedule':{createNcaamEspnScheduleReader:()=>()=>new Promise(resolve=>{
      calls.push('schedule-read'); finishSchedule=()=>resolve({games:[],following:[]});
    })},
    './scoresAndOddsBettingSplits':{loadScoresAndOddsConsensus:async()=>{
      calls.push('book-read'); clock=quote; return {splits:[]};
    }},
    './tursoStore':{readTursoDatasetByDateKeys:async()=>[]},
    './ncaamFixtureRecovery':{recoverNcaamFixtures:async schedule=>({schedule,rejected:new Set(),errors:[]}),readRevisionMarketSeed:async()=>[]},
    './ncaamMarketCore':{ncaamDate:()=>date,ncaamRowKey:r=>r['Game Key'],
      bindNcaamSplits:(_rows,_games,at)=>{assert.equal(at,quote);return {rows:[],missing:[],errors:[]};},
      advanceNcaamMarkets:(_rows,_prior,at)=>{assert.equal(at,quote);return {latest:[],history:[],finals:[]};}},
    './ncaamAnalysis':{ncaamScheduleRows:()=>[],refreshNcaamAnalysis:async()=>{}},
    './ncaamMarketStore':{
      saveNcaamMarketRows:async dataset=>{calls.push(dataset); if (dataset==='schedule') clock=quote+140_000;},
      archiveNcaamFinalMarkets:async()=>{calls.push('archive');},
    },
    './ncaamMarketTrackingStore':{refreshNcaamMarketTracking:async()=>{calls.push('grade');return {errors:[]};}},
    './ncaamLineups':{refreshNcaamLineups:async()=>{}},
  };
  vm.runInNewContext(code,{exports:api,Date:class extends Date{static now(){return clock;}},require:name=>name==='./gameRecoveryDiagnostics'?recovery:deps[name]??{}});
  const collection=api.collectNcaamMarket();
  assert.deepEqual(calls,['schedule-read','book-read']);
  await Promise.resolve();
  finishSchedule();
  assert.equal((await collection).capturedAt,new Date(quote).toISOString());
  assert.deepEqual(calls,['schedule-read','book-read','schedule','weekly_market_trends','archive','grade','posted_games','odds_snapshot']);
});
