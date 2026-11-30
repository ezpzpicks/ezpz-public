const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const load = require('./load-typescript.cjs');
const { parseNflPropResearch: parse } = load(path.resolve(__dirname, '../lib/nflPropMatchupResearch.ts'));
const { buildNflPlayerProps: build } = load(path.resolve(__dirname, '../lib/nflPlayerProps.ts'));
const Component = require('./load-tsx-component.cjs')(path.resolve(__dirname, '../app/NflPropMatchup.tsx')).default;

const research = changes => ({ version: 'nfl-prop-matchup-research-v1', season: 2026, throughWeek: 11,
  player: 'Test Runner', team: 'CLE', opponent: 'LV', market: 'Rushing Yards', verdict: 'mixed',
  summary: 'Run defense favors the over; workload is uncertain.', lineCase: 'Projection 75.0 vs saved line 63.5.',
  usage: ['Projected workload: 16 carries.'], matchups: [{ label: 'Interior (middle/guard)', detail: '70% of 100 classified carries.',
    rank: 30, teams: 32, games: 10, sample: 142, playerShare: .7, knownSample: 100, totalSample: 110 }],
  risks: ['Current role/workload is uncertain.'], missing: ['Inside-zone/outside-zone charting unavailable.'],
  gameContext: ['Saved game market: CLE -3.5; total 42.5.'],
  method: 'Rank 1 means fewest allowed.', sources: [{ label: 'nflverse', url: 'https://github.com/nflverse/nflverse-data/releases/tag/pbp' }], ...changes });
const row = (changes = {}, reportChanges = {}) => ({ Date: '2026-11-29', Season: '2026', Week: '12', 'Game ID': '2026_12_LV_CLE',
  'Game Time': '2026-11-30T01:20:00Z', Game: 'LV at CLE', Player: 'Test Runner', Team: 'CLE', Opponent: 'LV', Market: 'Rushing Yards',
  Projection: '75', 'Market Line': '63.5', Pick: 'Over 63.5', Grade: 'B Prop', 'Build Phase': 'pregame',
  'Matchup Research': JSON.stringify(research(reportChanges)), Confluence: 'Saved model reasoning.', ...changes });

test('saved analysis survives API mapping with cutoff, samples and source links', () => {
  const [prop] = build([row()], [], '2026-11-29');
  assert.equal(prop.research.verdict, 'mixed');
  assert.equal(prop.research.throughWeek, 11);
  assert.equal(prop.research.matchups[0].rank, 30);
  assert.equal(prop.research.matchups[0].totalSample, 110);
  assert.equal(prop.research.sources[0].url, 'https://github.com/nflverse/nflverse-data/releases/tag/pbp');
  assert.equal(prop.projection, 75); assert.equal(prop.line, 63.5);
});

test('report from a different player, team, opponent, market or week cannot attach to a play', () => {
  for (const changes of [{ player: 'Other Runner' }, { team: 'LV' }, { opponent: 'DEN' }, { market: 'Receptions' },
    { throughWeek: 12 }, { season: 2025 }, { version: 'future-unsupported-version' }]) {
    assert.equal(parse(row({}, changes)), null);
  }
  for (const raw of ['{bad json', 'null', '[]', 'x'.repeat(100001)]) assert.equal(parse(row({ 'Matchup Research': raw })), null);
});

test('legacy saved plays keep their original reasoning without inventing research', () => {
  const [prop] = build([row({ 'Matchup Research': '' })], [], '2026-11-29');
  assert.equal(prop.research, null); assert.equal(prop.reasoning, 'Saved model reasoning.');
  const html = renderToStaticMarkup(React.createElement(Component, { research: null, reasoning: prop.reasoning }));
  assert.match(html, /not captured with this saved play/);
  assert.match(html, /Saved model reasoning\./);
});

test('expanded analysis includes quantified usage, defensive sample, line case, risks and missing data', () => {
  const html = renderToStaticMarkup(React.createElement(Component, { research: parse(row()) }));
  for (const part of ['Mixed matchup', 'Full matchup analysis', 'Case against the line', '16 carries', '#30 of 32',
    '142 classified opportunities', 'What could hurt', 'Data still needed', 'through Week 11', 'github.com/nflverse', 'CLE -3.5']) {
    assert.ok(html.includes(part), part);
  }
  assert.ok(!html.includes('open=""'), 'details start collapsed');
});

test('malformed facts and unsafe or unrelated source links are ignored, rendered text is escaped', () => {
  const report = parse(row({}, { summary: '<script>bad()</script>', matchups: [null, { label: 'No detail' }],
    sources: [{ label: 'unsafe', url: 'javascript:alert(1)' }, { label: 'unrelated', url: 'https://example.com' },
      { label: 'spoofed', url: 'https://github.com.evil.test/nflverse/data' },
      { label: 'valid', url: 'https://nflreadr.nflverse.com/articles/dictionary_participation.html' }] }));
  assert.equal(report.matchups.length, 0); assert.equal(report.sources.length, 1);
  const html = renderToStaticMarkup(React.createElement(Component, { research: report }));
  assert.ok(!html.includes('<script>bad()'));
  assert.ok(html.includes('&lt;script&gt;'));
});
