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
        fileName:f,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      }).outputText,
      f,
    );
const { primaryCompact } = require('../app/NcaamMobileMatchup.tsx');
const fixtures = require('./fixtures/ncaam-primary-v1.json');
const policy = require('../lib/ncaamMarketTrackingPolicy.ts');
const core = require('../lib/ncaamMarketTracking.ts');
const { conferenceHybridDecision } = require('../lib/ncaamConferenceHybrid.ts');
const { primaryInputs, evaluatePrimary } = require('../lib/ncaamPrimaryEvidence.ts');
const { classification, quantile } = require('../lib/ncaamPrimarySpread.ts');
const store = require('../lib/ncaamPrimaryStore.ts');
const legacyStore = require('../lib/ncaamPublicGradeStore.ts');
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

function database(t, i = 0, upcoming = true, dateShift = 0, earlyLead = 0) {
  // Keep the exact paired replays above intact. Advance the schedule, sources,
  // quote histories and team clocks together for a synthetic Dec 13 ET slate.
  const original = example(i);
  const data = upcoming
    ? JSON.parse(
        JSON.stringify(original).replace(/2026-12-(1[0-3])/g, (_, d) => new Date(Date.UTC(2026,11,Number(d)+1+dateShift)).toISOString().slice(0,10)),
      )
    : original;
  if (earlyLead) {
    const tip=Date.parse(data.g['Game Time']), old=data.splits[0]['Updated At'], early=iso(tip-earlyLead*60000);
    // Advance only the actual final quote and pre-observed baseline; all other
    // source/identity/history fields are unchanged.
    for (const key of ['quotes','splits']) data[key]=JSON.parse(JSON.stringify(data[key]).replaceAll(old,early));
    data.base=JSON.parse(JSON.stringify(data.base).replaceAll(data.base.lockedAt,iso(tip-(earlyLead+1)*60000)));
  }
  const { g, ev, base, quotes, splits } = data;
  const w = gradeWindow(g['Game Time']);
  const at = Date.parse(splits[0]['Updated At']);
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
  t.mock.method(turso, 'readTursoDatasetByDateKeys', async (_, d, dates) => dates.flatMap(day=>payloads(d,day)));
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
  const freeze = async (forecastAt = at, baselineDetails = JSON.stringify(base)) => {
    now = at;
    seed('ncaam_model_forecasts', { 'Details JSON': baselineDetails });
    for (const r of splits) seed('weekly_market_trends', r);
    for (const r of quotes) seed('public_split_snapshots', r);
    now = forecastAt;
    return refresh();
  };
  const read = async () => {
    const b = await require('../lib/ncaamForecasts.ts').readNcaamForecastBundle(g.Date);
    return store.primaryBoard(
      g.Date,
      [g],
      splits,
      b.forecasts,
      b.baseline,
      b.activation,
      now,
      legacyStore.readPublicHybridGrades(g.Date, [g]),
    );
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
  return {
    g,
    ev,
    base,
    quotes,
    splits,
    w,
    at,
    db,
    payloads,
    refresh,
    read,
    freeze,
    settle,
    set: (n) => (now = n),
    skew: (n) => (dbOffset = n),
  };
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
async function workRequest(name,date,ids) {
  const {GET}=require('../app/api/'+name+'/route.ts');
  const res=await GET(new NextRequest('https://example.test/api/'+name+'?sport=NCAAM&view=work&date='+date+'&gameIds='+ids.join(',')));
  return {status:res.status,headers:res.headers,data:await res.json()};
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
test('Astra tiles use the canonical edge and only a released Primary lock can highlight', async (t) => {
  const { refresh, freeze, read, set, w } = database(t);
  await refresh();
  await freeze();
  const [preview] = await read();
  assert.equal(primaryCompact(preview).astraPrimary, false);
  set(w.decision);
  const [saved] = await read();
  const tile = primaryCompact(saved);
  assert.equal(tile.selection, 'Winthrop Eagles +33.5');
  assert.equal(tile.detail, '1.99 pt edge');
  assert.equal(tile.astraPrimary, true);
  assert.equal(tile.projection, undefined);
  const evaluation = saved.evaluation;
  const score = (changes) => ({ ...evaluation, score: { ...evaluation.score, ...changes } });
  assert.equal(primaryCompact({ ...saved, evaluation: score({ edge: -0.126 }) }).detail, '0.13 pt edge');
  for (const change of [
    { state: 'Preview' },
    { state: 'Market only' },
    { state: 'Unavailable', evaluation: undefined },
    { grade: null },
    { sealedAt: undefined },
    { sealedAt: iso(w.decision + 1) },
    { evaluation: score({ combinedHome: null }) },
    { evaluation: score({ classification: 'Watch' }) },
    { evaluation: score({ classification: 'Below threshold' }) },
  ]) {
    const other = primaryCompact({ ...saved, ...change });
    assert.ok(!other.astraPrimary);
    assert.notEqual(other.grade, 'Primary');
  }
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
for (const mode of ['preview deployment', 'disabled', 'late enrollment', 'database after cutoff', 'bad history']) {
  test(mode + ' never gives a grade', async (t) => {
    const { refresh, freeze, set, w, at, skew, read, quotes, payloads } = database(t);
    if (mode === 'preview deployment') process.env.VERCEL_ENV = 'preview';
    if (mode === 'disabled') delete process.env.NCAAM_PRIMARY_SPREAD_ENABLED;
    if (mode === 'late enrollment') set(w.earliestFinal);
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

function simultaneousFlips({ g, splits, quotes, base }) {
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
}

test('enrolled spread cannot leak into flip grades, simultaneous A/B total remains intact', async (t) => {
  const ctx = database(t, 1);
  const { g, refresh, freeze, w, set, payloads } = ctx;
  await refresh();
  simultaneousFlips(ctx);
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

for (const [label, price, basis] of [
  ['unpriced', undefined, undefined],
  ['no basis', '-110', '  '],
  ['no price', '', 'Assumed -110 spread/total prices'],
  ['invalid price', 'NaN', 'Reported'],
  ['assumption conflict', '-115', 'Assumed -110 spread/total prices'],
  ['sourced', '-112', 'Reported'],
])
  test(label + ' does not affect qualification, evidence or settlement', async (t) => {
    const { g, w, quotes, splits, refresh, freeze, set, read, settle, payloads } = database(t);
    await refresh();
    for (const side of [...quotes, ...splits])
      if (side.Market === 'Spread') {
        side.Odds = price;
        side['Odds Basis'] = basis;
      }
    assert.deepEqual((await freeze()).spreadDiagnostics, []);
    assert.equal((await read())[0].grade, null);
    set(w.decision);
    const [v] = await read();
    assert.equal(v.grade, 'Primary');
    assert.equal(v.state, 'Locked');
    assert.equal(v.evaluation.odds, label === 'sourced' ? price : null);
    assert.equal(v.evaluation.oddsBasis, label === 'sourced' ? basis : null);
    assert.deepEqual(payloads(store.primaryDataset)[1], v.evaluation);
    if (label === 'unpriced') {
      stubOtherSurfaces(t);
      const data = await request('sport-public-data', g.Date);
      assert.deepEqual(data.ncaamMarket.primarySpreads, JSON.parse(JSON.stringify([v])));
      const Board = require('../app/NbaBoard.tsx').default;
      const grades = require('react').createElement(Board, { tab: 'Today’s Model Plays', data: data.ncaamMarket });
      const html = require('react-dom/server').renderToStaticMarkup(grades);
      assert.match(html, /Winthrop Eagles \+33\.5/);
      assert.match(html, /Odds -110/);
      assert.match(html, /data-grade="Primary">Graded Play<\/span>/);
      assert.doesNotMatch(html, />Primary[ <]/);
      assert.doesNotMatch(html, /assumed|price unavailable|ScoresAndOdds[^<]*-110/i);
      assert.equal(data.ncaamMarket.primarySpreads[0].evaluation.odds, null);
      assert.equal(data.ncaamMarket.primarySpreads[0].evaluation.oddsBasis, null);
      if (process.env.EZPZ_SMOKE_DIR)
        fs.writeFileSync(process.env.EZPZ_SMOKE_DIR + '/unpriced.json', JSON.stringify(data));
    }
    for (const [away, result] of [
      [71, 'W'],
      [68, 'L'],
    ]) {
      settle(away, 103);
      const [r] = await store.primaryRecords(g.Date);
      assert.equal(r.result, result);
      assert.equal(r.odds, v.evaluation.odds);
      assert.equal(r.oddsBasis, v.evaluation.oddsBasis);
    }
  });

test('unpriced whole spread settles as a push at the locked line', async (t) => {
  const { g, quotes, splits, refresh, freeze, settle } = database(t);
  await refresh();
  for (const r of [...splits, ...quotes])
    if (r.Market === 'Spread') {
      delete r.Odds;
      delete r['Odds Basis'];
      const raw = JSON.parse(r['Details JSON']);
      r.Line = String(Math.sign(+r.Line) * 34);
      raw.movementHistory.at(-1).line = +r.Line;
      r['Details JSON'] = JSON.stringify(raw);
    }
  await freeze();
  settle(69, 103);
  const [r] = await store.primaryRecords(g.Date);
  assert.equal(r?.line, 34);
  assert.equal(r.result, 'P');
  assert.equal(r.odds, null);
});

const marker = (db) =>
  db.prepare('SELECT snapshot_time FROM dataset_rows WHERE dataset=? AND row_index=0').get(store.primaryDataset)
    ?.snapshot_time;
for (const scenario of [
  'late discovery',
  'flag off after cutover',
  'crossing a full seal',
  'pre-cutover slate',
  'already published today',
]) {
  test('spread policy and simultaneous totals · ' + scenario, async (t) => {
    const earlier = scenario === 'pre-cutover slate',
      published = scenario === 'already published today',
      across = scenario === 'crossing a full seal';
    const ctx = database(t, 1, !earlier);
    const { g, w, set, db, refresh, freeze, read, settle, payloads } = ctx;
    simultaneousFlips(ctx);
    if (across || published) delete process.env.NCAAM_PRIMARY_SPREAD_ENABLED;
    if (scenario === 'flag off after cutover') {
      await store.advancePrimary(g.Date, [], [], new Map(), activation, new Map(), Date.now());
      delete process.env.NCAAM_PRIMARY_SPREAD_ENABLED;
    }
    if (scenario === 'late discovery') set(w.earliestFinal);
    const start = iso(Date.now());
    await refresh();
    if (!earlier && !across && !published) assert.equal(marker(db), start);
    else assert.equal(marker(db), undefined);
    assert.equal(payloads(store.primaryDataset).length, 0);
    await freeze();
    if (across) process.env.NCAAM_PRIMARY_SPREAD_ENABLED = '1';
    set(w.decision);
    await refresh();
    if (published) {
      const saved = await legacyStore.readPublicHybridGrades(g.Date, [g]);
      process.env.NCAAM_PRIMARY_SPREAD_ENABLED = '1';
      set(w.decision + 1);
      await refresh();
      assert.equal(marker(db), iso(w.decision + 1));
      assert.deepEqual(await legacyStore.readPublicHybridGrades(g.Date, [g]), saved);
    }
    if (across) assert.equal(marker(db), iso(w.decision));
    if (earlier) assert.equal(marker(db), undefined);
    const historical = earlier || published;
    const markets = historical ? ['Spread', 'Total'] : ['Total'];
    const rows = payloads('ncaam_public_flip_grades_v2');
    assert.deepEqual(
      rows.at(-1).markets.map((m) => m.market),
      markets,
    );
    assert.equal(rows.at(-1).markets.at(-1).grade, 'A');
    if (!historical && !across) assert.ok(rows.every((card) => card.markets.every((m) => m.market === 'Total')));
    if (across)
      assert.deepEqual(
        rows[0].markets.map((m) => m.market),
        ['Spread', 'Total'],
      );
    if (historical) assert.deepEqual(await read(), []);
    else {
      const [view] = await read();
      assert.equal(view.state, 'Unavailable');
      assert.equal(view.grade, null);
    }
    stubOtherSurfaces(t);
    const response = await request('sport-public-data', g.Date);
    const a = response.ncaamMarket;
    if (scenario === 'late discovery') {
      const Board = require('../app/NbaBoard.tsx').default;
      const view = (tab) => require('linkedom').parseHTML(require('react-dom/server')
        .renderToStaticMarkup(require('react').createElement(Board, { tab, data: a }))).document;
      const total = view('Full Slate').querySelector('[aria-label="Total forecast"]');
      assert.equal(total.querySelector('.nbaSelection').textContent, 'Over 163');
      assert.equal(total.querySelector('.nbaGrade, .projectionGradeBadge, [data-grade]'), null);
      assert.doesNotMatch(total.textContent, /pt change|market adjustment/i);
      assert.match(total.textContent, /8\.5 pts/);
      const listing = view('Today’s Model Plays');
      assert.equal(listing.querySelector('article, [aria-label="Total grade"]'), null);
      assert.match(listing.querySelector('.nbaIntro').textContent, /spreads only/);
      assert.equal(a.publicHybridGrades[0].markets[0].grade, 'A');
    }
    if (process.env.EZPZ_SMOKE_DIR && scenario === 'late discovery')
      fs.writeFileSync(process.env.EZPZ_SMOKE_DIR + '/unassigned.json', JSON.stringify(response));
    assert.deepEqual(
      a.publicHybridGrades.flatMap((c) => c.markets.map((m) => m.market)),
      markets,
    );
    assert.deepEqual(a.primarySpreadRecords, []);
    assert.ok(
      [...a.pendingAdjustedGrades, ...a.lastCheckedPendingGrades].every((c) =>
        c.markets.every((m) => m.market === 'Total'),
      ),
    );
    settle(78, 81);
    const records = await legacyStore.readFlipRecords(g.Date);
    assert.deepEqual(
      records.map((m) => m.market),
      markets,
    );
    assert.ok(records.every((r) => r.result !== 'Pending'));
  });
}

test('cutover after T−15 suppresses remaining provisional spreads even without an archive', async (t) => {
  const ctx = database(t, 1);
  const { g, w, db, refresh, freeze, set } = ctx;
  delete process.env.NCAAM_PRIMARY_SPREAD_ENABLED;
  simultaneousFlips(ctx);
  await refresh();
  await freeze();
  // The weekly observation remains valid but no paired archive can publish.
  db.exec("DELETE FROM dataset_rows WHERE dataset='public_split_snapshots'");
  set(w.decision + 1000);
  stubOtherSurfaces(t);
  const board = async () => (await request('sport-public-data', g.Date)).ncaamMarket;
  const pending = (b) =>
    [...b.pendingAdjustedGrades, ...b.lastCheckedPendingGrades].flatMap((c) => c.markets.map((m) => m.market));
  assert.deepEqual(pending(await board()), ['Spread', 'Total']);
  process.env.NCAAM_PRIMARY_SPREAD_ENABLED = '1';
  await refresh();
  const b = await board();
  assert.equal(marker(db), iso(w.decision + 1000));
  assert.deepEqual(pending(b), ['Total']);
  assert.deepEqual(b.publicHybridGrades, []);
  assert.equal(b.primarySpreads[0].state, 'Unavailable');
  assert.equal(b.primarySpreads[0].grade, null);
});

test('a v2 worker crossing activation cannot publish a new spread or leak it through records', async (t) => {
  const ctx = database(t, 1);
  const { db, g, w, refresh, freeze, payloads, set } = ctx;
  delete process.env.NCAAM_PRIMARY_SPREAD_ENABLED;
  simultaneousFlips(ctx);
  await refresh();
  await freeze();
  const full = payloads('ncaam_public_flip_grades_v2')[0];
  const pendingSQL = legacyStore.gradeInsert(full, 'Published');
  set(w.decision);
  process.env.NCAAM_PRIMARY_SPREAD_ENABLED = '1';
  await store.advancePrimary(g.Date, [], [], new Map(), activation, new Map(), Date.now());
  db.exec(pendingSQL);
  assert.deepEqual(await legacyStore.readPublicHybridGrades(g.Date, [g]), []);
  // Simulate an old release which did not have the SQL guard at all.
  db.prepare(
    "UPDATE dataset_rows SET market='Published',imported_at=? WHERE market='Sealed' AND dataset='ncaam_public_flip_grades_v2'",
  ).run(iso(w.decision));
  const [card] = await legacyStore.readPublicHybridGrades(g.Date, [g]);
  assert.deepEqual(card.markets, [full.markets.find((m) => m.market === 'Total')]);
  assert.deepEqual(
    (await legacyStore.readFlipRecords(g.Date)).map((r) => r.market),
    ['Total'],
  );
  assert.deepEqual(payloads('ncaam_public_flip_grades_v2')[0], full);
});

test('Dec 12 frozen market replay has exactly three retrospective qualifiers and no live grades', () => {
  const { dec12Replay } = require('../lib/ncaamDec12Replay.ts');
  const rows = require('../app/data/astra-2026-12-12.json');
  const { sigma } = require('../lib/config/ncaam-primary-spread-v1.json');
  const expected = {
    // Market %, combined %, money %, signed line, fair spread, implied away and home.
    401924915: [56.02, 56.08, 24, 5.5, 3.69, 75.9, 79.6],
    401924747: [55.1, 56.01, 47, 8.5, 6.84, 65.3, 72.2],
    401925714: [55.59, 57.7, 11, 33.5, 31.51, 71.5, 103.0],
  };
  const found = {},
    marketOnly = [];
  let paired = 0,
    unavailable = 0;
  for (const [id, r] of Object.entries(rows)) {
    const game = {
      Date: '2026-12-12',
      'Game ID': id,
      'Game Key': '2026-12-12|ncaam|' + id,
      'Game Time': r.tip,
      'Home Team ID': r.homeId,
      'Away Team ID': r.awayId,
      'Home Team': r.home,
      'Away Team': r.away,
      'Neutral Site': r.neutral,
      Source: 'ESPN NCAAM schedule; ScoresAndOdds market lines',
    };
    const view = dec12Replay(game, true);
    assert.equal(view.state, 'Replay');
    const tile = primaryCompact(view);
    assert.equal(!!tile.astraPrimary, r.primary === true);
    assert.equal(tile.projection, undefined);
    if (id === '401920301') {
      assert.equal(tile.selection, 'North Dakota Fighting Hawks +10.5');
      assert.equal(tile.detail, '0.68 pt edge');
      assert.equal(tile.grade, undefined);
    }
    assert.ok(!('grade' in view) && !('policy' in view) && !('sealedAt' in view));
    assert.deepEqual(
      dec12Replay({ ...game, Completed: 'TRUE', 'Away Score': '123', 'Home Score': '34' }, true),
      view,
    );
    if (!view.evaluation) {
      assert.equal(r.quoteAt, undefined);
      unavailable++;
      continue;
    }
    const s = view.evaluation.score;
    assert.ok(Date.parse(r.quoteAt) <= Date.parse(r.tip) - 900000);
    if (s.combinedHome === null) {
      assert.equal(r.forecastAt, null);
      marketOnly.push(id);
    } else {
      paired++;
      assert.equal(r.forecastAt, r.quoteAt);
    }
    assert.equal(
      view.replayPrimary,
      classification(s.marketHome, s.combinedHome, s.homeMoney, s.awayMoney) === 'Primary',
    );
    assert.ok(Math.abs(s.homePoints + s.awayPoints - s.total) < 1e-10);
    assert.ok(Math.abs(s.homeSpread - (s.homeLine - quantile(s.homeCover) * sigma)) < 1e-10);
    if (view.replayPrimary) {
      assert.equal(s.side, 'Away');
      found[id] = [
        +(100 * (1 - s.marketHome)).toFixed(2),
        +(100 * (1 - s.combinedHome)).toFixed(2),
        s.awayMoney,
        s.line,
        +(-s.homeSpread).toFixed(2),
        +s.awayPoints.toFixed(1),
        +s.homePoints.toFixed(1),
      ];
    }
  }
  assert.deepEqual(found, expected);
  assert.deepEqual(marketOnly, ['401909549', '401911245']);
  assert.deepEqual([paired, unavailable], [69, 20]);
});

test('Dec 12 replay rejects mismatched evidence and stays out of the board API, grades and records', async (t) => {
  const { dec12Replay } = require('../lib/ncaamDec12Replay.ts');
  const { g, w, set, refresh, freeze, settle } = database(t, 0, false);
  assert.ok(dec12Replay(g, true).replayPrimary);
  assert.ok(!dec12Replay(g, false).evaluation);
  for (const changed of [
    { Date: '2026-12-13' },
    { 'Game Key': 'wrong' },
    { 'Game ID': '401924747' },
    { 'Home Team': 'Other' },
    { 'Away Team ID': g['Home Team ID'], 'Home Team ID': g['Away Team ID'] },
    { 'Neutral Site': 'true' },
    { Source: 'Other' },
    { 'Game Time': iso(Date.parse(g['Game Time']) + 1) },
  ])
    assert.equal(dec12Replay({ ...g, ...changed }, true).evaluation, undefined);

  await refresh();
  await freeze();
  set(w.decision);
  await refresh();
  settle(68, 103);
  stubOtherSurfaces(t);
  const data = (await request('sport-public-data', g.Date)).ncaamMarket;
  const before = JSON.stringify(data);
  assert.deepEqual(data.primarySpreads, []);
  assert.deepEqual(data.primarySpreadRecords, []);
  const Board = require('../app/NbaBoard.tsx').default;
  const render = (tab, board = data) =>
    require('react-dom/server').renderToStaticMarkup(require('react').createElement(Board, { tab, data: board }));
  const slate = render('Full Slate');
  for (const text of [
    'Astra replay · Dec 12',
    '<span class="astraPrimaryBadge">Graded Play</span>',
    '1.99 pt edge',
    'Winthrop Eagles +33.5',
    '71.5',
    '103.0',
    'Final score',
    '>68<',
    'Under 174.5',
    '162.7',
  ])
    assert.ok(slate.includes(text), text);
  assert.equal(slate.split('Astra replay').length - 1, 1);
  assert.doesNotMatch(slate, /data-grade="Primary"|Replay Primary|Replay only|Blended home cover|Odds -110|Projected spread/);
  assert.doesNotMatch(render('Today’s Model Plays'), /Astra replay|astraPrimaryBadge/);
  assert.doesNotMatch(render('Full Slate', { ...data, sport: 'NBA' }), /Astra replay|astraPrimaryBadge|astraEdge/);
  for (const day of ['2026-12-11', '2026-12-13'])
    assert.doesNotMatch(render('Full Slate', { ...data, date: day }), /Astra replay|astraPrimaryBadge/);
  const mismatch = render('Full Slate', {
    ...data,
    games: [{ ...data.games[0], 'Game Time': iso(Date.parse(g['Game Time']) + 1) }],
  });
  assert.match(mismatch, /Spread and score unavailable/);
  assert.doesNotMatch(mismatch, /astraPrimaryBadge|Winthrop Eagles \+33.5|Projected score/);
  assert.equal(JSON.stringify(data), before);
  assert.equal(JSON.stringify((await request('ncaam-public-data', g.Date)).ncaamMarket), before);
});


test('college display labels come only from unambiguous provider codes and leave NFL logos unchanged', async t => {
  const team = (id, displayName, abbreviation) => ({ team: { id, displayName, abbreviation, logo: 'img/' + id } });
  const teams = [
    team('2717', 'Western Carolina Catamounts', 'WCU'), team('2016', 'Alcorn State Braves', 'ALCN'),
    team('1', 'Missing'), team('2', 'Not a code', 'Foo Bar'),
    team('3', 'Ambiguous', 'DUP'), team('4', 'Other', 'DUP'),
    team('5', 'First', 'ONE'), team('5', 'Second', 'TWO'),
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ sports: [{ leagues: [{ teams }] }] }));
  const { GET } = require('../app/api/team-logos/route.ts');
  const read = async (sport, query = '&labels=1') => (await GET(new NextRequest('https://local/api/team-logos?sport=' + sport + query))).json();
  const college = await read('NCAAM');
  assert.deepEqual(college.abbreviations, {
    2717: { name: 'Western Carolina Catamounts', code: 'WCU' }, 2016: { name: 'Alcorn State Braves', code: 'ALCN' },
  });
  assert.equal(college.logos.wcu, 'img/2717');
  assert.deepEqual(await read('NCAAM', ''), { ok: true, sport: 'NCAAM', logos: college.logos });
  assert.deepEqual(await read('NFL'), { ok: true, sport: 'NFL', logos: college.logos });
});

test('progressive policy is pinned at enrollment, then locks and settles only its spread', async (t) => {
  const { g,w,set,refresh,freeze,read,settle,payloads,db } = database(t);
  const envKeys=['NCAAM_PROGRESSIVE_FROM_ET','NCAAM_PROGRESSIVE_V2_PACK'];
  const previous=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]));
  t.after(()=>{for(const [k,v] of Object.entries(previous)) if(v==null) delete process.env[k]; else process.env[k]=v;});
  process.env.NCAAM_PROGRESSIVE_FROM_ET=g.Date;
  // Synthetic coefficients to exercise a qualifying home favorite through storage, routes and records.
  const target={scale:12,market:{beta:[.4,0,0,0,0,0,0,0]},team:{beta:[0,0,0,0,0]}};
  process.env.NCAAM_PROGRESSIVE_V2_PACK=require('node:zlib').gzipSync(JSON.stringify({
    weights:{training_cutoff:'2026-11-30T13:00Z',S:target,T:target},seedThrough:'2026-12-12',
    finals:[{id:'999',tip:Date.parse('2026-12-01T00:00Z'),available:Date.parse('2026-12-01T03:00Z'),
      homeId:g['Home Team ID'],awayId:g['Away Team ID'],spread:4,total:6}]
  })).toString('base64');
  await refresh();
  assert.equal(payloads(store.primaryDataset)[0].policy,'ncaam-progressive-v2');
  const waiting=await workRequest('sport-public-data',g.Date,[g["Game ID"]]);
  assert.equal(waiting.data.games[0].spread.state,'awaiting_lock');
  assert.equal(waiting.data.games[0].spread.receipt,null);
  delete process.env.NCAAM_PROGRESSIVE_FROM_ET;
  assert.deepEqual((await freeze()).errors,[]);
  assert.equal(payloads(store.primaryDataset).length,2);
  set(w.decision);
  const [locked]=await read();
  assert.equal(locked.policy,'ncaam-progressive-v2');
  assert.equal(locked.grade,'Primary');
  assert.equal(locked.evaluation.score.letter,'A+');
  assert.equal(locked.evaluation.score.side,'Home');
  assert.equal(locked.evaluation.score.line,-33.5);
  assert.ok(locked.evaluation.score.venueSpread>0);
  assert.equal((await store.primaryRecords(g.Date))[0].grade,'A+');
  // The exact Work read needs no assembler or model preview and never turns
  // an unverified market into a Pass. A missing requested ID stays explicit.
  for(const name of ['sport-public-data','ncaam-public-data']){
    const work=await workRequest(name,g.Date,[g["Game ID"],"401999999"]);
    assert.equal(work.status,200);
    assert.equal(work.headers.get('cache-control'),'no-store');
    assert.equal(work.data.games[0].spread.state,'qualified');
    assert.deepEqual(JSON.parse(JSON.stringify(locked)),work.data.games[0].spread.receipt);
    assert.equal(work.data.games[1].spread.state,'unavailable');
    assert.equal(work.data.coverageComplete,false);
  }
  // A verified, locked below-threshold evaluation is a checked non-qualifier
  // rather than an unavailable or missing result.
  const lockRow=db.prepare("SELECT payload_json FROM dataset_rows WHERE dataset=? AND market='Locked'").get(store.primaryDataset);
  const below=JSON.parse(lockRow.payload_json);
  below.score.tickets=below.score.money;below.score.letter=null;below.score.classification="Below threshold";
  const replace=db.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset=? AND market='Locked'");
  replace.run(JSON.stringify(below),store.primaryDataset);
  assert.equal((await workRequest('sport-public-data',g.Date,[g["Game ID"]])).data.games[0].spread.state,'not_qualified');
  replace.run(lockRow.payload_json,store.primaryDataset);
  // The grade-only response does not touch forecast/history/other datasets.
  const actualSql=turso.runTursoSql, actualRead=turso.readTursoDatasetByDateKeys;
  turso.runTursoSql=async (sql,...args)=>{
    assert.ok(sql.every(q=>q.includes(store.primaryDataset)));
    return actualSql(sql,...args);
  };
  turso.readTursoDatasetByDateKeys=async (sport,dataset,dates)=>{
    assert.equal(dataset,"schedule");
    return actualRead(sport,dataset,dates);
  };
  try{
    assert.equal((await workRequest('sport-public-data',g.Date,[g["Game ID"]])).data.games[0].spread.state,'qualified');
  }finally{turso.runTursoSql=actualSql;turso.readTursoDatasetByDateKeys=actualRead;}
  // Exact requested IDs are mandatory; duplicates/invalid date cannot become
  // successful empty lists.
  assert.equal((await workRequest('sport-public-data',g.Date,[g["Game ID"],g["Game ID"]])).status,400);
  assert.equal((await workRequest('sport-public-data','2026-10-01',[g["Game ID"]])).status,400);
  // Even a verified receipt is not actionable once tip has passed.
  set(Date.parse(g["Game Time"]));
  const ended=await workRequest('sport-public-data',g.Date,[g["Game ID"]]);
  assert.equal(ended.data.games[0].spread.state,'unavailable');
  assert.equal(ended.data.games[0].spread.receipt,null);
  settle(70,105);
  const [record]=await store.primaryRecords(g.Date);
  assert.equal(record.result,'W');
  assert.equal(record.policy,'ncaam-progressive-v2');
  stubOtherSurfaces(t);
  const b=(await request('sport-public-data',g.Date)).ncaamMarket;
  assert.equal(b.primarySpreads[0].evaluation.score.letter,'A+');
  assert.equal(b.primarySpreadRecords[0].result,'W');
  assert.deepEqual(b.ezpzSelections,[]);
  assert.equal(b.primarySpreads[0].evaluation.score.totalGrade,undefined);
});

test('new totals flow locks from exact collector evidence, stays separate from spreads, then publishes and settles', async (t) => {
  const { g, w, base, quotes, refresh, freeze, read, settle, set, db, skew }=database(t,0,true,7);
  const { gzipSync }=require('node:zlib');
  const env=["NCAAM_TOTALS_FORWARD_FROM_ET","NCAAM_TOTALS_FORWARD_V1_PACK"];
  const saved=env.map(k=>process.env[k]);
  t.after(()=>env.forEach((k,i)=>{ if(saved[i]==null) delete process.env[k]; else process.env[k]=saved[i]; }));
  // Synthetic weights deliberately qualify the Over for the existing paired quote fixture.
  process.env.NCAAM_TOTALS_FORWARD_FROM_ET=g.Date;
  process.env.NCAAM_TOTALS_FORWARD_V1_PACK=gzipSync(JSON.stringify({version:"ncaam-totals-1.0.0",seedThrough:"2026-12-19",
    weights:{beta:[2,0,0,0,0,0],market:[0,1,0,0],shift:0,sigma:10},
    finals:[{id:"101",homeId:"8",awayId:"9",tip:Date.parse("2026-11-10T17:00:00Z"),
      available:Date.parse("2026-11-10T19:00:00Z"),spread:0,total:1}]})).toString('base64');
  const research=require('../lib/ncaamTotalsResearchStore.ts');
  await refresh();
  assert.equal((await research.readPublicNcaamTotals(g.Date,true)).length,0);
  skew(6465); // noon: forecast +21.598s, atomic seal +28.063s
  // The production writer is Python; the parsed forecast is identical but these bytes are not JSON.stringify output.
  const renderBaseline = JSON.stringify({...base, proof_note:"José", proof_zero:0},null,2)
    .replace("José","Jos\\u00e9").replace('"proof_zero": 0','"proof_zero": 0.0');
  await freeze(w.decision+21598,renderBaseline);
  set(w.decision+28064);
  skew(0);
  const spreadBefore=await read();
  const [total]=await research.readPublicNcaamTotals(g.Date,true);
  assert.equal(total.side,"Over"); assert.equal(total.grade,"A");
  assert.equal(total.line,Number(quotes.find(x=>x.Market==="Total").Line));
  assert.equal(total.result,"Pending");
  assert.equal(total.sealedAt,iso(w.decision+28063));
  assert.ok(Date.parse(total.quoteAt)<=w.decision);
  assert.ok(!Object.hasOwn(total,"data") && !Object.hasOwn(total,"historyDigest"));
  const spreadAfter=await read();
  assert.equal(spreadAfter[0].evaluation.recordId,spreadBefore[0].evaluation.recordId);
  assert.equal(spreadAfter[0].evaluation.score.line,spreadBefore[0].evaluation.score.line);
  stubOtherSurfaces(t);
  const board=await request('sport-public-data',g.Date);
  const tieredTotal=board.ncaamMarket.totalGrades[0];
  const {confidenceTier,...nativeTotal}=tieredTotal;
  assert.deepEqual(nativeTotal,total);
  assert.deepEqual(confidenceTier,require('../lib/ncaamConfidenceRank.mjs').rankLocked(total,g));
  const compact=await workRequest('sport-public-data',g.Date,[g["Game ID"]]);
  assert.equal(compact.status,200);
  assert.equal(compact.data.games[0].total.state,'qualified');
  assert.deepEqual(compact.data.games[0].total.receipt,total);
  // A saved Pass/watch has a distinct state from unavailable evidence.
  const originalTotalRow=db.prepare("SELECT state,payload_json FROM ncaam_totals_forward_decisions").get();
  const update=db.prepare("UPDATE ncaam_totals_forward_decisions SET state=?,payload_json=?");
  const pass=JSON.parse(originalTotalRow.payload_json);
  Object.assign(pass.decision,{status:"pass",grade:"Pass",pick:"Pass",agrees:false,support:-Math.abs(pass.decision.support),reason:"Market unconfirmed"});
  update.run("pass",JSON.stringify(pass));
  assert.equal((await workRequest('sport-public-data',g.Date,[g["Game ID"]])).data.games[0].total.state,'not_qualified');
  const watch=JSON.parse(originalTotalRow.payload_json);
  Object.assign(watch.decision,{status:"watch",grade:"B−",prob:.525,reason:"Watch only"});
  update.run("watch",JSON.stringify(watch));
  assert.equal((await workRequest('sport-public-data',g.Date,[g["Game ID"]])).data.games[0].total.state,'not_qualified');
  // Incoherent seal proof cannot pass as either a grade or checked non-qualifier.
  watch.schedule["Home Team ID"]="999";
  update.run("watch",JSON.stringify(watch));
  assert.equal((await workRequest('sport-public-data',g.Date,[g["Game ID"]])).data.games[0].total.state,'unavailable');
  update.run(originalTotalRow.state,originalTotalRow.payload_json);
  // Fail a strict total read. It should not silently become an empty list,
  // and the independent receipt surface should have explicit availability.
  const actualSql=turso.runTursoSql;
  turso.runTursoSql=async (sql,...args)=>{
    if(sql.some(q=>q.includes("SELECT d.* FROM ncaam_totals_forward_decisions"))) throw new DOMException("unavailable","TimeoutError");
    return actualSql(sql,...args);
  };
  try{
    const failed=await workRequest('sport-public-data',g.Date,[g["Game ID"]]);
    assert.equal(failed.status,200);
    assert.equal(failed.data.dataAvailability.total,false);
    assert.equal(failed.data.games[0].total.state,'unavailable');
    assert.equal(failed.data.coverageComplete,false);
    turso.runTursoSql=async ()=>{throw new DOMException("unavailable","TimeoutError");};
    const allFailed=await workRequest('sport-public-data',g.Date,[g["Game ID"]]);
    assert.equal(allFailed.status,503);
    assert.equal(allFailed.headers.get('retry-after'),'5');
    assert.equal(allFailed.data.games,undefined);
  }finally{turso.runTursoSql=actualSql;}
  const Board=require('../app/NbaBoard.tsx').default;
  const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(Board,{tab:"Today’s Model Plays",data:board.ncaamMarket}));
  assert.match(html,/aria-label="Total grade"/);
  assert.match(html,/Cover Probability: 57\.9%/);
  assert.match(html,/Graded Play<\/span>/);
  assert.match(html,/💎 Diamond/);
  assert.doesNotMatch(html,/Graded Play · A/);
  const projections=require('react-dom/server').renderToStaticMarkup(require('react').createElement(Board,{tab:"Full Slate",data:board.ncaamMarket}));
  assert.match(projections,/aria-label="Total projection"/);
  assert.match(projections,/Graded Play<\/span>/);
  assert.match(projections,/💎 Diamond/);
  assert.doesNotMatch(projections,/Graded Play · A/);
  assert.match(projections,/Cover Probability: 57\.9%/);
  settle(89,111);
  await research.advanceNcaamTotalsResearch(require('../lib/ncaamMarketCore.ts').ncaamDate(Date.now()),[],[],new Map(),activation,new Map());
  const [scored]=await research.readPublicNcaamTotals(g.Date,false);
  assert.equal(scored.result,"W"); assert.equal(scored.sealedAt,total.sealedAt);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ncaam_totals_forward_decisions').get().n,1);
});

for (const lateBy of [6589, 24427, 180000, 180001]) {
  test('prospective pregame clock: '+lateBy+' ms after T−15', async t=>{
    const {g,w,set,refresh,freeze,read,payloads}=database(t,0,true,7);
    assert.equal(g.Date,'2026-12-20');
    await refresh(); // enroll before the quote window
    set(w.decision+1);
    assert.equal((await read())[0].reason,'Awaiting final pregame lock');
    assert.deepEqual(await store.primaryRecords(g.Date),[]);
    await freeze(w.decision+lateBy);
    const [view]=await read();
    if (lateBy<=180000) {
      assert.equal(view.state,'Locked');
      assert.equal(view.sealedAt,iso(w.decision+lateBy));
      assert.ok(Date.parse(view.evaluation.quoteAt)<=w.decision);
      assert.equal((await store.primaryRecords(g.Date)).length,1);
      // A later pass must not replace the already validated exact result.
      set(w.decision+240000);
      await refresh();
      assert.equal(payloads(store.primaryDataset).length,2);
      assert.equal((await read())[0].sealedAt,view.sealedAt);
    } else {
      assert.equal(view.reason,'No paired decision saved by T−12');
      assert.equal(view.grade,null);
      assert.equal(payloads(store.primaryDataset).length,1);
    }
  });
}
test('grace cannot create a grade from a post-T−15 quote, a live preview, or a tardy database commit',async t=>{
  const {g,w,ev,quotes,refresh,freeze,read,skew}=database(t,0,true,7);
  await refresh();
  const late=quotes.map(q=>({...q,'Updated At':iso(w.decision+1)}));
  assert.throws(()=>primaryInputs(g,late,ev,w.decision+1000,true),/Outside T−15 quote window/);
  assert.throws(()=>primaryInputs(g,quotes,ev,w.decision+1000,false),/Outside pregame decision window/);
  skew(1);
  const outcome=await freeze(w.decision+180000);
  assert.ok(outcome.spreadDiagnostics.some(e=>e.gameId===g['Game ID'] && /database clock/.test(e.reason)));
  assert.equal((await read())[0].grade,null);
});

for (const offset of [180001, 300321, 480000, 480001]) {
  test('Dec 22 freeze keeps the original data cutoff with a later seal: '+offset, async t=>{
    const {g,w,set,refresh,freeze,read,payloads}=database(t,0,true,9);
    assert.equal(g.Date,'2026-12-22');
    await refresh();
    set(w.decision+300000); // Replicate the 7:20 retry for a 7:30 tip.
    assert.equal((await read())[0].reason,'Awaiting final pregame lock');
    await freeze(w.decision+offset);
    const [view]=await read();
    if (offset<=480000) {
      assert.equal(view.state,'Locked');
      assert.equal(view.sealedAt,iso(w.decision+offset));
      assert.ok(Date.parse(view.evaluation.quoteAt)<=w.decision);
      assert.equal(payloads(store.primaryDataset).length,2);
    } else {
      assert.equal(view.reason,'No paired decision saved by T−7');
      assert.equal(view.grade,null);
      assert.equal(payloads(store.primaryDataset).length,1);
    }
  });
}

test('the extended seal cannot admit a newer quote or change the prior slate cutoff', async t=>{
  const {primaryGradeWindow}=require('../lib/ncaamPublicGrades.ts');
  const {g,w,ev,quotes,refresh,read,seed,set,payloads}=database(t,0,true,9);
  assert.equal(primaryGradeWindow('2026-12-21',g['Game Time']).sealBy,w.decision+180000);
  assert.equal(primaryGradeWindow('2026-12-19',g['Game Time']).sealBy,w.decision);
  await refresh();
  const late=quotes.map(q=>({...q,'Updated At':iso(w.decision+1)}));
  assert.throws(()=>primaryInputs(g,late,ev,w.decision+240000,true,true),/Outside T−15 quote window/);
  set(w.deadline+1);
  await refresh();
  assert.equal((await read())[0].grade,null);
  assert.equal(payloads(store.primaryDataset).length,1);
});

test('projection badges honor the dated seal grace without moving the market cutoff',()=>{
  for (const [date,tipoff,grace] of [
    ['2026-12-19','2026-12-20T00:00Z',0],
    ['2026-12-21','2026-12-22T00:00Z',3],
    ['2026-12-22','2026-12-23T00:00Z',8],
  ]) {
    const tip=Date.parse(tipoff), quote=iso(tip-20*60_000+32_797), decision=tip-15*60_000;
    const v={date,tipoff,policy:'ncaam-progressive-v2',state:'Locked',grade:'Primary',away:'A',home:'H',
      sealedAt:iso(decision+grace*60_000),evaluation:{quoteAt:quote,lockedAt:quote,score:{classification:'Primary',combinedHome:.56,side:'Home',line:-3.5,edge:2,letter:'B'}}};
    assert.equal(primaryCompact(v).astraPrimary,true);
    assert.equal(primaryCompact({...v,sealedAt:iso(decision+grace*60_000+1)}).astraPrimary,false);
    assert.equal(primaryCompact({...v,evaluation:{...v.evaluation,quoteAt:iso(decision+1),lockedAt:iso(decision+1)}}).astraPrimary,false);
  }
});


test('prospective T−27 exact spread and total locks publish through Work immediately, retain the first receipt', async t=>{
  const {g,w,at,refresh,freeze,read,set,payloads,db}=database(t,0,true,16,27);
  assert.equal(g.Date,'2026-12-29');
  const keys=['NCAAM_PROGRESSIVE_FROM_ET','NCAAM_PROGRESSIVE_V2_PACK','NCAAM_TOTALS_FORWARD_FROM_ET','NCAAM_TOTALS_FORWARD_V1_PACK'];
  const old=keys.map(k=>process.env[k]);
  t.after(()=>keys.forEach((k,i)=>{if(old[i]==null)delete process.env[k];else process.env[k]=old[i];}));
  const gzip=require('node:zlib').gzipSync;
  const target={scale:12,market:{beta:[.4,0,0,0,0,0,0,0]},team:{beta:[0,0,0,0,0]}};
  process.env.NCAAM_PROGRESSIVE_FROM_ET=g.Date;
  process.env.NCAAM_PROGRESSIVE_V2_PACK=gzip(JSON.stringify({
    weights:{training_cutoff:'2026-11-30T13:00Z',S:target,T:target},seedThrough:'2026-12-12',
    finals:[{id:'999',tip:Date.parse('2026-12-01T00:00Z'),available:Date.parse('2026-12-01T03:00Z'),
      homeId:g['Home Team ID'],awayId:g['Away Team ID'],spread:4,total:6}]
  })).toString('base64');
  process.env.NCAAM_TOTALS_FORWARD_FROM_ET=g.Date;
  process.env.NCAAM_TOTALS_FORWARD_V1_PACK=gzip(JSON.stringify({version:'ncaam-totals-1.0.0',seedThrough:'2026-12-19',
    weights:{beta:[2,0,0,0,0,0],market:[0,1,0,0],shift:0,sigma:10},
    finals:[{id:'101',homeId:'8',awayId:'9',tip:Date.parse('2026-11-10T17:00:00Z'),
      available:Date.parse('2026-11-10T19:00:00Z'),spread:0,total:1}]})).toString('base64');
  await refresh();
  const outcome=await freeze(at+1000);
  assert.deepEqual(outcome.errors,[]);
  const [spread]=await read();
  assert.equal(spread.state,'Locked',JSON.stringify(spread));
  assert.equal(spread.grade,'Primary');
  assert.equal(Date.parse(spread.evaluation.quoteAt),at);
  assert.equal(primaryCompact(spread).astraPrimary,true);
  const compact=await workRequest('sport-public-data',g.Date,[g['Game ID']]);
  assert.equal(compact.status,200);
  assert.equal(compact.data.games[0].spread.state,'qualified');
  assert.equal(compact.data.games[0].total.state,'qualified');
  assert.equal(Date.parse(compact.data.games[0].total.receipt.quoteAt),at);
  assert.equal((await store.primaryRecords(g.Date)).length,1);
  set(w.decision);
  await refresh();
  assert.equal(payloads(store.primaryDataset).length,2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ncaam_totals_forward_decisions').get().n,1);
  assert.equal((await read())[0].sealedAt,spread.sealedAt);
});

test('early market freeze is prospective, exact boundary, complete-readiness gated, and retains fallback', ()=>{
  const {advanceNcaamMarkets}=require('../lib/ncaamMarketCore.ts');
  const {finalCaptureInWindow,EARLY_FINAL_FROM}=require('../lib/pregameFinalWindow.ts');
  const {g,quotes}=example();
  const tip=Date.parse('2026-12-30T03:00Z'), at=tip-30*60000;
  const incoming=quotes.map(q=>({...q,'Game Time':iso(tip),'Updated At':iso(at),'Snapshot Status':'LIVE','Frozen At':''}));
  const key=incoming[0]['Game Key'], ready=new Set([key]);
  assert.equal(finalCaptureInWindow(tip,at),true);
  assert.equal(finalCaptureInWindow(tip,at-1),false);
  assert.equal(finalCaptureInWindow(EARLY_FINAL_FROM+29*60000-1,EARLY_FINAL_FROM-1),false);
  assert.equal(advanceNcaamMarkets(incoming,[],at,undefined,ready).finals.length,4);
  assert.equal(advanceNcaamMarkets(incoming,[],at).finals.length,0);
  assert.equal(advanceNcaamMarkets(incoming,[],tip-20*60000).finals.length,4);
  assert.equal(advanceNcaamMarkets(incoming,[],tip,undefined,ready).finals.length,0);
  assert.equal(advanceNcaamMarkets(incoming,[],at-1,undefined,ready).finals.length,0);
});

test('verified revised fixture re-enrolls and locks both markets from a new baseline, not an old final', async t=>{
  const {g,w,at,refresh,freeze,read,set,payloads,db,base,splits,quotes,ev}=database(t,0,true,16,27);
  const keys=['NCAAM_PROGRESSIVE_FROM_ET','NCAAM_PROGRESSIVE_V2_PACK','NCAAM_TOTALS_FORWARD_FROM_ET','NCAAM_TOTALS_FORWARD_V1_PACK'];
  const oldEnv=keys.map(k=>process.env[k]);t.after(()=>keys.forEach((k,i)=>{if(oldEnv[i]==null)delete process.env[k];else process.env[k]=oldEnv[i];}));
  const gzip=require('node:zlib').gzipSync,target={scale:12,market:{beta:[.4,0,0,0,0,0,0,0]},team:{beta:[0,0,0,0,0]}};
  process.env.NCAAM_PROGRESSIVE_FROM_ET=g.Date;
  process.env.NCAAM_PROGRESSIVE_V2_PACK=gzip(JSON.stringify({weights:{training_cutoff:'2026-11-30T13:00Z',S:target,T:target},seedThrough:'2026-12-12',
    finals:[{id:'999',tip:Date.parse('2026-12-01T00:00Z'),available:Date.parse('2026-12-01T03:00Z'),homeId:g['Home Team ID'],awayId:g['Away Team ID'],spread:4,total:6}]})).toString('base64');
  process.env.NCAAM_TOTALS_FORWARD_FROM_ET=g.Date;
  process.env.NCAAM_TOTALS_FORWARD_V1_PACK=gzip(JSON.stringify({version:'ncaam-totals-1.0.0',seedThrough:'2026-12-19',
    weights:{beta:[2,0,0,0,0,0],market:[0,1,0,0],shift:0,sigma:10},
    finals:[{id:'101',homeId:'8',awayId:'9',tip:Date.parse('2026-11-10T17:00Z'),available:Date.parse('2026-11-10T19:00Z'),spread:0,total:1}]})).toString('base64');
  await refresh();await freeze(at+1000);
  const prior=(await read())[0];assert.equal(prior.state,'Locked');
  const oldSchedule={...g},newTip=iso(Date.parse(g['Game Time'])+30*60000),revisionAt=w.decision;
  set(revisionAt);
  const {recoverNcaamFixtures,readRevisionMarketSeed}=require('../lib/ncaamFixtureRecovery.ts');
  const {saveNcaamMarketRows,archiveNcaamFinalMarkets}=require('../lib/ncaamMarketStore.ts');
  const {advanceNcaamMarkets}=require('../lib/ncaamMarketCore.ts');
  const revised=await recoverNcaamFixtures([{...g,'Game Time':newTip,'Venue ID':'9012','Venue Name':'New Venue','Schedule Observed At':iso(revisionAt)}],revisionAt,async()=>true);
  assert.equal(revised.rejected.size,0,revised.errors.join(';'));
  Object.assign(g,revised.schedule[0]);ev.tipoff=newTip;
  assert.equal(payloads(store.primaryDataset).length,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ncaam_totals_forward_decisions').get().n,0);
  await refresh();assert.equal(payloads(store.primaryDataset).length,1);
  const newAt=Date.parse(newTip)-27*60000,baseAt=newAt-60000;
  // Earlier fixture cannot freeze despite matching event and team identities.
  assert.equal(require('../lib/ncaamFixtureIdentity.ts').fixtureForecastMatches(g,base),false);
  const seed=await readRevisionMarketSeed([g]);assert.equal(seed.length,4);
  const incoming=seed.map(r=>({...r,'Game Time':newTip,'Updated At':iso(newAt),'Frozen At':'','Snapshot Status':'LIVE',
    'Fixture Revision':g['Fixture Revision'],'Fixture Revision At':g['Fixture Revision At']}));
  const advanced=advanceNcaamMarkets(incoming,seed,newAt,{gameKeys:new Set(),errors:[]},new Set([g['Game Key']]),new Set([g['Game Key']]));
  assert.equal(advanced.finals.length,4);
  const b=JSON.parse(JSON.stringify(base).replaceAll(base.tipoff,newTip).replaceAll(base.lockedAt,iso(baseAt)));
  Object.assign(b,{recordId:base.recordId+'|rfixture',fixture_revision:g['Fixture Revision'],fixture_venue_id:'9012',schedule_observed_at:iso(revisionAt+1000)});
  // Actual baseline is a new immutable record, never an altered old forecast.
  db.prepare(`INSERT INTO dataset_rows(sport,dataset,row_index,payload_json,date_key,game_key,market,selection,snapshot_time,imported_at)
    VALUES('NCAAM','ncaam_model_forecasts',(SELECT MAX(row_index)+1 FROM dataset_rows WHERE dataset='ncaam_model_forecasts'),?,?,?,?,?,?,?)`)
    .run(JSON.stringify({'Details JSON':JSON.stringify(b)}),g.Date,g['Game Key'],'Forecast',b.recordId,b.lockedAt,b.lockedAt);
  set(newAt);
  await saveNcaamMarketRows('weekly_market_trends',advanced.latest);
  await archiveNcaamFinalMarkets(g.Date,[g],newAt);
  set(newAt+1000);
  const outcome=await refresh();assert.deepEqual(outcome.errors,[]);
  const compact=await workRequest('sport-public-data',g.Date,[g['Game ID']]);
  assert.equal(compact.status,200);
  assert.equal(compact.data.games[0].spread.state,'qualified',JSON.stringify(compact.data.games[0]));
  assert.equal(compact.data.games[0].total.state,'qualified',JSON.stringify(compact.data.games[0]));
  assert.equal(Date.parse(compact.data.games[0].spread.receipt.evaluation.quoteAt),newAt);
  assert.equal(Date.parse(compact.data.games[0].total.receipt.quoteAt),newAt);
  const records=await store.primaryRecords(g.Date);
  assert.equal(records.length,1);
  assert.ok(records[0].confidenceTier,JSON.stringify(records[0]));
  const overlay=require('../lib/ncaamConfidenceRank.mjs');
  assert.deepEqual(records[0].confidenceTier,overlay.rankLocked(compact.data.games[0].spread.receipt,g));
  const totalReceipt=compact.data.games[0].total.receipt;
  const totals=await require('../lib/ncaamTotalsResearchStore.ts').readPublicNcaamTotals(g.Date,true,Date.now(),true);
  assert.equal(totals.length,1);
  assert.deepEqual(totals[0].confidenceTier,overlay.rankLocked(totalReceipt,g));
  const response=await require('../app/api/current-graded-records/route.ts').GET(new NextRequest('https://example.com/api/current-graded-records?sport=NCAAM'));
  const recordRows=(await response.json()).rows;
  assert.equal(response.status,200);
  assert.equal(recordRows.length,2);
  assert.deepEqual(recordRows.find(r=>r.market==='Spread').confidenceTier,records[0].confidenceTier);
  assert.deepEqual(recordRows.find(r=>r.market==='Total').confidenceTier,totals[0].confidenceTier);
  stubOtherSurfaces(t);
  const board=(await request('sport-public-data',g.Date)).ncaamMarket;
  assert.deepEqual(board.primarySpreads[0].confidenceTier,records[0].confidenceTier);
  assert.deepEqual(board.totalGrades[0].confidenceTier,totals[0].confidenceTier);
  const Board=require('../app/NbaBoard.tsx').default;
  const React=require('react'), {renderToStaticMarkup}=require('react-dom/server');
  for(const tab of ["Full Slate","Today’s Model Plays"]){
    const html=renderToStaticMarkup(React.createElement(Board,{tab,data:board}));
    assert.match(html,/Graded Play<\/span>/);
    assert.match(html,/confidenceTierBadge/);
    assert.doesNotMatch(html,/Graded Play · [AB]/);
  }
  assert.equal(board.primarySpreads[0].evaluation.score.letter,records[0].grade);
  assert.equal(board.totalGrades[0].grade,totals[0].grade);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ncaam_totals_forward_decisions').get().n,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ncaam_fixture_revisions_v1 WHERE old_schedule LIKE ?").get('%'+oldSchedule['Game Time']+'%').n,1);
  // Two otherwise matching saved receipts cannot produce a confident rank.
  db.prepare(`INSERT INTO dataset_rows(sport,dataset,row_index,payload_json,date_key,game_key,game,market,selection,result,source_hash,snapshot_time,imported_at)
    SELECT sport,dataset,(SELECT MAX(row_index)+1 FROM dataset_rows WHERE dataset=?),payload_json,date_key,game_key,game,market,selection,result,source_hash,snapshot_time,imported_at
    FROM dataset_rows WHERE dataset=? AND market='Locked'`).run(store.primaryDataset,store.primaryDataset);
  const ambiguous=await store.primaryRecords(g.Date);
  assert.equal(ambiguous.length,1);
  assert.equal(ambiguous[0].confidenceTier,undefined);
  const duplicate=(await request('sport-public-data',g.Date)).ncaamMarket.primarySpreads[0];
  assert.equal(duplicate.confidenceTier,undefined);
  assert.equal(duplicate.state,'Unavailable');
});

test('progressive preview survives newer market tape using only its exact saved observation', (t) => {
  const target={scale:12,market:{beta:[.4,0,0,0,0,0,0,0]},team:{beta:[0,0,0,0,0]}};
  t.mock.method(require('../lib/ncaamProgressiveConfig.ts'),'readNcaamProgressivePack',()=>({
    weights:{training_cutoff:'2026-11-30T13:00Z',S:target,T:target},seedThrough:'2026-12-12',finals:[]
  }));
  const fixture=example(), {g,base,ev,bases,at}=fixture;
  // Use the same complete genuine-input fixture as the other evaluator tests,
  // but build a live rather than final preview at its original capture.
  const rows=fixture.quotes.map(r=>({...r,"Snapshot Status":"LIVE","Frozen At":"","Snapshot Time ET":""}));
  const input=core.ncaamTrackingInputs(g,rows,at);
  const hybrid=conferenceHybridDecision(base,ev);
  const digest=core.ncaamTrackingDigest(core.ncaamTrackingFingerprint(base,input,'uncapped-v1',hybrid));
  const f=core.buildNcaamTrackedForecast(base,input,activation,at,digest,'uncapped-v1',false,false,hybrid);
  const {lastSavedPrimaryPreview}=require('../lib/ncaamPrimaryEvidence.ts');
  const progressive='ncaam-progressive-v2';
  const original=evaluatePrimary(g,rows,ev,[f],bases,activation,at,false,false,progressive,[]);
  assert.ok(original.recordId,original.reason);
  assert.equal(original.score.classification,'Primary');
  assert.equal(original.score.letter,'A+');
  const later=at+60_000;
  const moved=rows.map(r=>{
    const raw=JSON.parse(r['Details JSON']);
    const last=raw.movementHistory.at(-1);
    const line=last.line+(r.Market==='Spread'?(r.Selection===g['Home Team']?1:-1):1);
    raw.movementHistory.push({...last,line,snapshotTime:iso(later)});
    return {...r,Line:String(line),'Updated At':iso(later),'Details JSON':JSON.stringify(raw)};
  });
  const saved=lastSavedPrimaryPreview(g,moved,ev,[f],bases,activation,later,[]);
  assert.ok(saved);
  assert.deepEqual(saved.score,original.score);
  assert.equal(saved.quoteAt,original.quoteAt);
  assert.equal(saved.recordId,original.recordId);
  assert.equal(saved.odds,null);
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const Matchup=require('../app/NcaamMobileMatchup.tsx').default;
  const rendered=renderToStaticMarkup(React.createElement(Matchup,{game:g,primary:{
    ...saved,state:'Preview',grade:null,evaluation:saved,lastSavedPreview:true
  },forecast:f}));
  assert.match(rendered,/Pending · A\+/);
  assert.match(rendered,/Last saved ·/);
  assert.doesNotMatch(rendered,/Graded Play/);
  assert.equal(lastSavedPrimaryPreview(g,moved.slice(0,3),ev,[f],bases,activation,later,[]),undefined);
  assert.equal(lastSavedPrimaryPreview(g,moved,ev,[f],bases,activation,Date.parse(g['Game Time']),[]),undefined);
  const corrupt=structuredClone(moved);
  const raw=JSON.parse(corrupt[0]['Details JSON']);
  raw.movementHistory.find(p=>p.snapshotTime===original.quoteAt).betsPct+=2;
  corrupt[0]['Details JSON']=JSON.stringify(raw);
  assert.equal(lastSavedPrimaryPreview(g,corrupt,ev,[f],bases,activation,later,[]),undefined);
});

test('actual Richmond preview renders a provisional tier badge, never a locked grade',()=>{
 const {fixture:g,receipt:v,observedAt}=require('./fixtures/ncaam-confidence-pending-richmond.json');
 const {withNcaamProjectionRanks,withNcaamConfidenceRank}=require('../lib/ncaamConfidenceTiers.ts');
 const now=Date.parse(observedAt);
 const preview=withNcaamProjectionRanks(v,[g],now);
 assert.equal(preview.pendingConfidenceTier.tier,'Silver');
 assert.equal(preview.confidenceTier,undefined);
 assert.equal(withNcaamConfidenceRank(v,[g]).confidenceTier,undefined);
 assert.equal(withNcaamProjectionRanks(v,[g,g],now).pendingConfidenceTier,undefined);
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const Matchup=require('../app/NcaamMobileMatchup.tsx').default;
 const render=(game,primary)=>renderToStaticMarkup(React.createElement(Matchup,{game,primary}));
 const html=render(g,preview);
 assert.match(html,/Pending<\/span>/);
 assert.doesNotMatch(html,/Pending · B/);
 assert.match(render(g,{...preview,pendingConfidenceTier:undefined}),/Pending · B/);
 assert.match(html,/data-provisional="true"[^>]*>🥈 Silver/);
 assert.match(html,/8\.5/);
 assert.doesNotMatch(html,/Graded Play/);
 const after=withNcaamProjectionRanks(v,[g],Date.parse(v.tipoff));
 assert.equal(after.pendingConfidenceTier,undefined);
 assert.doesNotMatch(render({...g,Status:'STATUS_IN_PROGRESS'},after),/confidenceTierBadge/);
 const noGrade={...v,evaluation:{...v.evaluation,score:{...v.evaluation.score,classification:'Below threshold'}}};
 assert.doesNotMatch(render(g,withNcaamProjectionRanks(noGrade,[g],now)),/confidenceTierBadge/);
});

test('current NCAAM spread recovers an enrolled pregame model after the old save deadline without admitting in-game inputs',async t=>{
 const {g,w,set,skew,refresh,freeze,read,db,payloads,at}=database(t,0,true,18);
 const envKeys=['NCAAM_PROGRESSIVE_FROM_ET','NCAAM_PROGRESSIVE_V2_PACK'];const before=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]));
 t.after(()=>{for(const [k,v] of Object.entries(before))if(v==null)delete process.env[k];else process.env[k]=v;});
 process.env.NCAAM_PROGRESSIVE_FROM_ET=g.Date;
 const target={scale:12,market:{beta:[.4,0,0,0,0,0,0,0]},team:{beta:[0,0,0,0,0]}};
 process.env.NCAAM_PROGRESSIVE_V2_PACK=require('node:zlib').gzipSync(JSON.stringify({weights:{training_cutoff:'2026-11-30T13:00Z',S:target,T:target},seedThrough:'2026-12-12',
 finals:[{id:'999',tip:Date.parse('2026-12-01T00:00Z'),available:Date.parse('2026-12-01T03:00Z'),homeId:g['Home Team ID'],awayId:g['Away Team ID'],spread:4,total:6}]})).toString('base64');
 await refresh();
 assert.equal(payloads(store.primaryDataset).length,1);
 skew(120*60000);await freeze();skew(0);
 assert.equal(payloads(store.primaryDataset).length,1);
 const after=Math.max(Date.parse(g["Game Time"])+120000,Date.parse("2026-12-31T19:10:00Z"));
 set(after);
 const stamp=db.prepare("UPDATE dataset_rows SET imported_at=? WHERE dataset='public_split_snapshots'");
 stamp.run(iso(after));await refresh();assert.equal(payloads(store.primaryDataset).length,1);
 stamp.run(iso(at));await refresh();await refresh();
 assert.equal(payloads(store.primaryDataset).length,2);
 const [card]=await read();assert.equal(card.state,"Locked");assert.equal(card.grade,"Primary");
 assert.equal(card.evaluation.recovery.source,"public_split_snapshots");assert.equal(card.sealedAt,iso(after));
 // The verified receipt also has to illuminate the Projections badge,
 // even when its actual archive publication happened after the old cutoff.
 assert.equal(primaryCompact(card).astraPrimary,true);
 const malformed=structuredClone(card);
 malformed.evaluation.recovery.forecastAt=iso(after);
 assert.equal(primaryCompact(malformed).astraPrimary,false);
 const unmarked=structuredClone(card); delete unmarked.evaluation.recovery;
 assert.equal(primaryCompact(unmarked).astraPrimary,false);
 const React=require("react"),{renderToStaticMarkup}=require("react-dom/server");
 const Tile=require("../app/NcaamMobileMatchup.tsx").default;
 const total={policy:"ncaam-totals-1.0.0",date:g.Date,gameId:g["Game ID"],tipoff:g["Game Time"],
   away:g["Away Team"],home:g["Home Team"],awayId:g["Away Team ID"],homeId:g["Home Team ID"],
   sealedAt:iso(after),quoteAt:card.evaluation.quoteAt,grade:"B",side:"Over",line:150.5,probability:.56,edge:2,
   result:"Pending",recoveredPregame:true};
 const html=renderToStaticMarkup(React.createElement(Tile,{game:{...g,Status:"STATUS_IN_PROGRESS"},primary:card,totalGrade:total}));
 assert.match(html,/data-primary="true"/);
 const document=require("linkedom").parseHTML(html).document;
 for(const market of ["Spread","Total"])assert.match(document.querySelector('[aria-label="'+market+' projection"]').textContent,/Graded Play/);
});
