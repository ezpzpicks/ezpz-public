const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  ts = require('typescript');
const { DatabaseSync } = require('node:sqlite');
const { NextRequest } = require('next/server');
for (const ext of ['.ts', '.tsx'])
  require.extensions[ext] = (m, f) =>
    m._compile(
      ts.transpileModule(fs.readFileSync(f, 'utf8'), {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText,
      f,
    );
const fixtures = require('./fixtures/ncaam-primary-v1.json');
const policy = require('../lib/ncaamMarketTrackingPolicy.ts');
const core = require('../lib/ncaamMarketTracking.ts');
const { conferenceHybridDecision } = require('../lib/ncaamConferenceHybrid.ts');
const { primaryInputs, evaluatePrimary } = require('../lib/ncaamPrimaryEvidence.ts');
const { classification, quantile } = require('../lib/ncaamPrimarySpread.ts');
const store = require('../lib/ncaamPrimaryStore.ts');
const turso = require('../lib/tursoStore.ts');
const { gradeWindow } = require('../lib/ncaamPublicGrades.ts');
const { refreshNcaamMarketTracking } = require('../lib/ncaamMarketTrackingStore.ts');
const iso = (n) => new Date(n).toISOString();
const activation = {
  policy: policy.NCAAM_MARKET_TRACKING.flow_policy,
  modelVersion: policy.NCAAM_MARKET_TRACKING_MODEL,
  activatedAt: '2026-11-22T12:00:00Z',
  gradingStatus: 'ungraded',
};
function example(index = 0) {
  const { game: g, base, evidence: ev, expected, splits, expectedRecordId } = structuredClone(fixtures[index]);
  // The dated public forecast overwrote the native quote. The base validator
  // requires a quote clock. Supply just that test clock, no line or price.
  base.market = { as_of: base.lockedAt };
  const at = Date.parse(splits[0]['Updated At']),
    w = gradeWindow(g['Game Time']);
  const quotes = splits.map((q) => ({ ...q, 'Snapshot Time ET': q['Updated At'] }));
  const input = core.ncaamTrackingInputs(g, quotes, at);
  const hybrid = conferenceHybridDecision(base, ev);
  const digest = core.ncaamTrackingDigest(core.ncaamTrackingFingerprint(base, input, 'uncapped-v1', hybrid));
  const f = core.buildNcaamTrackedForecast(base, input, activation, at, digest, 'uncapped-v1', false, false, hybrid);
  assert.equal(f.recordId, expectedRecordId);
  const bases = new Map([[base.recordId, base]]);
  return { g, ev, expected, splits, base, at, w, quotes, f, bases };
}
for (const i of [0, 1])
  test('Dec 12 exact paired replay ' + fixtures[i].game['Away Team'], () => {
    const { g, ev, expected, at, quotes, f, bases } = example(i);
    const result = evaluatePrimary(g, quotes, ev, [f], bases, activation, at, true);
    assert.equal(result.reason, '');
    const s = result.score;
    const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-11, a + ' vs ' + b);
    close(100 * (1 - s.marketHome), expected.market_pct);
    close(100 * (1 - s.combinedHome), expected.combined_pct);
    close(-s.homeSpread, expected.projected_home_margin);
    close(s.homePoints, expected.projected_home_points);
    close(s.awayPoints, expected.projected_away_points);
    assert.equal(s.awayMoney, expected.market_side_handle_pct);
    assert.equal(s.classification, expected.classification);
    assert.equal(s.line, i === 0 ? 33.5 : 1.5);
    assert.equal(s.side, 'Away');
    assert.equal(s.classification, i === 0 ? 'Primary' : 'Below threshold');
    assert.equal(result.oddsBasis, 'Assumed -110 spread/total prices');
  });

test('full precision boundaries, ordered side dollars, no averaging into a grade', () => {
  for (const mirror of [false, true]) {
    const call = (p, c, h) =>
      classification(mirror ? 1 - p : p, mirror ? 1 - c : c, mirror ? 100 - h : h, mirror ? h : 100 - h);
    assert.equal(call(0.55, 0.55, 49.99), 'Primary');
    assert.equal(call(0.57, 0.56, 50), 'Handle at least 50%');
    assert.equal(call(0.61, 0.54999999, 49), 'Watch');
    assert.equal(call(0.545, 0.55, 49), 'Watch');
    assert.equal(call(0.544999, 0.71, 49), 'Below threshold');
    assert.equal(call(0.61, 0.39, 49), 'Different sides');
  }
  assert.equal(classification(0.45, null, 52, 48), 'Market only');
  assert.equal(quantile(0.5), 0);
  assert.ok(Math.abs(quantile(0.55) - 0.12566134685507416) < 1e-14);
});
test('strict clocks, all four sides, source, ordered IDs and history contents', () => {
  const { g, ev, at, quotes, w, f, bases } = example();
  const run = (r = quotes, e = ev, t = w.decision) => primaryInputs(g, r, e, t, true);
  run();
  assert.throws(() => run(quotes, ev, w.decision + 1));
  assert.throws(() => run(quotes, ev, at - 1));
  assert.throws(() => run(quotes.slice(0, 3)));
  assert.throws(() => run(quotes, { ...ev, conferenceCompetition: undefined }));
  assert.throws(() => run(quotes, { ...ev, homeTeamId: ev.awayTeamId }));
  for (const change of [
    { Source: 'ESPN' },
    { 'Updated At': iso(at - 1) },
    { 'Snapshot Time ET': '' },
    { 'Home Team ID': g['Away Team ID'] },
    { 'Current Handle %': ' ' },
    { 'Game Time': iso(w.decision + 900001) },
    { 'Snapshot Status': 'LIVE' },
    { Line: '33' },
    { 'First Tracked At': '' },
  ]) {
    const r = structuredClone(quotes);
    Object.assign(r[0], change);
    assert.throws(() => run(r));
  }
  for (const change of [{ moneyPct: null }, { betsPct: 102 }, { line: 'NaN' }, { snapshotTime: iso(at + 1) }]) {
    const r = structuredClone(quotes),
      raw = JSON.parse(r[0]['Details JSON']);
    Object.assign(raw.movementHistory[1], change);
    r[0]['Details JSON'] = JSON.stringify(raw);
    assert.throws(() => run(r));
  }
  const teamResult = evaluatePrimary(g, quotes, ev, [f, f], bases, activation, at, true);
  assert.equal(teamResult.score.combinedHome, null);
  for (const change of [
    null,
    { lockedAt: iso(w.decision + 1) },
    { away_id: g['Home Team ID'] },
    { market: { ...f.market, source: 'Covers' } },
    { market: { ...f.market, as_of: iso(at - 1) } },
    { home_rating: {} },
    { lineup_margin_change: null },
    { ratings_observed_at: iso(at + 1) },
  ]) {
    const v = evaluatePrimary(g, quotes, ev, change ? [{ ...f, ...change }] : [], bases, activation, at, true);
    assert.equal(v.score.classification, 'Market only');
    assert.equal(v.score.combinedHome, null);
    assert.ok(v.reason);
  }
});

function database(t, i = 0) {
  const data = example(i),
    { g, ev, at, w, base, quotes, splits } = data;
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,source_hash TEXT,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));
 CREATE TABLE dataset_manifest(sport TEXT,dataset TEXT,source_workbook TEXT,source_worksheet TEXT,headers_json TEXT,row_count INTEGER,imported_at TEXT,source_kind TEXT,PRIMARY KEY(sport,dataset));`);
  let now = w.earliestFinal - 60000,
    dbOffset = 0;
  db.function('strftime', { varargs: true }, () => iso(now + dbOffset));
  const env = {
    VERCEL_ENV: process.env.VERCEL_ENV,
    NCAAM_PRIMARY_SPREAD_ENABLED: process.env.NCAAM_PRIMARY_SPREAD_ENABLED,
  };
  process.env.VERCEL_ENV = 'production';
  process.env.NCAAM_PRIMARY_SPREAD_ENABLED = '1';
  t.after(() => {
    db.close();
    for (const [k, v] of Object.entries(env))
      if (v == null) delete process.env[k];
      else process.env[k] = v;
  });
  t.mock.method(Date, 'now', () => now);
  t.mock.method(turso, 'runTursoSql', async (statements) => statements.map((sql) => db.prepare(sql).all()));
  t.mock.method(turso, 'runTursoAtomicSql', async (statements) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const sql of statements) db.exec(sql);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  });
  const payloads = (d, date = g.Date) =>
    db
      .prepare('SELECT payload_json FROM dataset_rows WHERE dataset=? AND date_key=?')
      .all(d, date)
      .map((r) => JSON.parse(r.payload_json));
  t.mock.method(turso, 'readTursoDatasetByDateKeys', async (_, d, dates) => payloads(d, dates[0]));
  const seed = (d, r) =>
    db
      .prepare(
        `INSERT INTO dataset_rows (sport,dataset,row_index,payload_json,date_key,game_key,market,selection,snapshot_time,imported_at)
 VALUES ('NCAAM',?,(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE dataset=?),?,?,?,?,?,?,?)`,
      )
      .run(
        d,
        d,
        JSON.stringify(r),
        r.Date || g.Date,
        g['Game Key'],
        r.Market || '',
        r.Selection || '',
        r['Snapshot Time ET'] || '',
        iso(now),
      );
  seed('schedule', g);
  seed(policy.NCAAM_TRACKING_ACTIVATION_TAB, { Date: 'policy', 'Details JSON': JSON.stringify(activation) });
  const refresh = async () => refreshNcaamMarketTracking(g.Date, [g], now, new Map([[g['Game ID'], ev]]));
  const freeze = async () => {
    now = at;
    seed('ncaam_model_forecasts', { 'Details JSON': JSON.stringify(base) });
    for (const r of splits) seed('weekly_market_trends', r);
    for (const r of quotes) seed('public_split_snapshots', r);
    return refresh();
  };
  const read = async () => {
    const b = await require('../lib/ncaamForecasts.ts').readNcaamForecastBundle(g.Date);
    return store.primaryBoard(g.Date, [g], splits, b.forecasts, b.baseline, b.activation, now);
  };
  const settle = (away, home, extras = {}) => {
    now = Date.parse(g['Game Time']) + 9900000;
    const result = {
      ...g,
      Completed: 'TRUE',
      Status: 'STATUS_FINAL',
      'Away Score': String(away),
      'Home Score': String(home),
      'Result Updated': iso(now),
      ...extras,
    };
    db.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='schedule'").run(JSON.stringify(result));
  };
  return { ...data, db, payloads, refresh, read, freeze, settle, set: (n) => (now = n), skew: (n) => (dbOffset = n) };
}
function stubOtherSurfaces(t) {
  t.mock.method(require('../lib/ncaamAnalysis.ts'), 'readNcaamAnalysis', async () => ({
    archiveDates: [],
    leaderboard: [],
    tests: {},
  }));
  t.mock.method(require('../lib/ncaamAnalysisCore.ts'), 'buildNcaamSignals', () => ({
    board: {
      sport: 'NCAAM',
      today: '2026-12-12',
      sides: [],
      breakdowns: [],
      history: [],
      summary: { record: '0–0', settled: 0, pending: 0, winPct: null, netUnits: 0, roiPct: null },
    },
    plays: [],
    tests: {},
  }));
  t.mock.method(require('../lib/ncaamSos.ts'), 'loadNcaamSos', async () => null);
  t.mock.method(require('../lib/ncaamLineups.ts'), 'readNcaamSavedLineups', async () => []);
  t.mock.method(require('../lib/situationStore.ts'), 'attachSituationBoard', async (b) => b);
  t.mock.method(require('../lib/signalPicks.ts'), 'signalEzpzPayload', () => ({
    aiPicks: [],
    aiPickRecordRows: [],
    ezpzRecords: {
      overall: require('../lib/nbaRecords.ts').nbaRecordTotals([]),
      last7Days: require('../lib/nbaRecords.ts').nbaRecordTotals([]),
    },
  }));
}
async function request(name, date) {
  const { GET } = require('../app/api/' + name + '/route.ts');
  const res = await GET(new NextRequest('https://example.test/api/' + name + '?sport=NCAAM&date=' + date));
  const data = await res.json();
  assert.equal(res.status, 200, data.error);
  return data;
}
test('production collector through both board routes, pregame release, rollback and immutable settlement', async (t) => {
  const { w, g, db, set, refresh, freeze, read, payloads, settle } = database(t);
  await refresh();
  assert.equal(payloads(store.primaryDataset).length, 1);
  delete process.env.NCAAM_PRIMARY_SPREAD_ENABLED; // drain previously assigned games
  assert.deepEqual((await freeze()).errors, []);
  assert.equal(payloads(store.primaryDataset).length, 2);
  await refresh();
  assert.equal(payloads(store.primaryDataset).length, 2);
  stubOtherSurfaces(t);
  const get = () => request('sport-public-data', g.Date);
  const dump = (key, data) => {
    if (process.env.EZPZ_SMOKE_DIR)
      fs.writeFileSync(process.env.EZPZ_SMOKE_DIR + '/' + key + '.json', JSON.stringify(data));
  };
  set(w.decision - 1);
  const preview = await get();
  dump('preview', preview);
  assert.equal(preview.ncaamMarket.primarySpreads[0].grade, null);
  assert.equal(preview.ncaamMarket.primarySpreads[0].state, 'Preview');
  assert.deepEqual(await store.primaryRecords(g.Date), []);
  set(w.decision);
  await refresh();
  const data = await get(),
    board = data.ncaamMarket;
  dump('locked', data);
  assert.equal(board.primarySpreads[0].grade, 'Primary');
  assert.equal(board.primarySpreadRecords[0].result, 'Pending');
  assert.deepEqual(board.primarySpreads, (await request('ncaam-public-data', g.Date)).ncaamMarket.primarySpreads);
  assert.equal(
    board.publicHybridGrades.some((c) => c.markets.some((m) => m.market === 'Spread')),
    false,
  );
  assert.equal(board.forecasts[0].total, example().f.total);
  assert.equal(board.forecasts[0].fair_home_spread, example().f.fair_home_spread);
  assert.deepEqual(board.ezpzSelections, []);
  assert.equal(board.forecasts[0].official_pick_eligible, false);
  const locked = board.primarySpreads[0];
  db.exec("DELETE FROM dataset_rows WHERE dataset IN ('public_split_snapshots','weekly_market_trends')");
  settle(71, 103);
  const settled = await get();
  dump('settled', settled);
  assert.equal(settled.ncaamMarket.primarySpreadRecords[0].result, 'W');
  assert.deepEqual(settled.ncaamMarket.primarySpreads[0], locked);
  settle(68, 103);
  assert.equal((await store.primaryRecords(g.Date))[0].result, 'L');
  settle(68, 103, { 'Away Team ID': '0' });
  assert.equal((await store.primaryRecords(g.Date))[0].result, 'Pending');
  assert.equal((await read())[0].grade, 'Primary');
});
test('Gonzaga gets a saved projection only', async (t) => {
  const { refresh, freeze, read, set, w, g } = database(t, 1);
  await refresh();
  await freeze();
  set(w.decision);
  const [view] = await read();
  assert.equal(view.state, 'Locked');
  assert.equal(view.grade, null);
  assert.deepEqual(await store.primaryRecords(g.Date), []);
});
for (const mode of [
  'preview deployment',
  'disabled',
  'late enrollment',
  'database after cutoff',
  'missing odds',
  'bad history',
]) {
  test(mode + ' never gives a grade', async (t) => {
    const { refresh, freeze, set, w, at, skew, read, quotes, payloads } = database(t);
    if (mode === 'preview deployment') process.env.VERCEL_ENV = 'preview';
    if (mode === 'disabled') delete process.env.NCAAM_PRIMARY_SPREAD_ENABLED;
    if (mode === 'late enrollment') set(w.earliestFinal);
    if (mode === 'missing odds') quotes[0].Odds = '';
    if (mode === 'bad history') quotes[0]['Source URL'] = 'wrong';
    await refresh();
    if (mode === 'database after cutoff') skew(w.decision - at + 1);
    await freeze();
    set(w.decision);
    assert.equal((await read())[0]?.grade ?? null, null);
    assert.ok(payloads(store.primaryDataset).length < 2);
  });
}

test('weekly-only preview with no team forecast cannot turn into a grade on a page read', async (t) => {
  const { g, set, w, refresh, read, payloads, quotes, db } = database(t);
  await refresh();
  set(w.decision - 60000);
  const [view] = await read();
  assert.equal(view.state, 'Market only');
  assert.equal(view.grade, null);
  assert.equal(view.evaluation.score.combinedHome, null);
  assert.match(view.reason, /team forecast/);
  if (process.env.EZPZ_SMOKE_DIR) {
    stubOtherSurfaces(t);
    for (const q of quotes)
      db.prepare(
        "INSERT INTO dataset_rows(sport,dataset,row_index,payload_json,date_key) VALUES ('NCAAM','weekly_market_trends',?,?,?)",
      ).run(quotes.indexOf(q) + 1, JSON.stringify(q), g.Date);
    const board = await request('sport-public-data', g.Date);
    assert.equal(board.ncaamMarket.primarySpreads[0].state, 'Market only');
    fs.writeFileSync(process.env.EZPZ_SMOKE_DIR + '/fallback.json', JSON.stringify(board));
  }
  set(w.decision);
  const [late] = await read();
  assert.equal(late.state, 'Unavailable');
  assert.equal(late.grade, null);
  assert.equal(payloads(store.primaryDataset).length, 1);
  assert.deepEqual(await store.primaryRecords(g.Date), []);
});

test('enrolled spread cannot leak into flip grades, simultaneous A/B total remains intact', async (t) => {
  const { g, refresh, freeze, w, set, splits, quotes, base, payloads } = database(t, 1);
  await refresh();
  // Synthetic lines to exercise simultaneous legacy flips on the paired source.
  for (const r of [...splits, ...quotes]) {
    const raw = JSON.parse(r['Details JSON']);
    const end = raw.movementHistory.at(-1);
    const away = r.Selection === g['Away Team'];
    // Big Five normal x2. Force a positive move for the total and the home team.
    const spread = r.Market === 'Spread';
    const line = spread ? Math.round(base.fair_home_spread) - 2 : Math.round(base.total) + 2;
    const orientation = spread && away ? -1 : 1;
    const start = line + (spread ? 5 : -5);
    const points = [
      { ...end, snapshotTime: r['First Tracked At'], line: start * orientation, betsPct: 50, moneyPct: 50 },
      { ...end, line: line * orientation, betsPct: 50, moneyPct: 50 },
    ];
    r['Details JSON'] = JSON.stringify({ ...raw, movementHistory: points });
    r.Line = String(line * orientation);
    r['Current Handle %'] = r['Current Bets %'] = '50';
  }
  await freeze();
  set(w.decision);
  await refresh();
  const legacy = payloads('ncaam_public_flip_grades_v2').find((r) => r.markets);
  assert.deepEqual(
    legacy?.markets.map((m) => [m.market, m.grade]),
    [['Total', 'A']],
  );
  const published = await require('../lib/ncaamPublicGradeStore.ts').readPublicHybridGrades(g.Date, [g]);
  assert.deepEqual(published[0].markets, legacy.markets);
});
