const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const root = path.resolve(__dirname, '..');
const date = '2026-10-26', now = Date.parse(date + 'T22:46:00Z');
const plain = value => JSON.parse(JSON.stringify(value));
function side(overrides = {}) {
  return { id: 'nba-101|Total|Over', date, gameKey: date + '|nba|101', game: 'CLE @ PHI',
    gameTime: date + 'T23:00:00Z', snapshotAt: date + 'T22:45:00Z', status: 'FINAL_PREGAME', recorded: true,
    market: 'Total', side: 'Over', selection: 'Over 220.5', line: 220.5, odds: '-110', signalCount: 2, sourceCount: 2,
    signals: ['move', 'model'].map(key => ({ key, active: true, available: true })), result: '', ...overrides };
}
function loader(stubs, clock = now) {
  stubs = { './selectionTrialStore': { captureSelectionTrial: async () => {} },
    './matchupContextStore': { captureMatchupContext: async () => {} }, ...stubs };
  const cache = new Map();
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } }
  function load(file) {
    const filename = path.resolve(root, file);
    if (cache.has(filename)) return cache.get(filename);
    const exports = {}; cache.set(filename, exports);
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    vm.runInNewContext(source, { exports, process:{env:{}}, Date: Clock, Intl, URL, console: { info() {}, warn() {}, error() {} },
      require: name => stubs[name] || (name.startsWith('.')
        ? (name.endsWith('.json') ? JSON.parse(fs.readFileSync(path.resolve(path.dirname(filename), name), 'utf8'))
           : load(path.relative(root, path.resolve(path.dirname(filename), name + '.ts')))) : require(name)) }, { filename });
    return exports;
  }
  return load;
}

test('the existing NBA analysis job hands off its saved board once, carrying cadence and no new collection', async () => {
  const writes = [], payloads = [];
  let rejectSignalWrite = false;
  const captured = side(), board = { sides: [captured], history: [] };
  const load = loader({
    './tursoStore': { readTursoDatasetByDateKeys: async () => [] },
    './nbaMarketStore': { saveNbaMarketRows: async (dataset, rows) => {
      if (rejectSignalWrite && dataset === 'nba_signal_observations') throw new Error('signal save failed');
      writes.push({ dataset, rows });
    } },
    './nbaForecasts': { readNbaForecasts: async () => [], readNbaForecastHistory: async () => [] },
    './nbaRecords': { NBA_MODEL_RECORD_POLICY: 'models', updateNbaModelRecords: previous => previous },
    './nbaAnalysisCore': { NBA_ANALYSIS_VERSION: 'analysis', nbaSeason: () => '2026', mergeNbaTeamHistory: () => [],
      settleNbaTrendRows: () => [], emptyNbaAnalysis: () => ({ version: 'analysis', season: '2026', teamHistory: [],
        archiveDates: [], pendingDates: [], leaderboard: [], tests: {}, selectionThreshold: 2, modelRecords: { version: 'models' },
        signalResearch: { version: 'research', days: {} } }),
      buildNbaSignals: () => ({ board, stale: false, tests: {}, signalResearch: { version: 'research', days: {} },
        changedRows: [{ Date: date, 'Details JSON': JSON.stringify(captured) }] }) },
    './signalCombinationResearch': { SIGNAL_RESEARCH_VERSION: 'research' },
    './ezpzCurrentPicks': { persistEzpzCurrentPicks: async (sport, payload) => {
      assert.equal(writes.at(-1).dataset, 'nba_analysis_state', 'publish only after observations and analysis are saved');
      payloads.push({ sport, payload });
    } },
  });
  const api = load('lib/nbaAnalysis.ts');
  await api.refreshNbaAnalysis(date, [], now, { policy: '30m-until-90m-v1', intervalMinutes: 30 });
  assert.equal(payloads.length, 1); assert.equal(payloads[0].sport, 'NBA');
  const payload = payloads[0].payload, [pick] = payload.aiPicks;
  assert.equal(payload.refreshPolicy, '30m-until-90m-v1'); assert.equal(payload.refreshIntervalMinutes, 30);
  assert.equal(payload.lastUpdated, '2026-10-26T22:46:00.000Z');
  assert.equal(pick.pickCategory, 'signals'); assert.equal(pick.threshold, 2);
  assert.equal(pick.selection, 'Over 220.5'); assert.equal(pick.lockedAt, captured.snapshotAt);
  assert.deepEqual(plain(pick.signals), captured.signals);
  rejectSignalWrite = true;
  await assert.rejects(api.refreshNbaAnalysis(date, [], now), /signal save failed/);
  assert.equal(payloads.length, 1, 'a failed signal save cannot trigger publication');
});

test('NBA official-picks API reads only approved manual decisions and cannot prime automatic signals', async () => {
  const manualDate='2026-11-14',clock=Date.parse(manualDate+'T22:46:00Z');
  const manifest={picks:[{id:'manual_nba_api_test',sport:'NBA',date:manualDate,game:'CLE @ PHI',
    gameTime:manualDate+'T23:00:00Z',market:'Total',selection:'Over 220.5',line:220.5,odds:'-110',
    approvedAt:manualDate+'T22:45:00Z',approvedBy:'ChatGPT',selectedBy:'Ryan',status:'approved'}]};
  let writes = 0;
  const load = loader({
    '../data/manual-ezpz-picks.json':{default:manifest},
    '../data/nfl-approved-game-finals.json':{default:[]},  // This NBA-only fixture has no approved NFL finals.
    '../../../lib/readOfficialWorkProps': { readPublishedOfficialWorkProps: async () => [] }, // No official props in the Nov 14 game fixture.
    '../../../lib/ezpzCurrentPicks': { readEzpzCurrentPicks: async () => {throw new Error('automatic signals are not official picks');},
      persistEzpzCurrentPicks: async () => { writes++; } },
    '../public-data-v2/route': { GET: async () => { throw new Error('reader must not collect'); } },
    'next/server': { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200, headers: options.headers }) } },
  },clock);
  const api = load('app/api/ezpz-picks/route.ts');
  const request = query => ({ nextUrl: new URL('https://example.test/api/ezpz-picks?sport=NBA' + query) });
  const result = await api.GET(request(''));
  assert.equal(result.status, 200); assert.equal(result.body.pickCount, 1);
  assert.equal(result.body.picks[0].pickCategory, 'manual'); assert.equal(result.body.picks[0].pickLabel, 'EZPZ PICK');
  assert.equal(result.body.picks[0].line, 220.5); assert.equal(result.body.picks[0].eligibleForPosting, true);
  assert.equal((await api.GET(request('&prime=1'))).status, 400);
  assert.equal((await api.GET(request('&refresh=1'))).status,400);
  assert.equal(result.body.selectionPolicy,'manually-approved-only');
  manifest.picks[0].status='research';
  assert.equal((await api.GET(request(''))).body.pickCount,0);
  manifest.picks.length=0;
  assert.equal((await api.GET(request(''))).body.pickCount,0);
  assert.equal(writes, 0);
});

test('a threshold change reseeds the compact test rollup once from frozen observations only', async () => {
  const core = loader({})('lib/nbaAnalysisCore.ts'), priorDate = '2026-10-25';
  const captured = side({ date: priorDate, gameKey: priorDate + '|nba|101', selected: false,
    gameTime: priorDate + 'T23:00:00Z', snapshotAt: priorDate + 'T22:45:00Z',
    combination: 'move + model', result: 'W', resultUpdated: date + 'T02:00:00Z' });
  const saved = { Date: priorDate, 'Pick Key': captured.id, 'Policy Version': 'nba-signals-2026-10-22-v1',
    Result: 'W', 'Result Updated': captured.resultUpdated, 'Details JSON': JSON.stringify(captured) };
  const original = JSON.stringify(saved), reads = [], writes = [];
  let state = { ...core.emptyNbaAnalysis(date), selectionThreshold: 3, archiveDates: [priorDate],
    modelRecords: { version: 'models' }, signalResearch: { version: 'research', days: {} } };
  const load = loader({
    './tursoStore': { readTursoDatasetByDateKeys: async (sport, dataset, dates) => {
      reads.push({ dataset, dates: [...dates] });
      if (dataset === 'nba_analysis_state') return [{ 'Details JSON': JSON.stringify(state) }];
      return dataset === 'nba_signal_observations' && dates.includes(priorDate) ? [saved] : [];
    } },
    './nbaMarketStore': { saveNbaMarketRows: async (dataset, rows) => {
      writes.push({ dataset, rows });
      if (dataset === 'nba_analysis_state') state = JSON.parse(rows[0]['Details JSON']);
    } },
    './nbaForecasts': { readNbaForecasts: async () => [] },
    './nbaRecords': { NBA_MODEL_RECORD_POLICY: 'models', updateNbaModelRecords: previous => previous },
    './nbaAnalysisCore': { ...core, mergeNbaTeamHistory: () => [], settleNbaTrendRows: () => [],
      buildNbaSignals: ({ state }) => ({ board: { sides: [], history: [] }, stale: false, tests: state.tests,
        signalResearch: state.signalResearch, changedRows: [] }) },
    './signalCombinationResearch': { SIGNAL_RESEARCH_VERSION: 'research' },
    './ezpzCurrentPicks': { persistEzpzCurrentPicks: async () => {} },
  });
  const api = load('lib/nbaAnalysis.ts');
  await api.refreshNbaAnalysis(date, [], now);
  assert.equal(state.selectionThreshold, 2);
  assert.equal(state.tests[captured.id].signalCount, 2);
  assert.equal(state.tests[captured.id].result, 'W');
  assert.equal(state.tests[captured.id].selection, captured.selection);
  await api.refreshNbaAnalysis(date, [], now);
  const signalReads = reads.filter(read => read.dataset === 'nba_signal_observations');
  assert.equal(signalReads.length, 2);
  assert(signalReads[0].dates.includes(priorDate));
  assert.deepEqual(signalReads[1].dates, [date]);
  assert(writes.filter(write => write.dataset === 'nba_signal_observations').every(write => write.rows.length === 0));
  assert.equal(JSON.stringify(saved), original);
});
