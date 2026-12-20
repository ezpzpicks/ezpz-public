const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ts = require('typescript');
const { NextRequest } = require('next/server');

function cron(options = {}) {
  const calls = [], saved = [];
  const api = {};
  const source = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../app/api/cron/nba-market/route.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const collect = sport => async () => {
    calls.push(sport);
    if (options[`${sport}Error`]) throw new Error('provider unavailable');
    return { ok: true, sport, refreshCompleted: !options.partial };
  };
  const imports = {
    'next/server': require('next/server'),
    '../../../../lib/tursoStore': { withTursoReadCache: fn => fn() },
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
  return { get: (authorized, query) => api.GET(request(authorized, query)), calls, saved };
}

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
    './scoresAndOddsBettingSplits':{loadScoresAndOddsConsensus:async()=>{throw new Error('Provider unavailable');}},
    './tursoStore':{readTursoDatasetByDateKeys:async()=>[]},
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
  vm.runInNewContext(source,{exports:api,Date,require:name=>imports[name]??{}});
  await assert.rejects(()=>api.collectNcaamMarket(),/Ancillary history timed out/);
  assert.deepEqual(calls,['schedule','posted_games','weekly_market_trends','archive','grade','odds_snapshot']);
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
