const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const coverageApi = require('./load-typescript.cjs')(path.resolve(__dirname, '../lib/scoresAndOddsBettingSplits.ts'));

// Exercise production parsing, recovery, read and scheduled-write paths with
// an in-memory store and clock. No test contacts a feed or production database.
function harness(now = '2026-09-26T01:09:00Z', useSource = false, officialGames, adjacent = {}) {
  let currentTime = Date.parse(now);
  const tables = {};
  const writes = [], reads = [];
  let feed = [];
  let warnings = [], appendError = null;
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [currentTime])); }
    static now() { return currentTime; }
  }
  const storage = {
    ensureSportWorksheet: async () => {},
    readSportWorksheet: async (_sport, table) => { reads.push({table}); return tables[table] || []; },
    readSportWorksheetByDateKeys: async (_sport, table, dates) => { reads.push({table, dates}); return (tables[table] || []).filter(row => dates.includes(row.Date)); },
    appendSportRows: async (sport, table, _headers, rows) => {
      if (appendError && table === 'odds_snapshot') throw appendError;
      writes.push({ sport, table, rows });
      tables[table] = [...(tables[table] || []), ...rows];
    },
    upsertSportRows: async (sport, table, _headers, rows, key, dates) => {
      writes.push({ sport, table, rows, dates });
      const map = new Map((tables[table] || []).map(row => [key(row), row]));
      for (const row of rows) map.set(key(row), row);
      tables[table] = [...map.values()];
    },
    writeSportWorksheet: async (sport, table, _headers, rows) => {
      writes.push({ sport, table, rows }); tables[table] = rows;
    },
  };
  const source = fs.readFileSync(path.join(__dirname, '../lib/footballWeeklyMarket.ts'), 'utf8') + `
    export const timing = { ncaafKickoffEpoch, ncaafMinutesUntilEvent, resolveNcaafSnapshot, ncaafHistoryForPlay, weeklyRow, loadPostedSplits, normalizeNcaafHistoryForPlay, indexCanonicalFootballDates, ncaafCanonicalMarketSideIdentity, loadNcaafLiveKickoffAuthorityRows, ncaafSupersededDate, storedFootballWeek, correctUpcomingFootballWeek, loadNflRolloverAuthorityRows };
    ${useSource ? '' : 'loadPostedSplits = async () => ({ splits: testFeed(), errors: testWarnings() } as any);'}
  `;
  const code = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }}).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, Date: Clock, Error, Intl, console, process,
    ...(officialGames ? { URL, AbortSignal, fetch: async (url) => ({ ok: true,
      json: async () => String(url).includes('/summary?') ? adjacent.summary : ({ events: officialGames }) }) } : {}),
    testFeed: () => feed,
    testWarnings: () => [...warnings],
    require: id => id === './footballScheduleSource' ? { loadFootballWeekSchedule: async (_s,d) => adjacent.rows?.filter(r=>r.Date===d)||[] } : id === './collegeSourceIdentity' ? require('./load-typescript.cjs')(require('node:path').resolve(__dirname,'../lib/collegeSourceIdentity.ts')) : id === './sportSheets' ? storage : id === './pregameFinalWindow' || id === './marketProjectionTracking' ? require('./load-typescript.cjs')(path.resolve(__dirname, '../lib', id.slice(2) + '.ts')) : {
      SCORES_AND_ODDS_SOURCE: 'ScoresAndOdds',
      loadScoresAndOddsConsensus: async () => ({ splits: feed }),
      assessScoresAndOddsMarketCoverage: useSource ? coverageApi.assessScoresAndOddsMarketCoverage
        : () => ({ ok: true, receivedGames: 1, expectedGames: 1, missingGames: [], incompleteGames: [] }),
    },
  });
  return { ...exports, tables, writes, reads, setFeed: rows => { feed = rows; }, setWarnings: rows => { warnings = rows; }, failAppend: error => { appendError = error; }, setTime: time => { currentTime = Date.parse(time); } };
}

function play(kickoff = '2026-09-25T16:00:00-04:00') {
  return {
    date: '2026-09-25', week: 'Week 5', game: 'Army @ Temple', gameKey: '2026-09-25|army|temple',
    gameTime: kickoff, awayTeam: 'Army', homeTeam: 'Temple', market: 'Total',
    selection: 'Over', selectionTeam: '', side: 'Over', sideGroup: 'Over',
    line: 48.5, odds: '-110', betsPct: 58, moneyPct: 50, gapPct: -8,
    score: 50, tier: 'Pass', signals: [], snapshotStatus: 'FINAL_PREGAME',
    updatedAt: '09/24/2026, 11:49:01 PM EDT', frozenAt: '09/24/2026, 11:49:01 PM EDT',
  };
}

function observation(p, time, extra = {}) {
  return {
    Date: p.date, 'Game Key': p.gameKey, 'Game Time': p.gameTime, Game: p.game,
    'Away Team': p.awayTeam, 'Home Team': p.homeTeam, Market: p.market, Side: p.side,
    Selection: p.selection, Line: String(p.line), Odds: p.odds,
    'Bets %': String(p.betsPct), 'Handle %': String(p.moneyPct),
    'Snapshot Time ET': time, Source: 'ScoresAndOdds', ...extra,
  };
}

function seed(h, p, rows) {
  h.tables.weekly_market_trends = [h.timing.weeklyRow(p)];
  h.tables.odds_snapshot = rows;
  h.tables.schedule = [{ Date: p.date, 'Away Team': p.awayTeam, 'Home Team': p.homeTeam, 'Game Time': p.gameTime }];
}

// Scheduled refreshes reuse the compact history saved on each weekly play.
function persistedHistory(rows) {
  return rows.map(row => ({ snapshotTime: row['Snapshot Time ET'], line: Number(row.Line),
    odds: row.Odds, betsPct: Number(row['Bets %']), moneyPct: Number(row['Handle %']) }));
}

test('CMU and EMU stay separate through abbreviated schedule names, a favorite change and the final freeze', async () => {
  const kickoff = '2026-11-05T00:30:00.000Z';
  const official = [{ date: kickoff, competitions: [{ date: kickoff, competitors: [
    { homeAway: 'away', team: { location: 'Central Michigan', shortDisplayName: 'C Michigan' } },
    { homeAway: 'home', team: { location: 'Eastern Michigan', shortDisplayName: 'E Michigan' } },
  ] }] }];
  const h = harness('2026-11-04T23:40:00Z', true, official);
  h.tables.schedule = [{ Date: '2026-11-04', 'Away Team': 'Central Michigan',
    'Home Team': 'Eastern Michigan', 'Game Time': kickoff }];
  const source = { date: '2026-11-04', eventTime: '19:30', game: 'Central Michigan @ Eastern Michigan',
    awayTeam: 'Central Michigan', homeTeam: 'Eastern Michigan', market: 'Spread', side: '' };
  const quotes = awayLine => [
    { ...source, selectionTeam: source.awayTeam, selection: `${source.awayTeam} ${awayLine}`,
      line: awayLine, odds: '-110', betsPct: 44, moneyPct: 53 },
    { ...source, selectionTeam: source.homeTeam, selection: `${source.homeTeam} ${-awayLine}`,
      line: -awayLine, odds: '-115', betsPct: 56, moneyPct: 47 },
  ];
  h.setFeed(quotes(1.5));
  await h.syncPostedFootballMarkets('NCAAF');
  assert.ok(h.reads.filter(r=>r.table==='weekly_market_trends').every(r=>r.dates?.includes('2026-11-04') && !r.dates.includes('2026-09-01')));
  assert.ok(h.writes.filter(r=>r.table==='weekly_market_trends').every(r=>r.dates?.includes('2026-11-04')));
  assert.equal(h.tables.weekly_market_trends.length, 2, 'Both spread sides must survive the canonical storage key');
  h.setTime('2026-11-05T00:14:00Z');
  h.setFeed(quotes(-3));
  await h.syncPostedFootballMarkets('NCAAF');
  h.setTime('2026-11-05T00:21:00Z');
  h.setFeed(quotes(-4.5)); // A later quote cannot change the locked line or put it in the team label.
  await h.syncPostedFootballMarkets('NCAAF');
  const stored = h.tables.weekly_market_trends.map(r => JSON.parse(r['Details JSON']));
  assert.equal(stored.length, 2);
  for (const [team, line, bets, money, first] of [
    ['Central Michigan', -3, 44, 53, 1.5], ['Eastern Michigan', 3, 56, 47, -1.5],
  ]) {
    const p = stored.find(p => p.selectionTeam === team);
    assert(p, team); assert.equal(p.line, line); assert.equal(p.betsPct, bets); assert.equal(p.moneyPct, money);
    assert.equal(p.snapshotStatus, 'FINAL_PREGAME');
    assert.equal(p.frozenAt, '11/04/2026, 7:14:00 PM EST');
    assert.equal(p.movementHistory[0].line, first);
    assert(p.movementHistory.every(point => point.betsPct === bets && point.moneyPct === money));
    assert.equal(p.selection, team, 'The display label cannot retain a different source line after freezing');
  }
  const read = await h.readWeeklyFootballMarket('NCAAF', { dateKeys: ['2026-11-04'], hydrateHistory: false });
  assert.equal(read.trendPlays.length, 2, 'Read-time alias deduplication must retain both teams');
});

test('legacy short schedule names cannot collapse CMU/EMU and exact Michigan State identity wins over token overlap', async () => {
  for (const [away, home, scheduleAway, scheduleHome] of [
    ['Central Michigan', 'Eastern Michigan', 'C Michigan', 'E Michigan'],
    ['Michigan', 'Michigan State', 'Michigan', 'Michigan State'],
  ]) {
    const h = harness('2026-11-04T23:40:00Z', true), kickoff = '2026-11-05T00:30:00.000Z';
    const p = { ...play(kickoff), date: '2026-11-04', game: `${away} @ ${home}`,
      gameKey: '2026-11-04|legacy', awayTeam: away, homeTeam: home, market: 'Spread', side: '',
      selection: away, selectionTeam: away, line: -3, movementHistory: [],
      updatedAt: '11/04/2026, 7:14:00 PM EST', frozenAt: '11/04/2026, 7:14:00 PM EST' };
    h.tables.schedule = [{ Date: p.date, 'Away Team': scheduleAway, 'Home Team': scheduleHome, 'Game Time': kickoff }];
    h.tables.weekly_market_trends = [h.timing.weeklyRow(p), h.timing.weeklyRow({ ...p, selection: home, selectionTeam: home, line: 3 })];
    const read = await h.readWeeklyFootballMarket('NCAAF', { hydrateHistory: false });
    assert.equal(read.trendPlays.length, 2, `${away} / ${home}`);
    assert.equal(new Set(read.trendPlays.map(p => p.selectionTeam)).size, 2);
  }
});

test('ambiguous school labels are rejected and a history normalizer cannot relabel the opponent as its own side', async () => {
  const h = harness('2026-11-04T23:40:00Z', true), kickoff = '2026-11-05T00:30:00.000Z';
  const p = { ...play(kickoff), date: '2026-11-04', game: 'Central Michigan @ Eastern Michigan',
    gameKey: '2026-11-04|central michigan|eastern michigan', awayTeam: 'Central Michigan', homeTeam: 'Eastern Michigan',
    market: 'Spread', side: '', selection: 'Central Michigan', selectionTeam: 'Central Michigan', line: -3 };
  h.tables.schedule = [{ Date: p.date, 'Away Team': p.awayTeam, 'Home Team': p.homeTeam, 'Game Time': kickoff }];
  h.setFeed([{ ...p, selectionTeam: 'Michigan', eventTime: '19:30' }]);
  await assert.rejects(h.timing.loadPostedSplits('NCAAF', h.tables.schedule), /no NCAAF market sides/);
  const away = observation(p, '11/04/2026, 7:14:00 PM EST');
  const home = { ...away, Selection: 'E Michigan', Line: '3', 'Bets %': '56' };
  const foreign = { ...away, 'Home Team': 'Toledo', Line: '-10' };
  const normalized = h.timing.normalizeNcaafHistoryForPlay(p, [away, home, foreign]);
  assert.equal(normalized.length, 1); assert.equal(normalized[0].Line, '-3');
  assert.equal(normalized[0].Selection, 'Central Michigan');
});

test('NCAAF collection retains a usable total and reports the unpublished spread without repeating a successful save', async () => {
  const h = harness('2026-11-04T22:00:00Z', true), kickoff = '2026-11-05T00:00:00.000Z';
  h.tables.schedule = [{ Date: '2026-11-04', 'Away Team': 'Toledo', 'Home Team': 'Sacramento State', 'Game Time': kickoff }];
  h.setFeed(['Over', 'Under'].map((side, i) => ({ date: '2026-11-04', eventTime: '19:00',
    game: 'Toledo @ Sacramento State', awayTeam: 'Toledo', homeTeam: 'Sacramento State',
    market: 'Total', side, selection: side, selectionTeam: '', line: 52.5, odds: '-110',
    betsPct: i ? 85 : 15, moneyPct: i ? 34 : 66 })));
  const result = await h.syncPostedFootballMarkets('NCAAF');
  assert.equal(result.refreshCompleted, true);
  assert.equal(result.coverage.ok, false);
  assert(result.errors.some(error => error.includes('0/2 spread sides, 2/2 total sides')));
  assert.equal(h.tables.weekly_market_trends.length, 2);
  assert(h.tables.weekly_market_trends.every(row => row.Market === 'Total'));
});

for (const sport of ['NFL', 'NCAAF']) test(`${sport} refresh success distinguishes feed warnings from a failed archive save`, async () => {
  const h = harness('2026-09-25T18:00:00Z');
  const p = { ...play(), snapshotStatus: 'LIVE', frozenAt: undefined };
  seed(h, p, []);
  h.setFeed([{ ...p, eventTime: p.gameTime, warningKey: '', warning: '', warningTone: 'neutral', warningNegative: false }]);
  h.setWarnings(['ScoresAndOdds returned 200 parsed market sides; 166 matched the schedule before validation.']);
  const saved = await h.syncPostedFootballMarkets(sport);
  assert.equal(saved.refreshCompleted, true);
  assert.equal(saved.marketHistoryRowsAppended, 1);
  assert.equal(saved.errors.length, 1);
  h.failAppend(new Error('database unavailable'));
  const failed = await h.syncPostedFootballMarkets(sport);
  assert.equal(failed.refreshCompleted, false);
  assert.equal(failed.marketHistoryRowsAppended, 0);
  assert.ok(failed.errors.some(error => error.includes('Market history append failed: database unavailable')));
});

test('NCAAF kickoff handles ISO offsets, UTC, ET clocks, winter and invalid times', () => {
  const h = harness();
  for (const time of ['2026-09-25T16:00:00-04:00', '2026-09-25T20:00:00Z', '4:00 PM', '16:00', '2026-09-25T16:00:00']) {
    assert.equal(h.timing.ncaafKickoffEpoch('2026-09-25', time), Date.parse('2026-09-25T20:00:00Z'));
  }
  assert.equal(h.timing.ncaafKickoffEpoch('2026-09-25', '2026-09-25T22:30:00-04:00'), Date.parse('2026-09-26T02:30:00Z'));
  assert.equal(h.timing.ncaafKickoffEpoch('2026-12-05', '7:30 PM ET'), Date.parse('2026-12-06T00:30:00Z'));
  assert.equal(h.timing.ncaafMinutesUntilEvent('2026-09-25', 'TBD'), null);
});

test('NCAAF binds a stale timestamp clock to the canonical game date and ignores cross-day history', () => {
  const h = harness('2026-09-26T04:45:00Z'); // 12:45 AM ET on game day.
  const original = play('2026-09-25T16:00:00-04:00');
  const p = {
    ...original,
    date: '2026-09-26',
    gameKey: '2026-09-26|army|temple',
    gameTime: '2026-09-25T16:00:00-04:00',
  };
  const rows = [
    observation(p, '09/25/2026, 3:44:00 PM EDT', { Date: '2026-09-25' }),
    observation(p, '09/26/2026, 12:40:00 AM EDT'),
  ];
  assert.equal(
    h.timing.ncaafKickoffEpoch(p.date, p.gameTime),
    Date.parse('2026-09-26T20:00:00Z'),
  );
  const repaired = h.timing.resolveNcaafSnapshot(p, rows, []);
  assert.equal(repaired.snapshotStatus, 'LIVE');
  assert.equal(repaired.frozenAt, undefined);
  assert.equal(repaired.updatedAt, '09/26/2026, 12:40:00 AM EDT');
  assert.equal(h.timing.ncaafHistoryForPlay(repaired, rows).length, 1);
});

test('midnight placeholder kickoff never finalizes a current-day game', () => {
  const h = harness('2026-09-26T15:03:00Z'); // 11:03 AM ET.
  const original = play('2026-09-26T00:00:00-04:00');
  const p = {
    ...original,
    date: '2026-09-26',
    gameKey: '2026-09-26|army|temple',
    gameTime: '2026-09-26T00:00:00-04:00',
    snapshotStatus: 'FINAL_PREGAME',
    updatedAt: '09/25/2026, 11:43:59 PM EDT',
    frozenAt: '09/25/2026, 11:43:59 PM EDT',
  };
  const rows = [
    observation(p, '09/25/2026, 11:43:59 PM EDT'),
    observation(p, '09/26/2026, 11:00:00 AM EDT', { Line: '49.5', 'Bets %': '61' }),
  ];
  assert.ok(Number.isNaN(h.timing.ncaafKickoffEpoch(p.date, p.gameTime)));
  const repaired = h.timing.resolveNcaafSnapshot(p, rows, []);
  assert.equal(repaired.snapshotStatus, 'LIVE');
  assert.equal(repaired.frozenAt, undefined);
  assert.equal(repaired.updatedAt, '09/26/2026, 11:00:00 AM EDT');
  assert.equal(repaired.line, 49.5);
  assert.equal(repaired.betsPct, 61);
});

test('scheduled NCAAF capture keeps polling when kickoff is still a midnight placeholder', async () => {
  const h = harness('2026-09-26T15:03:00Z');
  const original = play('2026-09-26T00:00:00-04:00');
  const p = {
    ...original,
    date: '2026-09-26',
    gameKey: '2026-09-26|army|temple',
    gameTime: '2026-09-26T00:00:00-04:00',
    snapshotStatus: 'LIVE',
    updatedAt: '09/26/2026, 10:58:00 AM EDT',
    frozenAt: undefined,
  };
  seed(h, p, [observation(p, '09/26/2026, 10:58:00 AM EDT')]);
  h.setFeed([{ ...p, eventTime: p.gameTime, line: 50.5, betsPct: 63, moneyPct: 51,
    warningKey: '', warning: '', warningTone: 'neutral', warningNegative: false }]);
  await h.syncPostedFootballMarkets('NCAAF');
  assert.equal(h.tables.odds_snapshot.length, 2);
  const stored = JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']);
  assert.equal(stored.snapshotStatus, 'LIVE');
  assert.equal(stored.frozenAt, undefined);
});

test('active NCAAF source kickoff replaces a stale stored kickoff before lock resolution', async () => {
  const h = harness('2026-09-26T15:30:00Z'); // 11:30 AM ET.
  const original = play('2026-09-26T10:00:00-04:00');
  const p = {
    ...original,
    date: '2026-09-26',
    gameKey: '2026-09-26|army|temple',
    gameTime: '2026-09-26T10:00:00-04:00',
    snapshotStatus: 'FINAL_PREGAME',
    updatedAt: '09/26/2026, 9:44:00 AM EDT',
    frozenAt: '09/26/2026, 9:44:00 AM EDT',
  };
  const rows = [
    observation(p, '09/26/2026, 9:44:00 AM EDT'),
    observation(p, '09/26/2026, 11:20:00 AM EDT', { Line: '49.5', 'Bets %': '61' }),
  ];
  seed(h, p, rows);
  h.setFeed([{
    ...p,
    eventTime: '2026-09-26T19:30:00-04:00',
    line: 49.5,
    betsPct: 61,
    moneyPct: 50,
    warningKey: '',
    warning: '',
    warningTone: 'neutral',
    warningNegative: false,
  }]);
  await h.syncPostedFootballMarkets('NCAAF');
  const stored = JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']);
  assert.equal(stored.gameTime, '2026-09-26T19:30:00-04:00');
  assert.equal(stored.snapshotStatus, 'LIVE');
  assert.equal(stored.frozenAt, undefined);
  assert.equal(stored.updatedAt, '09/26/2026, 11:30:00 AM EDT');
});

test('NCAAF read path repairs a stale stored kickoff from the canonical schedule', async () => {
  const h = harness('2026-09-26T15:30:00Z');
  const original = play('2026-09-26T10:00:00-04:00');
  const p = {
    ...original,
    date: '2026-09-26',
    gameKey: '2026-09-26|army|temple',
    gameTime: '2026-09-26T10:00:00-04:00',
    snapshotStatus: 'FINAL_PREGAME',
    updatedAt: '09/26/2026, 9:44:00 AM EDT',
    frozenAt: '09/26/2026, 9:44:00 AM EDT',
  };
  h.tables.weekly_market_trends = [h.timing.weeklyRow(p)];
  h.tables.odds_snapshot = [
    observation(p, '09/26/2026, 9:44:00 AM EDT'),
    observation(p, '09/26/2026, 11:20:00 AM EDT', { Line: '49.5', 'Bets %': '61' }),
  ];
  h.tables.schedule = [{
    Date: p.date,
    'Away Team': p.awayTeam,
    'Home Team': p.homeTeam,
    'Game Time': '2026-09-26T19:30:00-04:00',
  }];
  const result = await h.readWeeklyFootballMarket('NCAAF');
  assert.equal(result.trendPlays.length, 1);
  assert.equal(result.trendPlays[0].gameTime, '2026-09-26T19:30:00-04:00');
  assert.equal(result.trendPlays[0].snapshotStatus, 'LIVE');
  assert.equal(result.trendPlays[0].frozenAt, undefined);
  assert.equal(result.trendPlays[0].updatedAt, '09/26/2026, 11:20:00 AM EDT');
});

test('NCAAF read path keeps a stale stored kickoff display-only when canonical time is still unknown', async () => {
  const h = harness('2026-09-26T15:30:00Z');
  const original = play('2026-09-26T10:00:00-04:00');
  const p = {
    ...original,
    date: '2026-09-26',
    gameKey: '2026-09-26|army|temple',
    gameTime: '2026-09-26T10:00:00-04:00',
    snapshotStatus: 'FINAL_PREGAME',
    updatedAt: '09/26/2026, 9:44:00 AM EDT',
    frozenAt: '09/26/2026, 9:44:00 AM EDT',
  };
  h.tables.weekly_market_trends = [h.timing.weeklyRow(p)];
  h.tables.odds_snapshot = [
    observation(p, '09/26/2026, 9:44:00 AM EDT'),
    observation(p, '09/26/2026, 11:20:00 AM EDT', { Line: '49.5', 'Bets %': '61' }),
  ];
  h.tables.schedule = [{
    Date: p.date,
    'Away Team': p.awayTeam,
    'Home Team': p.homeTeam,
    'Game Time': '2026-09-26T00:00:00-04:00',
  }];
  const result = await h.readWeeklyFootballMarket('NCAAF');
  assert.equal(result.trendPlays.length, 1);
  assert.equal(result.trendPlays[0].gameTime, '2026-09-26T10:00:00-04:00');
  // The stored 10:00 AM time is display-only: at 11:30 AM this would already
  // be final if the lock resolver trusted it. It must remain LIVE.
  assert.equal(result.trendPlays[0].snapshotStatus, 'LIVE');
  assert.equal(result.trendPlays[0].frozenAt, undefined);
  assert.equal(result.trendPlays[0].updatedAt, '09/26/2026, 11:20:00 AM EDT');
});

test('NCAAF read path recovers a missing display time from same-day model rows without trusting it for lock', async () => {
  const h = harness('2026-09-26T15:30:00Z');
  const original = play('');
  const p = {
    ...original,
    date: '2026-09-26',
    gameKey: '2026-09-26|army|temple',
    gameTime: '',
    snapshotStatus: 'FINAL_PREGAME',
    updatedAt: '09/26/2026, 9:44:00 AM EDT',
    frozenAt: '09/26/2026, 9:44:00 AM EDT',
  };
  h.tables.weekly_market_trends = [h.timing.weeklyRow(p)];
  h.tables.odds_snapshot = [
    observation(p, '09/26/2026, 9:44:00 AM EDT'),
    observation(p, '09/26/2026, 11:20:00 AM EDT', { Line: '49.5', 'Bets %': '61' }),
  ];
  h.tables.schedule = [{
    Date: p.date,
    'Away Team': p.awayTeam,
    'Home Team': p.homeTeam,
    'Game Time': '2026-09-26T00:00:00-04:00',
  }];
  h.tables.all_game_trends = [{
    Date: p.date,
    'Away Team': p.awayTeam,
    'Home Team': p.homeTeam,
    'Game Time': '7:30 PM',
  }];

  const result = await h.readWeeklyFootballMarket('NCAAF');
  assert.equal(result.trendPlays.length, 1);
  assert.equal(result.trendPlays[0].gameTime, '7:30 PM');
  assert.equal(result.trendPlays[0].snapshotStatus, 'LIVE');
  assert.equal(result.trendPlays[0].frozenAt, undefined);
});

test('premature lock recovers actual T-15 observation, market values and bounded history', () => {
  const h = harness(); const p = play();
  const rows = [
    observation(p, '09/24/2026, 11:49:01 PM EDT'),
    observation(p, '09/25/2026, 3:44:02 PM EDT', { Line: '49.5', 'Bets %': '60' }),
    observation(p, '09/25/2026, 3:49:00 PM EDT', { Line: '50.5' }),
    observation(p, '09/25/2026, 9:04:00 PM EDT', { Line: '70.5', 'Bets %': '90' }),
  ];
  const recovered = h.timing.resolveNcaafSnapshot(p, rows, []);
  assert.equal(recovered.snapshotStatus, 'FINAL_PREGAME');
  assert.equal(recovered.updatedAt, '09/25/2026, 3:44:02 PM EDT');
  assert.equal(recovered.frozenAt, recovered.updatedAt);
  assert.equal(recovered.line, 49.5);
  assert.equal(recovered.betsPct, 60);
  assert.equal(h.timing.ncaafHistoryForPlay(recovered, rows).length, 2);
  h.setTime('2026-09-26T04:00:00Z');
  assert.deepEqual(h.timing.resolveNcaafSnapshot(recovered, rows, []), recovered);
});

test('late game remains LIVE until its own lock and stale history is never fabricated as final', () => {
  const h = harness(); const p = play('2026-09-25T22:30:00-04:00');
  const rows = [observation(p, '09/25/2026, 3:48:59 AM EDT'), observation(p, '09/25/2026, 9:04:00 PM EDT')];
  const live = h.timing.resolveNcaafSnapshot(p, rows, []);
  assert.equal(live.snapshotStatus, 'LIVE');
  assert.equal(live.frozenAt, undefined);
  assert.equal(live.updatedAt, rows[1]['Snapshot Time ET']);
  h.setTime('2026-09-26T02:16:00Z');
  assert.equal(h.timing.resolveNcaafSnapshot(live, rows, []).snapshotStatus, 'LIVE');
  h.setTime('2026-09-26T02:21:00Z');
  assert.equal(h.timing.resolveNcaafSnapshot(live, rows, []).snapshotStatus, 'MISSED_LOCK');
});

test('NCAAF API read repairs old locks without exposing post-lock chart prices or writes', async () => {
  const h = harness(); const p = play();
  seed(h, p, [observation(p, '09/24/2026, 11:49:01 PM EDT'),
    observation(p, '09/25/2026, 3:44:02 PM EDT'),
    observation(p, '09/25/2026, 9:04:00 PM EDT', { Line: '70.5' })]);
  const result = await h.readWeeklyFootballMarket('NCAAF');
  assert.equal(result.trendPlays.length, 1);
  const current = result.trendPlays[0];
  assert.equal(current.updatedAt, '09/25/2026, 3:44:02 PM EDT');
  assert.equal(current.movementHistory.at(-1).snapshotTime, current.updatedAt);
  assert.equal(current.highLine, 48.5);
  assert.equal(h.writes.length, 0);
});

test('scheduled NCAAF collection stops at cutoff and persists recovered finals even after source removal', async () => {
  const h = harness('2026-09-25T21:09:00Z'); const p = play();
  const rows = [observation(p, '09/25/2026, 3:44:02 PM EDT')];
  seed(h, { ...p, movementHistory: persistedHistory(rows) }, rows);
  // A completed matchup remains on the source; never ingest this in-game line.
  h.setFeed([{ ...p, eventTime: p.gameTime, line: 70.5 }]);
  await h.syncPostedFootballMarkets('NCAAF');
  assert.equal(h.tables.odds_snapshot.length, 1);
  const stored = JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']);
  assert.equal(stored.frozenAt, '09/25/2026, 3:44:02 PM EDT');
  assert.equal(stored.line, 48.5);
  h.setFeed([]);
  await h.syncPostedFootballMarkets('NCAAF');
  assert.equal(JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']).frozenAt, stored.frozenAt);
  assert.ok(h.writes.every(write => write.sport === 'NCAAF'));
});

test('scheduled NCAAF collection captures through T-10 then freezes the real observation closest to T-15', async () => {
  const h = harness('2026-09-25T19:44:00Z'); const p = play();
  seed(h, p, []);
  h.setFeed([{ ...p, eventTime: p.gameTime, warningKey: '', warning: '', warningTone: 'neutral', warningNegative: false }]);
  await h.syncPostedFootballMarkets('NCAAF');
  assert.equal(h.tables.odds_snapshot.length, 1);
  assert.equal(JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']).snapshotStatus, 'LIVE');
  h.setTime('2026-09-25T19:49:00Z');
  await h.syncPostedFootballMarkets('NCAAF');
  assert.equal(h.tables.odds_snapshot.length, 2);
  assert.equal(JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']).snapshotStatus, 'LIVE');
  h.setTime('2026-09-25T19:51:00Z');
  await h.syncPostedFootballMarkets('NCAAF');
  assert.equal(h.tables.odds_snapshot.length, 2);
  const final = JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']);
  assert.equal(final.snapshotStatus, 'FINAL_PREGAME');
  assert.equal(final.frozenAt, '09/25/2026, 3:44:00 PM EDT');
});


test('NCAAF read and scheduled paths preserve compact canonical history despite alias rows', async () => {
  const h = harness('2026-09-26T17:05:00Z'); // 1:05 PM ET, five minutes after kickoff.
  const short = {
    ...play('2026-09-26T13:00:00-04:00'),
    date: '2026-09-26',
    game: 'Sam Houston at Texas Tech',
    gameKey: '2026-09-26|sam houston|texas tech',
    awayTeam: 'Sam Houston',
    homeTeam: 'Texas Tech',
    snapshotStatus: 'LIVE',
    updatedAt: '09/26/2026, 10:00:00 AM EDT',
    frozenAt: undefined,
  };
  const full = {
    ...short,
    game: 'Sam Houston Bearkats at Texas Tech Red Raiders',
    gameKey: '2026-09-26|sam houston bearkats|texas tech red raiders',
    awayTeam: 'Sam Houston Bearkats',
    homeTeam: 'Texas Tech Red Raiders',
    snapshotStatus: 'FINAL_PREGAME',
    updatedAt: '09/26/2026, 12:44:00 PM EDT',
    frozenAt: '09/26/2026, 12:44:00 PM EDT',
  };

  h.tables.odds_snapshot = [
    observation(short, '09/26/2026, 10:00:00 AM EDT'),
    observation(short, '09/26/2026, 11:00:00 AM EDT', { Line: '49.5', 'Bets %': '58' }),
    observation(short, '09/26/2026, 12:00:00 PM EDT', { Line: '50.5', 'Bets %': '62' }),
    observation(full, '09/26/2026, 12:44:00 PM EDT', { Line: '51.5', 'Bets %': '66' }),
  ];
  // Current collectors persist the canonical game's history with each play;
  // scheduled refreshes no longer hydrate it from the raw archive.
  h.tables.weekly_market_trends = [
    h.timing.weeklyRow({ ...short, movementHistory: persistedHistory(h.tables.odds_snapshot) }),
    h.timing.weeklyRow({ ...full, movementHistory: persistedHistory(h.tables.odds_snapshot) }),
  ];
  h.tables.schedule = [{
    Date: '2026-09-26',
    'Away Team': 'Sam Houston Bearkats',
    'Home Team': 'Texas Tech Red Raiders',
    'Game Time': '2026-09-26T13:00:00-04:00',
  }];

  const result = await h.readWeeklyFootballMarket('NCAAF');
  assert.equal(result.trendPlays.length, 1);
  assert.equal(result.trendPlays[0].awayTeam, 'Sam Houston Bearkats');
  assert.equal(result.trendPlays[0].homeTeam, 'Texas Tech Red Raiders');
  assert.equal(result.trendPlays[0].snapshotStatus, 'FINAL_PREGAME');
  assert.equal(result.trendPlays[0].updatedAt, '09/26/2026, 12:44:00 PM EDT');
  assert.equal(result.trendPlays[0].firstTrackedAt, '09/26/2026, 10:00:00 AM EDT');
  assert.deepEqual(
    Array.from(result.trendPlays[0].movementHistory, (point) => point.snapshotTime),
    [
      '09/26/2026, 10:00:00 AM EDT',
      '09/26/2026, 11:00:00 AM EDT',
      '09/26/2026, 12:00:00 PM EDT',
      '09/26/2026, 12:44:00 PM EDT',
    ],
  );

  // The scheduled tracker must persist that complete path into Details JSON so
  // the public NCAAF route can remain on its fast no-hydration read.
  h.setFeed([]);
  await h.syncPostedFootballMarkets('NCAAF');
  const fast = await h.readWeeklyFootballMarket('NCAAF', {
    dateKeys: ['2026-09-26'],
    hydrateHistory: false,
  });
  assert.equal(fast.trendPlays.length, 1);
  assert.deepEqual(
    Array.from(fast.trendPlays[0].movementHistory, (point) => point.snapshotTime),
    [
      '09/26/2026, 10:00:00 AM EDT',
      '09/26/2026, 11:00:00 AM EDT',
      '09/26/2026, 12:00:00 PM EDT',
      '09/26/2026, 12:44:00 PM EDT',
    ],
  );
});

test('source kickoff survives real mapping, persistence, fast reads and lock when schedule time is unknown', async () => {
  const h = harness('2026-10-03T16:44:00Z', true);
  const p = { ...play(''), date: '2026-10-03', gameKey: '2026-10-03|army|temple',
    snapshotStatus: 'LIVE', frozenAt: undefined, updatedAt: '10/03/2026, 12:40:00 PM EDT' };
  seed(h, p, []);
  h.tables.schedule[0]['Game Time'] = '00:00';
  h.setFeed([{ ...p, eventTime: '13:00', sourceUrl: 'https://www.scoresandodds.com/ncaaf/consensus-picks' }]);
  await h.syncPostedFootballMarkets('NCAAF');
  let stored = JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']);
  assert.equal(stored.sourceKickoff, '2026-10-03T17:00:00.000Z');
  assert.equal(stored.gameTime, stored.sourceKickoff);
  const fast = await h.readWeeklyFootballMarket('NCAAF', { hydrateHistory: false });
  assert.equal(fast.trendPlays[0].gameTime, stored.sourceKickoff);
  h.setTime('2026-10-03T16:51:00Z');
  await h.syncPostedFootballMarkets('NCAAF');
  stored = JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']);
  assert.equal(stored.snapshotStatus, 'FINAL_PREGAME');
  assert.equal(stored.frozenAt, '10/03/2026, 12:44:00 PM EDT');
  assert.equal(h.tables.odds_snapshot.length, 1);
  // After the source removes the game, the verified clock still controls reads.
  h.setFeed([]);
  const read = await h.readWeeklyFootballMarket('NCAAF');
  assert.equal(read.trendPlays[0].snapshotStatus, 'FINAL_PREGAME');
  assert.equal(read.trendPlays[0].gameTime, stored.sourceKickoff);
});

test('cross-date market is rejected and verified midnight differs from a placeholder', async () => {
  const h = harness('2026-10-03T16:44:00Z', true);
  const p = { ...play(''), date: '2026-10-03', gameKey: '2026-10-03|army|temple' };
  seed(h, p, []);
  h.setFeed([{ ...p, date: '2026-10-04', eventTime: '13:00' }]);
  await assert.rejects(h.timing.loadPostedSplits('NCAAF', h.tables.schedule), /no NCAAF market sides/);
  const midnight = '2026-10-04T04:00:00.000Z';
  assert.equal(h.timing.ncaafKickoffEpoch('2026-10-04', midnight, midnight), Date.parse(midnight));
  assert.ok(Number.isNaN(h.timing.ncaafKickoffEpoch('2026-10-04', midnight)));
  h.tables.weekly_market_trends = [h.timing.weeklyRow({ ...p, sourceKickoff: '2026-10-02T17:00:00.000Z' })];
  const read = await h.readWeeklyFootballMarket('NCAAF', { hydrateHistory: false });
  assert.equal(read.trendPlays[0].gameTime, '');
});

test('verified schedule overrides a one-hour source error in mapping, reads and final locks', async () => {
  const kickoff = '2026-11-01T02:00:00.000Z';
  const h = harness('2026-11-01T00:44:00Z', true, [{ date: kickoff, competitions: [{ date: kickoff,
    competitors: [{ homeAway: 'away', team: { shortDisplayName: 'Army' } },
      { homeAway: 'home', team: { shortDisplayName: 'Temple' } }] }] }]);
  const p = { ...play(kickoff), date: '2026-10-31', gameKey: '2026-10-31|army|temple',
    gameTime: '2026-11-01T01:00:00.000Z', sourceKickoff: '2026-11-01T01:00:00.000Z',
    snapshotStatus: 'LIVE', frozenAt: undefined, updatedAt: '10/31/2026, 8:40:00 PM EDT' };
  seed(h, p, []);
  h.setFeed([{ ...p, eventTime: '21:00' }]);
  await h.syncPostedFootballMarkets('NCAAF');
  let stored = JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']);
  assert.equal(stored.gameTime, kickoff);
  const display = await h.readWeeklyFootballMarket('NCAAF', { hydrateHistory: false });
  assert.equal(display.trendPlays[0].gameTime, kickoff);
  h.setTime('2026-11-01T00:51:00Z');
  await h.syncPostedFootballMarkets('NCAAF');
  stored = JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']);
  assert.equal(stored.snapshotStatus, 'LIVE', 'the erroneous source clock must not finalize an hour early');
  h.setTime('2026-11-01T01:44:00Z');
  await h.syncPostedFootballMarkets('NCAAF');
  h.setTime('2026-11-01T01:51:00Z');
  await h.syncPostedFootballMarkets('NCAAF');
  stored = JSON.parse(h.tables.weekly_market_trends[0]['Details JSON']);
  assert.equal(stored.snapshotStatus, 'FINAL_PREGAME');
  assert.equal(stored.frozenAt, '10/31/2026, 9:44:00 PM EDT');
});

test('Eastern kickoff conversion follows the game date across the fall clock change', () => {
  const h = harness();
  assert.equal(h.nflKickoffIso('2026-10-31', '7:30 PM ET'), '2026-10-31T23:30:00.000Z');
  assert.equal(h.nflKickoffIso('2026-11-01', '1:00 PM ET'), '2026-11-01T18:00:00.000Z');
});

test('collector accepts the flexed exact source quartet and refuses a prior-date, untimed, or wrong-clock quote', async () => {
  const h=harness('2026-11-28T16:45:00Z',true), date='2026-11-28', kickoff='2026-11-28T18:00:00Z';
  const p={...play(kickoff),date,awayTeam:'Florida Atlantic',homeTeam:'East Carolina',game:'Florida Atlantic @ East Carolina',gameKey:date+'|florida atlantic|east carolina'};
  const official={Date:date,'Away Team':p.awayTeam,'Home Team':p.homeTeam,'Kickoff Source':'ESPN','Verified Event ID':'401862837','Game Time':kickoff};
  const stale={...official,Date:'2026-11-27','Verified Event ID':'','Kickoff Source':'','Game Time':''};
  for (const [day,clock] of [['2026-11-27','13:00'],[date,''],[date,'12:00']]) {
    h.setFeed([{...p,date:day,eventTime:clock}]);
    await assert.rejects(h.timing.loadPostedSplits('NCAAF',[stale,official]),/no NCAAF market sides/);
  }
  const inputs=[{market:'Total',side:'Over',line:58.5},{market:'Total',side:'Under',line:58.5},
    {market:'Spread',selectionTeam:p.awayTeam,line:2.5},{market:'Spread',selectionTeam:p.homeTeam,line:-2.5}];
  h.setFeed(inputs.map(side=>({...p,...side,eventTime:'13:00'})));
  const mapped=await h.timing.loadPostedSplits('NCAAF',[stale,official]);
  assert.equal(mapped.splits.length,4);assert.ok(mapped.splits.every(s=>s.date===date && Date.parse(s.sourceKickoff)===Date.parse(kickoff)));
});

test('an independently identified future rematch retains its own exact quote', async () => {
  const h=harness('2026-11-28T16:45:00Z',true);
  const date='2026-11-29', clock='2026-11-29T18:00:00Z';
  const today={Date:'2026-11-28','Game Time':'2026-11-28T18:00Z','Kickoff Source':'ESPN','Verified Event ID':'101','Away Team':'Army','Home Team':'Temple'};
  const again={Date:date,'Game ID':'102','Game Time':clock,'Away Team':'Army','Home Team':'Temple'};
  h.setFeed([{...play(clock),date,eventTime:'13:00',awayTeam:'Army',homeTeam:'Temple'}]);
  assert.equal((await h.timing.loadPostedSplits('NCAAF',[today,again])).splits[0].date,date);
  await assert.rejects(h.timing.loadPostedSplits('NCAAF',[today,{...again,'Game ID':'101'}]),/no NCAAF market sides/);
});

test('prospective full NCAAF quartet freezes once at T-27, incomplete evidence keeps waiting, and later reads preserve the exact lock', async()=>{
  const date='2026-12-29', tip='2026-12-30T00:00:00Z', captured='2026-12-29T23:33:00Z';
  const away='Army',home='Temple';
  const status={type:{name:'STATUS_SCHEDULED',completed:false}};
  const event={id:'one',date:tip,status,competitions:[{id:'one',date:tip,timeValid:true,competitors:[
    {homeAway:'away',team:{location:away}},{homeAway:'home',team:{location:home}}]}]};
  const h=harness('2026-12-29T22:55:00Z',false,[event]);
  const config=require('../lib/config/ncaaf_standalone_2026-12-07.json');
  const inputs=Object.fromEntries(Object.entries(config.models).map(([k,m])=>[k,{...m.fill}]));
  const score=k=>Object.entries(config.models[k].weights).reduce((v,[name,w])=>v+w*inputs[k][name],config.models[k].intercept);
  const pace=Math.min(16,Math.max(7.5,score('pace'))); inputs.total.pace=pace;
  const margin=score('margin'),total=score('total'),hp=(total+margin)/2,ap=(total-margin)/2,build='2026-12-29T22:00:00Z';
  const row={Date:date, 'Game ID':'one','Game Time':tip,'Away Team':away,'Home Team':home,'Build Phase':'pregame','Build At':build,
    'Model Version':config.model_version,'Projection Engine':config.model_version,
    'Projected Margin':margin.toFixed(4),'Projected Total':total.toFixed(4),'Projected Home':hp.toFixed(4),'Projected Away':ap.toFixed(4),
    'Matchup Projection JSON':JSON.stringify({model_version:config.model_version,status:'provisional',game_id:'one',kickoff:tip,
      away_team:away,home_team:home,away_id:'1',home_id:'2',data_as_of:build,feature_cutoff:build,latest_history_tip:'2026-12-28T22:00:00Z',
      inputs,expected_tempo:pace,margin,total,home_points:hp,away_points:ap,sha256:'a'.repeat(64)})};
  h.tables.schedule=[row]; h.tables.daily_slate=[row];
  const quotes=(n)=>[['Spread',away,n],['Spread',home,-n],['Total','Over',48.5],['Total','Under',48.5]].map(([market,selection,line])=>({
    date,eventTime:tip,sourceKickoff:tip,game:away+' @ '+home,awayTeam:away,homeTeam:home,market,selection,
    selectionTeam:market==='Spread'?selection:'',side:market==='Total'?selection:'',line,odds:'-110',betsPct:50,moneyPct:50
  }));
  const saved=()=>h.tables.weekly_market_trends.map(r=>JSON.parse(r['Details JSON']));
  h.setFeed(quotes(1));await h.syncPostedFootballMarkets('NCAAF');
  h.setTime('2026-12-29T23:29:59Z');h.setFeed(quotes(2));await h.syncPostedFootballMarkets('NCAAF');
  assert(saved().every(p=>p.snapshotStatus==='LIVE'),'never before T-30');
  h.setTime('2026-12-29T23:31:00Z');h.setFeed(quotes(2.5).slice(0,3));await h.syncPostedFootballMarkets('NCAAF');
  assert(saved().every(p=>p.snapshotStatus==='LIVE'),'incomplete quartet cannot lock');
  h.setTime('2026-12-29T23:32:00Z');status.type.name='STATUS_IN_PROGRESS';h.setFeed(quotes(3));await h.syncPostedFootballMarkets('NCAAF');
  assert(saved().every(p=>p.snapshotStatus==='LIVE'),'started official event cannot lock early');
  status.type.name='STATUS_SCHEDULED';
  h.setTime(captured);h.setFeed(quotes(3));await h.syncPostedFootballMarkets('NCAAF');
  const frozen=saved();
  assert.equal(frozen.length,4);assert(frozen.every(p=>p.snapshotStatus==='FINAL_PREGAME'),JSON.stringify(frozen.map(p=>[p.selection,p.snapshotStatus])));
  assert(frozen.every(p=>h.isValidNcaafFinalSnapshot(p)));
  h.setTime('2026-12-29T23:42:00Z');h.setFeed(quotes(4));await h.syncPostedFootballMarkets('NCAAF');
  assert(saved().every(p=>p.frozenAt===frozen[0].frozenAt));
  const publicData=await h.readWeeklyFootballMarket('NCAAF',{dateKeys:[date],hydrateHistory:false});
  assert(publicData.trendPlays.every(p=>p.snapshotStatus==='FINAL_PREGAME' && p.frozenAt===frozen[0].frozenAt));
  const late={...frozen[0],snapshotStatus:'LIVE',frozenAt:undefined};
  h.setTime(tip);
  assert.equal(h.timing.resolveNcaafSnapshot(late,[observation(late,captured)],[]).snapshotStatus,'MISSED_LOCK');
});

test('season-size weekly upsert derives identical side keys with a date-scoped canonical index',()=>{
 const {timing}=harness();
 const date='2026-12-31', rows=[], games=[];
 let reads=0;
 for(let offset=1;offset<=75;offset++){
  const day=new Date(Date.parse(date+'T12:00:00Z')-offset*86400000).toISOString().slice(0,10);
  for(let n=0;n<25;n++) rows.push({get Date(){reads++;return day;},'Away Team':'Troy','Home Team':'App State'});
 }
 const first={get Date(){reads++;return date;},'Away Team':'SMU','Home Team':'UCLA'};
 rows.push(first,{Date:date,'Away Team':'Southern Methodist','Home Team':'UCLA'});
 const index=timing.indexCanonicalFootballDates(rows), afterIndex=reads;
 const market={date,awayTeam:'SMU',homeTeam:'UCLA',market:'Spread',selectionTeam:'SMU',selection:'SMU'};
 const original=timing.ncaafCanonicalMarketSideIdentity(market,rows);
 const afterOriginal=reads;
 assert.equal(timing.ncaafCanonicalMarketSideIdentity(market,index.get(date)),original);
 assert.equal(index.get(date)[0],first);
 assert(afterOriginal-afterIndex>=1875);
 assert(reads-afterOriginal<=2);
});

test('verified bowl kickoff revision archives the original final and uses fresh market rows at new tip',async()=>{
  const date='2026-12-29', old='2026-12-30T00:00:00Z', revised='2026-12-30T01:00:00Z', away='Houston',home='Oregon';
  const status={type:{name:'STATUS_SCHEDULED',completed:false,state:'pre'}};
  const event={id:'401874426',date:old,status,competitions:[{id:'401874426',date:old,timeValid:true,status,competitors:[
    {homeAway:'away',team:{location:away}},{homeAway:'home',team:{location:home}}]}]};
  const h=harness('2026-12-29T23:45:00Z',false,[event]);
  h.tables.schedule=[{Date:date,'Game ID':event.id,'Game Time':old,'Away Team':away,'Home Team':home}];
  const quotes=tip=>[['Spread',away,6.5],['Spread',home,-6.5],['Total','Over',60.5],['Total','Under',60.5]].map(([market,selection,line])=>({
    date,eventTime:tip,sourceKickoff:tip,game:away+' @ '+home,awayTeam:away,homeTeam:home,market,selection,
    selectionTeam:market==='Spread'?selection:'',side:market==='Total'?selection:'',line,odds:'-110',betsPct:50,moneyPct:50
  }));
  h.setFeed(quotes(old));await h.syncPostedFootballMarkets('NCAAF');
  h.setTime('2026-12-29T23:50:00Z');await h.syncPostedFootballMarkets('NCAAF');
  const frozen=structuredClone(h.tables.weekly_market_trends);
  assert.equal(frozen.length,4);assert(frozen.every(r=>r['Snapshot Status']==='FINAL_PREGAME'));
  event.date=revised;event.competitions[0].date=revised;
  h.setTime('2026-12-29T23:55:00Z');h.setFeed(quotes(revised));await h.syncPostedFootballMarkets('NCAAF');
  assert.equal(h.tables.fixture_market_revision_archive.length,4);
  assert.deepEqual(h.tables.fixture_market_revision_archive.map(r=>JSON.parse(r['Original JSON'])),frozen);
  assert(h.tables.weekly_market_trends.every(r=>Date.parse(r['Game Time'])===Date.parse(revised)&&r['Snapshot Status']==='LIVE'));
});

test('an exact adjacent-day college flex isolates the old date and admits only the fresh new quote', async()=>{
  const day='2026-12-31', next='2027-01-01', tip='2027-01-01T19:00:00Z', id='401874430';
  const old={Date:day,'Game ID':id,'Game Time':'2026-12-31T19:00:00Z','Away Team':'Army','Home Team':'Temple',Completed:'FALSE'};
  const newEvent={Date:next,'Game ID':id,'Game Time':'2:00 PM ET','Source Game Time':tip,'Time Valid':'TRUE','Away Team':'Army','Home Team':'Temple',Status:'STATUS_SCHEDULED',Completed:'FALSE'};
  const witness={header:{id,competitions:[{id,date:tip,status:{type:{name:'STATUS_SCHEDULED',state:'pre',completed:false}},
    competitors:[{id:'1',homeAway:'away',team:{id:'1',location:'Army'}},{id:'2',homeAway:'home',team:{id:'2',location:'Temple'}}]}]}};
  const h=harness('2026-12-31T17:00:00Z',true,[],{rows:[newEvent],summary:witness});
  const timeline=await h.timing.loadNcaafLiveKickoffAuthorityRows([old]);
  assert.equal(timeline.length,1);
  assert.equal(timeline[0]['Verified Adjacent Date Move'],'TRUE');
  const rows=[...timeline,old];
  const oldPlay={...play(old['Game Time']),date:day};
  const newPlay={...oldPlay,date:next,gameTime:tip};
  assert.equal(h.timing.ncaafSupersededDate(oldPlay,rows),true);
  assert.equal(h.timing.ncaafSupersededDate(newPlay,rows),false);
  assert.equal(h.timing.ncaafSupersededDate(oldPlay,[...rows,{...old,'Game ID':'401874431'}]),false);
  assert.equal(h.timing.ncaafSupersededDate(oldPlay,[...timeline,{...old,Completed:'TRUE'}]),false);
  h.setFeed([{...oldPlay,eventTime:'14:00'},{...newPlay,eventTime:'14:00'}]);
  const mapped=await h.timing.loadPostedSplits('NCAAF',rows);
  assert.equal(mapped.splits.length,1);
  assert.equal(mapped.splits[0].date,next);
  const peer={Date:day,"Game ID":"401874432","Game Time":"2026-12-31T20:00:00Z","Away Team":"Florida","Home Team":"Nebraska",Completed:"FALSE"};
  const peerPlay={...oldPlay,awayTeam:"Florida",homeTeam:"Nebraska",game:"Florida @ Nebraska",gameKey:day+"|florida|nebraska",gameTime:peer["Game Time"],eventTime:"15:00"};
  const oldRow=h.timing.weeklyRow(oldPlay);
  h.tables.schedule=[old,peer];h.tables.weekly_market_trends=[oldRow];
  // The true peer stays eligible while the old rescheduled market remains
  // byte-for-byte preserved, not newly finalized at its stale clock.
  h.setFeed([{...oldPlay,eventTime:"14:00"},{...newPlay,eventTime:"14:00"},peerPlay]);
  await h.syncPostedFootballMarkets("NCAAF");
  assert.deepEqual(h.tables.weekly_market_trends.find(r=>r.Date===day&&r["Away Team"]==="Army"),oldRow);
  assert.ok(h.tables.weekly_market_trends.some(r=>r.Date===next&&r["Away Team"]==="Army"));
  assert.ok(h.tables.weekly_market_trends.some(r=>r.Date===day&&r["Away Team"]==="Florida"));
  const bad=harness('2026-12-31T17:00:00Z',true,[],{rows:[newEvent],summary:{header:{...witness.header,id:'different'}}});
  const badRows=await bad.timing.loadNcaafLiveKickoffAuthorityRows([old]);
  assert.equal(badRows.length,1);assert.equal(badRows[0]['Unresolved Adjacent Date Event'],id);
  assert.equal(bad.timing.ncaafSupersededDate(oldPlay,badRows),true);
  const conflict=harness('2026-12-31T17:00:00Z',true,[],{rows:[newEvent,{...newEvent,'Source Game Time':'2027-01-01T20:00:00Z'}],summary:witness});
  const conflictRows=await conflict.timing.loadNcaafLiveKickoffAuthorityRows([old]);
  assert.equal(conflictRows.length,1);assert.equal(conflictRows[0]['Unresolved Adjacent Date Event'],id);
});

test('football week labels keep the same fall-season anchor across January 1', () => {
  const h = harness('2027-01-01T17:10:00Z');
  for (const [sport,date,expected] of [
    ['NCAAF','2026-12-31','Week 18'], ['NCAAF','2027-01-01','Week 18'],
    ['NCAAF','2027-01-03','Week 19'], ['NCAAF','2027-01-10','Week 20'],
    ['NFL','2026-12-31','Week 17'], ['NFL','2027-01-01','Week 17'],
    ['NFL','2027-01-03','Week 17'], ['NFL','2027-01-10','Week 18'],
    ['NFL','2027-01-17','Postseason'], ['NFL','2027-02-14','Postseason'],
    ['NFL','2027-08-28','Preseason'], ['NCAAF','2027-08-28','Week 0'],
    ['NCAAF','2027-09-04','Week 1'],
  ]) assert.equal(h.footballWeekLabel(sport,date),expected,`${sport} ${date}`);
});

test('correct only verified unstarted rollover metadata, including ESPN postseason Week 1', () => {
  const h = harness('2027-01-01T17:10:00Z');
  const split = {date:'2027-01-01',awayTeam:'BYU',homeTeam:'Georgia',eventTime:'2027-01-01T21:00:00Z'};
  const row = {Date:split.date,'Game ID':'401874342','Away Team':'BYU','Home Team':'Georgia',
    'Game Time':split.eventTime,'Source Game Time':split.eventTime,'Time Valid':'TRUE',
    Season:'2026','Season Type':'3',Week:'1',Completed:'FALSE',Status:'STATUS_SCHEDULED'};
  assert.equal(h.timing.storedFootballWeek('NCAAF',split,[row]),'Week 18');
  assert.equal(h.timing.correctUpcomingFootballWeek('NCAAF',split,'Week 0',[row]),'Week 18');
  assert.equal(h.timing.correctUpcomingFootballWeek('NCAAF',split,'Week 1',[row]),'Week 18');
  for (const bad of [ {...row,Status:'STATUS_IN_PROGRESS'}, {...row,Completed:'TRUE'},
    {...row,Season:'2027'}, {...row,'Time Valid':'FALSE'}, {...row,'Game ID':''},
    {...row,'Away Team':'Boise State'}, {...row,'Source Game Time':'2027-01-01T20:00:00Z'} ]) {
    assert.equal(h.timing.correctUpcomingFootballWeek('NCAAF',split,'Week 0',[bad]),'Week 0');
  }
  const conflicting = {...row,'Game Time':'2027-01-01T22:00:00Z','Source Game Time':'2027-01-01T22:00:00Z'};
  assert.equal(h.timing.correctUpcomingFootballWeek('NCAAF',split,'Week 0',[row,conflicting]),'Week 0');
  const nfl = {date:'2027-01-03',awayTeam:'LAR',homeTeam:'TB',eventTime:'2027-01-03T18:00:00Z'};
  const nflRow = {Date:nfl.date,'Game ID':'401873159','Away Team':'Los Angeles Rams','Home Team':'Tampa Bay Buccaneers',
    'Game Time':nfl.eventTime,'Source Game Time':nfl.eventTime,Season:'2026','Season Type':'2',Week:'17',
    Completed:'FALSE',Status:'STATUS_SCHEDULED','Time Valid':'TRUE'};
  assert.equal(h.timing.correctUpcomingFootballWeek('NFL',nfl,'Preseason',[nflRow]),'Week 17');
  assert.equal(h.timing.correctUpcomingFootballWeek('NFL',nfl,'Week 17',[nflRow]),'Week 17');
  h.setTime('2027-01-01T21:00:00Z');
  assert.equal(h.timing.correctUpcomingFootballWeek('NCAAF',split,'Week 0',[row]),'Week 0','no poststart repair');
});

test('actual Jan 1 bowl identities: read and collector correct both future games, leave completed/in-progress frozen evidence unchanged', async () => {
  const h = harness('2027-01-01T17:10:00Z');
  const date = '2027-01-01';
  const fixtures=[
    ['401874320','Iowa','Notre Dame','2027-01-01T17:00:00Z',true],
    ['401874342','BYU','Georgia','2027-01-01T21:00:00Z',false],
    ['401874321','Texas','Wake Forest','2027-01-02T01:00:00Z',false],
  ];
  h.tables.schedule=fixtures.map(([id,away,home,kickoff,started])=>({Date:date,'Game ID':id,
    'Away Team':away,'Home Team':home,'Game Time':kickoff,'Source Game Time':kickoff,
    Season:'2026','Season Type':'3',Week:'1','Time Valid':'TRUE',Completed:'FALSE',
    Status:started?'STATUS_IN_PROGRESS':'STATUS_SCHEDULED'}));
  let plays=[], feed=[];
  h.tables.posted_games=fixtures.map(([id,away,home,kickoff])=>({Date:date,Week:'Week 0',
    'Game Key':`${date}|${away.toLowerCase()}|${home.toLowerCase()}`, 'Game Time':kickoff,
    Game:`${away} @ ${home}`,'Away Team':away,'Home Team':home,Source:'ScoresAndOdds'}));
  for(const [id,away,home,kickoff,started] of fixtures){
    for(const [market,selection,selectionTeam,side,sideGroup,line,betsPct,moneyPct] of [
      ['Spread',away,away,'','Underdog',10.5,54,46],['Spread',home,home,'','Favorite',-10.5,46,54],
      ['Total','Over','','Over','Over',44.5,73,74],['Total','Under','','Under','Under',44.5,27,26],
    ]){
      const updatedAt=started?'2027-01-01T16:33:51Z':'2027-01-01T16:03:51Z';
      const quote={date,week:'Week 0', game:`${away} @ ${home}`,gameKey:`${date}|${away.toLowerCase()}|${home.toLowerCase()}`,
        gameTime:kickoff,sourceKickoff:kickoff,awayTeam:away,homeTeam:home,market,selection,selectionTeam,side,sideGroup,
        line,betsPct,moneyPct,odds:'-110',gapPct:moneyPct-betsPct,signals:[],score:50,tier:'Pass',
        updatedAt,snapshotStatus:started?'FINAL_PREGAME':'LIVE',...(started?{frozenAt:updatedAt}:{}),
        movementHistory:[{snapshotTime:updatedAt,line,odds:'-110',betsPct,moneyPct}]};
      plays.push(quote);
      if(!started)feed.push({...quote,eventTime:kickoff,warningKey:'BALANCED_PUBLIC_SHARP_SPLIT',
        warning:'Balanced Bets / Handle',warningTone:'neutral',warningNegative:false});
    }
  }
  h.tables.weekly_market_trends=plays.map(h.timing.weeklyRow);
  const immutable=h.tables.weekly_market_trends.filter(r=>r['Away Team']==='Iowa').map(r=>r['Details JSON']);
  const read=await h.readWeeklyFootballMarket('NCAAF',{dateKeys:[date],hydrateHistory:false});
  assert.equal(read.trendPlays.length,12);
  for(const p of read.trendPlays) assert.equal(p.week,p.awayTeam==='Iowa'?'Week 0':'Week 18',p.game);
  assert.equal(read.games.filter(r=>r.Week==='Week 18').length,2);
  assert.equal(h.writes.length,0,'read-only normalization must not write odds or final locks');
  h.setFeed(feed);
  await h.syncPostedFootballMarkets('NCAAF');
  const stored=h.tables.weekly_market_trends;
  assert.equal(stored.length,12);
  assert.deepEqual(stored.filter(r=>r['Away Team']==='Iowa').map(r=>r['Details JSON']),immutable);
  assert.equal(h.tables.posted_games.find(r=>r['Away Team']==='Iowa').Week,'Week 0');
  for(const r of stored.filter(r=>r['Away Team']!=='Iowa')){
    assert.equal(r.Week,'Week 18');const q=JSON.parse(r['Details JSON']);
    assert.equal(q.week,'Week 18');assert.equal(q.snapshotStatus,'LIVE');assert.equal(q.frozenAt,undefined);
  }
  for(const r of h.tables.posted_games.filter(r=>r['Away Team']!=='Iowa')) assert.equal(r.Week,'Week 18');
});

test('NFL rollover read verifies exact future ESPN fixture despite conflicting saved clocks; preserves finals and refuses conflicting IDs', async () => {
  const date='2027-01-03', kickoff='2027-01-03T18:00:00Z';
  const official={Date:date,'Game Date':date,'Game ID':'401873159','Away Team':'Los Angeles Rams','Home Team':'Tampa Bay Buccaneers',
    'Game Time':'1:00 PM','Source Game Time':kickoff,'Time Valid':'TRUE',Season:'2026','Season Type':'2',Week:'17',
    Completed:'FALSE',Status:'STATUS_SCHEDULED'};
  const h=harness('2027-01-01T17:36:00Z',false,undefined,{rows:[official]});
  const saved={...play(kickoff),date,gameKey:`${date}|lar|tb`,game:'LAR @ TB',week:'Preseason',awayTeam:'LAR',homeTeam:'TB',
    snapshotStatus:'LIVE',frozenAt:undefined,updatedAt:'2027-01-01T17:27:04Z'};
  const old={...official,'Game Time':'4:25 PM','Source Game Time':'2027-01-03T21:25:00Z'};
  h.tables.schedule=[{...official,'Game ID':'2026_17_LA_TB'},old];
  h.tables.daily_slate=[{Date:date,'Game ID':'401873159','Away Team':'LAR','Home Team':'TB',Season:'2027',Week:'',
    Notes:'Schedule-only shell recovered from football trend tracking; model projections populate when the matchup is built.',
    'Model Version':'','Projected Away':'','Projected Home':'','Projected Margin':'','Projected Total':''}];
  h.tables.weekly_market_trends=[h.timing.weeklyRow(saved)];
  h.tables.posted_games=[{Date:date,Week:'Preseason','Game Key':saved.gameKey,'Game Time':kickoff,
    Game:saved.game,'Away Team':'LAR','Home Team':'TB',Source:'ScoresAndOdds'}];
  const read=await h.readWeeklyFootballMarket('NFL',{dateKeys:[date],hydrateHistory:false});
  assert.equal(read.trendPlays.length,1);assert.equal(read.trendPlays[0].week,'Week 17');
  assert.equal(read.trendPlays[0].gameTime,'2027-01-03T18:00:00.000Z');
  assert.equal(read.trendPlays[0].line,saved.line);assert.equal(read.trendPlays[0].updatedAt,saved.updatedAt);
  assert.equal(h.writes.length,0);
  h.tables.schedule=[official,{...old,'Game ID':'401999999'}];
  const conflicting=await h.readWeeklyFootballMarket('NFL',{dateKeys:[date],hydrateHistory:false});
  assert.equal(conflicting.trendPlays[0].week,'Preseason');
  h.tables.schedule=[official,old];
  h.tables.daily_slate[0]['Model Version']='real-saved-model';
  const actualModel=await h.readWeeklyFootballMarket('NFL',{dateKeys:[date],hydrateHistory:false});
  assert.equal(actualModel.trendPlays[0].week,'Preseason','genuine conflicting model season is never ignored');
  h.tables.daily_slate[0]['Model Version']='';
  h.tables.weekly_market_trends=[h.timing.weeklyRow({...saved,snapshotStatus:'FINAL_PREGAME',frozenAt:saved.updatedAt})];
  const locked=await h.readWeeklyFootballMarket('NFL',{dateKeys:[date],hydrateHistory:false});
  assert.equal(locked.trendPlays[0].week,'Preseason');
});

test('Jan 3 rollover authority retains stable NFL codes and read collapses duplicate live quartets without rewriting raw history',async()=>{
 const date='2027-01-03',kickoff='2027-01-03T21:25:00Z',stale='2027-01-04T01:20:00Z';
 const official={Date:date,'Game ID':'401873170','Away Team':'Philadelphia Eagles','Home Team':'San Francisco 49ers','Game Time':'4:25 PM','Source Game Time':kickoff,'Time Valid':'TRUE',Status:'STATUS_SCHEDULED',Completed:'FALSE',Season:'2026',Week:'17','Season Type':'2'};
 const old={...official,'Game ID':'2026_17_PHI_SF','Away Team':'PHI','Home Team':'SF','Game Time':stale,'Source Game Time':stale};
 const shell={Date:date,'Game ID':'401873170','Away Team':'PHI','Home Team':'SF',Season:'2027',Notes:'Schedule-only shell recovered from football trend tracking; model projections populate when the matchup is built.'};
 const h=harness('2027-01-01T18:39:00Z',false,undefined,{rows:[official]});
 h.tables.schedule=[old];h.tables.daily_slate=[shell];
 const quotes=[];for(const [away,home,key,updatedAt] of [['PHI','SF',`${date}|phi|sf`,'2027-01-01T17:27:04Z'],['Philadelphia Eagles','San Francisco 49ers',`${date}|philadelphia eagles|san francisco 49ers`,'2027-01-01T18:27:21Z']]){
  for(const [market,selection,selectionTeam,side,sideGroup,line] of [['Spread',away,away,'','Underdog',3.5],['Spread',home,home,'','Favorite',-3.5],['Total','Over','','Over','Over',44.5],['Total','Under','','Under','Under',44.5]]){
   quotes.push({...play(stale),date,week:'Week 17',game:`${away} @ ${home}`,gameKey:key,awayTeam:away,homeTeam:home,market,selection,selectionTeam,side,sideGroup,line,updatedAt,snapshotStatus:'LIVE',frozenAt:undefined});
  }
 }
 h.tables.weekly_market_trends=quotes.map(h.timing.weeklyRow);
 h.tables.posted_games=[...new Map(quotes.map(p=>[p.gameKey,{Date:date,Week:'Week 17','Game Key':p.gameKey,'Game Time':kickoff,Game:p.game,'Away Team':p.awayTeam,'Home Team':p.homeTeam,Source:'ScoresAndOdds'}])).values()];
 const authority=await h.timing.loadNflRolloverAuthorityRows([old,shell],h.tables.weekly_market_trends,h.tables.posted_games);
 assert.equal(authority.length,1);assert.equal(authority[0]['Away Team'],'PHI');assert.equal(authority[0]['Home Team'],'SF');assert.equal(authority[0]['Verified Event ID'],'401873170');
 const before=JSON.stringify(h.tables.weekly_market_trends);
 const read=await h.readWeeklyFootballMarket('NFL',{dateKeys:[date],hydrateHistory:false});
 assert.equal(read.trendPlays.length,4);assert.equal(read.games.length,1);assert.equal(new Set(read.trendPlays.map(p=>p.gameKey)).size,1);
 assert(read.trendPlays.every(p=>p.updatedAt==='2027-01-01T18:27:21Z'&&p.gameTime==='2027-01-03T21:25:00.000Z'));
 assert.equal(JSON.stringify(h.tables.weekly_market_trends),before);assert.equal(h.writes.length,0);
});
