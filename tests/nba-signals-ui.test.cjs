const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ts = require('typescript'), React = require('react');
const { renderToStaticMarkup: render } = require('react-dom/server');
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file);
function component(file, overrides = {}, append = '') {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8') + append, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, Date, Intl, console, process, require: name => overrides[name] || (['./CoverProbability', './ProjectionAdjustment', './NcaamMobileMatchup', './CompactMatchup', './ProjectionGradeBadge','./ConfidenceTierBadge'].includes(name) ? component(`app/${name.slice(2)}.tsx`) : null) || (name === './usePendingGradeClock' ? require('../app/usePendingGradeClock.ts') : null) || (name === './NbaGameLineups' ? lineupComponents : null)
    || (name === './TeamLogoName' ? { TeamLogoName: p => p.team, SelectionWithTeamLogo: p => p.selection, MatchupWithLogos: p => p.game }
      : name.startsWith('../lib/') ? require(path.resolve(__dirname, '..', 'app', name + '.ts')) : require(name)) });
  return exports;
}
const lineupComponents = component('app/NbaGameLineups.tsx');
const fadePanel = component('app/FadeTrialPanel.tsx', { './data/selection-fade-replay-2026-11-04.json': {
  default: require('../app/data/selection-fade-replay-2026-11-04.json') } });
const trial = component('app/SelectionTrial.tsx', { './FadeTrialPanel': fadePanel });
const contextPanel = component('app/MatchupContextPanel.tsx');
const football = component('app/FootballSignalsBoard.tsx', { './SelectionTrial': trial, './MatchupContextPanel': contextPanel }, '\nexport const testTeamDetail = TeamDetail;');
const markets = component('app/FootballTrendMarketBoard.tsx');
const nba = component('app/NbaPublicSplits.tsx', { './FootballTrendMarketBoard': markets });
const records = component('app/NbaRecords.tsx', { './FootballTrendMarketBoard': markets });
const ezpz = component('app/NbaEzpzPicks.tsx', { './FootballSignalsBoard': football });
const ncaamPointGrade = component('app/NcaamPointGrade.tsx');
const nbaBoardImports = { 'next/dynamic': { default: loader => String(loader).includes('NbaRecords') ? records.default : () => null },
  './NbaRecords': records, './NbaEzpzPicks': ezpz,
  './NcaamModelDetails': component('app/NcaamModelDetails.tsx'),
  './NcaamMatchupGrade': component('app/NcaamMatchupGrade.tsx', { './NcaamPointGrade': ncaamPointGrade }),
  './NcaamSpreadGrade': component('app/NcaamSpreadGrade.tsx', { './NcaamPointGrade': ncaamPointGrade }),
  './TeamLogoName': { TeamLogoName: props => props.team, MatchupWithLogos: props => props.game } };
const nbaBoard = component('app/NbaBoard.tsx', nbaBoardImports);
const date = '2026-10-22', time = date + 'T23:00:00Z';
const keys = ['money', 'move', 'system', 'team', 'model'];
const side = name => ({ id: name, date, gameKey: 'nba-game', game: 'Cleveland Cavaliers @ Philadelphia 76ers', gameTime: time,
  market: 'Spread', side: name, selection: name + ' +3.5', line: 3.5, odds: '-110', signals: keys.map(key => ({ key, active: false,
    available: false, value: null, level: 'Unavailable', reason: 'Awaiting NBA history.' })), signalCount: 0, selected: false,
  mixed: false, recorded: false, status: 'LIVE', snapshotAt: date + 'T20:00:00Z', modelContext: { grade: '' } });
const board = { sport: 'NBA', today: date, captureAvailable: true, sides: [side('Cleveland Cavaliers'), side('Philadelphia 76ers')],
  summary: { record: '0-0-0', settled: 0, pending: 0, winPct: null, roiPct: null, netUnits: 0 }, breakdowns: [], history: [] };
const plays = ['Cleveland Cavaliers', 'Philadelphia 76ers'].map((name, i) => ({ date, gameKey: 'nba-game', game: board.sides[0].game,
  gameTime: time, awayTeam: 'Cleveland Cavaliers', homeTeam: 'Philadelphia 76ers', market: 'Spread', selection: name,
  selectionTeam: name, side: '', line: i ? -3.5 : 3.5, odds: '-110', betsPct: 50, moneyPct: 50, updatedAt: date + 'T20:00:00Z',
  snapshotStatus: 'LIVE', movementHistory: [] }));

test('matchup reviews distinguish preliminary leans from frozen selections and awaiting results', () => {
  const { game, api } = require('./selection-trial-fixtures.cjs');
  const context = require('./load-typescript.cjs')(path.resolve(__dirname, '../lib/matchupContext.ts'));
  const reviewDate = '2026-11-04', early = api.trialDayStart(reviewDate) + 10 * 3600000;
  const model = context.buildContextModel('NBA', reviewDate, [], early);
  const [review] = context.buildContextPreviews(model, game(reviewDate, 0, {
    recorded: false, status: 'LIVE', snapshotAt: new Date(early).toISOString(),
  }), [], early);
  review.pickId = review.estimates[0].id;
  const payload = { ok: true, available: true, capturedGames: 0, passedGames: 0, pendingGames: 1, model: null,
    record: { record: '0-0-0', pending: 0, netUnits: 0, assumedPrices: 0, unverifiedPrices: 0 }, today: [review] };
  function markup(data) {
    const states = [true, 0, { key: `NBA|${reviewDate}|0`, status: 'ready', data }];
    const panel = component('app/MatchupContextPanel.tsx', { react: { ...React,
      useState: initial => [states.length ? states.shift() : typeof initial === 'function' ? initial() : initial, () => {}], useEffect: () => {},
    } });
    return render(React.createElement(panel.default, { sport: 'NBA', date: reviewDate }));
  }
  const pending = markup(payload);
  for (const text of ['Pending final snapshot', 'Current lean:', 'Review can change until the final snapshot.',
    '10:00 AM', '6:00 PM', 'Current lean', 'mc-game-choices']) assert(pending.includes(text), text);
  assert.doesNotMatch(pending, /Selected|Awaiting result|Review frozen/);
  assert.equal((pending.match(/class="mc-choice-card(?: mc-choice-active)?"/g) || []).length, 4);
  assert.match(pending, /Spread comparison/);
  assert.match(pending, /Total comparison/);
  assert.match(pending, /aria-pressed="true"/);
  assert(pending.indexOf('Spread comparison') < pending.indexOf('Total comparison'));
  const final = markup({ ...payload, capturedGames: 1, pendingGames: 0, today: [{ ...review, reviewStatus: 'FINAL' }] });
  for (const text of ['Final snapshot', 'Selected', 'Awaiting result', 'Review frozen at the final snapshot.']) assert(final.includes(text), text);
  assert.doesNotMatch(final, /Pending final snapshot|Current lean/);
  const missed = markup({ ...payload, pendingGames: 0, missedFinalGames: 1, today: [{ ...review, reviewStatus: 'MISSED_FINAL' }] });
  for (const text of ['Started · Review not finalized', 'Last pregame lean:', 'outside the paper record', 'Last pregame review retained']) assert(missed.includes(text), text);
  assert.doesNotMatch(missed, /Current lean|Awaiting result|Review frozen|>Selected</);
});

test('NBA and NFL share compact cards while test results live in Signal Research', () => {
  const html = render(React.createElement(football.default, { board }));
  assert.equal((html.match(/class="fs-details-toggle" aria-expanded="false"/g) || []).length, 1);
  for (const text of ['NBA Signals', 'Combined Signal Record', 'Filters', 'Sort games']) assert(html.includes(text), text);
  assert.doesNotMatch(html, /signal test results|fs-sorters|fs-detail-inline|Strength of schedule/);
  const research = render(React.createElement(football.SignalResearch, { board }));
  const nfl = render(React.createElement(football.SignalResearch, { board: { ...board, sport: 'NFL' } }));
  assert.match(research, /2\+ signal test results/);
  assert.match(nfl, /2\+ signal test results/);
});
test('NBA public market cards retain shared markets and add NBA-only collapsed lineups', () => {
  const groups = [{ game: plays[0].game, plays }];
  const nba = render(React.createElement(markets.FootballTrendMarketBoard, { groups, sport: 'NBA', nbaLeaderboard: [] }));
  const nfl = render(React.createElement(markets.FootballTrendMarketBoard, { groups, sport: 'NFL', nflLeaderboard: [] }));
  assert.match(nba, /class="nbaLineups"/);
  assert.doesNotMatch(nfl, /class="nbaLineups"/);
  assert.doesNotMatch(nba, /<details[^>]*\bopen/);
  for (const cls of ['dkTrendGame', 'dkTrendMarketBoard', 'dkTrendBarTrack', 'dkMovementDropdown']) assert(nba.includes(cls), cls);
  assert.doesNotMatch(nba, /directTrendBadge/);
});
test('NBA splits show the shared glossary, game counter, daily selector and honest empty Wilson records', () => {
  const html = render(React.createElement(nba.default, { data: { date, games: [{ Date: date }], trendPlays: plays,
    availableDates: ['2026-11-09', date], leaderboard: [], stale: false } }));
  for (const text of ['Bet Trend Glossary', '1 games', 'View NBA market slate', 'Top 20 NBA Sub Bet Types', 'One-sided 95% Wilson ranking',
    'No sub bet types currently exceed 60% wins from verified final snapshots.']) assert(html.includes(text), text);
  assert.doesNotMatch(html, /<tbody><tr class="recordPerformanceRow/);
});
test('a team with no graded history never presents its internal neutral prior as a supporting grade', () => {
  const team = { team: 'Denver Nuggets', score: 50, hasData: false, missingGames: 0,
    records: Object.fromEntries(['betType', 'venue', 'recent'].map(key => [key, { label: key, sample: 0, record: '0-0-0' }])) };
  const html = render(React.createElement(football.testTeamDetail, { side: { market: 'Total', line: 236.5, teamTrend: { score: null, teams: [team] } } }));
  assert.match(html, /Denver Nuggets/);
  assert.match(html, /Awaiting graded history/);
  assert.match(html, /No matching games/);
  assert.doesNotMatch(html, /supporting grade 50/);
});

const slate = [
  { 'Game ID': 'first', 'Game Time': time, 'Away Team': 'Cleveland Cavaliers', 'Home Team': 'Philadelphia 76ers',
    Completed: 'TRUE', Status: 'STATUS_FINAL', 'Away Score': '106', 'Home Score': '114' },
  { 'Game ID': 'second', 'Game Time': date + 'T23:30:00Z', 'Away Team': 'Denver Nuggets', 'Home Team': 'Oklahoma City Thunder',
    Completed: 'FALSE', Status: 'STATUS_SCHEDULED', 'Away Score': '', 'Home Score': '' },
];
const pregame = { gameId: 'second', modelVersion: 'nba-test', lockedAt: date + 'T23:10:00Z', tipoff: slate[1]['Game Time'], phase: 'pregame',
  away_team: 'Denver Nuggets', home_team: 'Oklahoma City Thunder', away_score: 111.2, home_score: 119.4,
  fair_home_spread: -8.2, home_spread_edge: -.3, total: 230.6, total_edge: -5.9,
  market: { home_spread: -8.5, total: 236.5, as_of: date + 'T23:05:00Z' }, spread_pick: 'Denver Nuggets +8.5', spread_grade: 'Pass',
  total_pick: 'Under 236.5', total_grade: 'A', spreadResult: 'PENDING', totalResult: 'PENDING', availability_mode: 'expected_rotation' };
const early = { ...pregame, lockedAt: date + 'T20:00:00Z', phase: 'early', total_pick: 'Under 237.5', market: { ...pregame.market, total: 237.5 } };
const forecastData = { games: slate, forecasts: [pregame, early], stale: false, splits: [
  { 'Game ID': 'first', Market: 'Spread', Selection: 'Philadelphia 76ers', Line: '-2.5' },
  { 'Game ID': 'first', Market: 'Total', Selection: 'Over', Line: '236.5' },
] };
const renderNba = (tab, data = forecastData) => render(React.createElement(nbaBoard.default, { tab, data }));

test('NCAAM factor grades keep the selected side, point lean, factors and replay label without grading prose', () => {
  const { attachNcaamMatchupGrades } = require('../lib/ncaamMatchupGrades.ts');
  const forecast = {...pregame,recordId:'ui-factor',total_pick:'Under 236.5',total_edge:-2,total_grade:'Research',market:{...pregame.market,total:236.5}};
  const grade = {policy_version:'ncaam-matchup-grades-v1',policy_sha256:'a'.repeat(64),forecast_record_id:forecast.recordId,game_id:forecast.gameId,
    grade:'B',side:'Over',line:236.5,reason:'Very fast team with favorable opposing offense/defense pairing',record_mode:'replay',
    as_of:forecast.lockedAt,tipoff:forecast.tipoff,published_at:'2026-11-12T01:00:00Z',benchmark_observed_at:forecast.lockedAt,
    market_reference:{observed_at:forecast.lockedAt},z:{away:{offense:1,defense:1,tempo:2},home:{offense:-1,defense:-1,tempo:0}},
    directions:{Over:{grade:'B',conflicts:[{id:'price',reason:'High total for an Over',levels:1}]}}};
  const data={...forecastData,date,sport:'NCAAM',forecasts:attachNcaamMatchupGrades([forecast],[{'Details JSON':JSON.stringify(grade)}])};
  const html=renderNba('Today’s Model Plays',data);
  for (const text of ['Grade B','Over 236.5','Point-model lean','Under 236.5','Retrospective replay','Very fast']) assert(html.includes(text),text);
  for (const text of ['Grade reduced:','High total for an Over','Projection agreement required','Compared with the dated Division I national average']) assert(!html.includes(text),text);
});

test('NCAAM spread cards keep projected cover, role and matchup factors without grading prose', () => {
  const { attachNcaamSpreadGrades } = require('../lib/ncaamSpreadGrades.ts');
  const forecast={...pregame,recordId:'ui-spread',spread_grade:'Research',total_grade:'Research',fair_home_spread:-5.5,home_spread_edge:-3,
    away_rating:{team:'Denver Nuggets',offense:110,defense:100,tempo:71},home_rating:{team:'Oklahoma City Thunder',offense:108,defense:107,tempo:71}};
  const grade={policy_version:'ncaam-spread-grades-v1',policy_sha256:'a'.repeat(64),forecast_record_id:forecast.recordId,game_id:forecast.gameId,
    grade:'A',side:'away',projected_side:'away',selection_team:forecast.away_team,line:8.5,home_line:-8.5,fair_home_spread:-5.5,projected_margin:-5.5,edge:3,
    role:'Underdog',reason:'Strong national defense with projection support',record_mode:'live',as_of:forecast.lockedAt,tipoff:forecast.tipoff,
    published_at:forecast.lockedAt,benchmark_observed_at:forecast.lockedAt,offense_advantage:2,defense_advantage:7,picked_defense_z:-1,mean_tempo_z:0,
    policy:{edge_window:{minimum_inclusive:1,maximum_exclusive:4},A_profiles:[{id:'defense-supported',minimum_edge:2,picked_defense_z_maximum:-1,maximum_opposing_matchup_tempo_z_exclusive:1},{id:'three-factor-confluence',minimum_edge:3}],B_profile:{minimum_edge:1}}};
  const data={...forecastData,date,sport:'NCAAM',forecasts:attachNcaamSpreadGrades([forecast],[{'Details JSON':JSON.stringify(grade)}])};
  const html=renderNba('Today’s Model Plays',data);
  for(const text of ['Grade A','Denver Nuggets +8.5','Spread matchup factors','Underdog','cover edge 3.00 points','Offense advantage','Defense advantage','National average','Spread A'])assert(html.includes(text),text);
  for(const text of ['Eligible cover edge:','Positive advantages favor','Saved before tipoff','Strong national defense with projection support'])assert(!html.includes(text),text);
  assert.equal((html.match(/aria-label="Spread forecast"/g)||[]).length,1);
  assert.equal((html.match(/aria-label="Total forecast"/g)||[]).length,0);
});

test('NBA Full Slate includes scheduled games without a forecast, their actual scores and captured market lines', () => {
  const html = renderNba('Full Slate');
  assert.equal((html.match(/<article /g) || []).length, 2);
  const { document } = require('linkedom').parseHTML(html);
  const completed = document.querySelector('details.completedGames');
  assert(completed && !completed.hasAttribute('open'));
  assert(completed.querySelector('[data-game-id="first"]'));
  assert(!completed.querySelector('[data-game-id="second"]'));
  assert(html.indexOf('data-game-id="second"') < html.indexOf('Completed games'));
  assert.equal(document.querySelector('.nbaIntro h2').textContent, 'NBA Projections');
  for (const text of ['Cleveland Cavaliers @ Philadelphia 76ers', 'Final score', '106', '114',
    'No saved model forecast for this matchup.', 'Market home spread · Philadelphia 76ers', '-2.5', 'Denver Nuggets @ Oklahoma City Thunder', 'Under 236.5']) assert(html.includes(text), text);
  assert.equal((html.match(/aria-label="Spread forecast"/g) || []).length, 1);
});
test('NBA Graded Plays accepts only published trial cards and never native legacy A/B', () => {
  const empty=renderNba('Today’s Model Plays');
  assert.match(empty,/NBA Graded Plays/);assert.match(empty,/No NBA trial model grades/);assert.doesNotMatch(empty,/Grade A|Under 236.5|assumed -110/);
  const html=renderNba('Today’s Model Plays',{...forecastData,publicTrialGrades:[{gameId:'second',away:'Denver Nuggets',home:'Oklahoma City Thunder',tipoff:time,publishedAt:time,
    markets:[{market:'Spread',grade:'B',pick:'Denver Nuggets +8.5',edge:-4,line:8.5},{market:'Total',grade:'A',pick:'Over 236.5',edge:7,line:236.5}]}]});
  for(const text of ['Model grade B','Model grade A','Denver Nuggets +8.5','Over 236.5','Paper model grades'])assert(html.includes(text),text);
  assert.doesNotMatch(html,/<table|assumed -110|ROI|Net units|Under 236.5/);
});
test('NBA rolling projections keep the existing badge on the exact paper-grade side and line', () => {
  const f={...pregame,modelVersion:'nba-rolling-ratings-v1',recordId:'rolling-nba-test',total:245,
    total_grade:'Ungraded',total_pick:'Under 236.5',total_edge:-8.5,rollingAdjustment:{margin:.5,total:1.25}};
  const card={gameId:f.gameId,away:f.away_team,home:f.home_team,tipoff:f.tipoff,date,recordId:f.recordId,lockedAt:f.lockedAt,
    quoteAt:f.market.as_of,publishedAt:time,markets:[{market:'Total',grade:'A',line:236.5,pick:'Under 236.5',edge:8.5,rules:['Totals reversal'],odds:-110}]};
  const data={...forecastData,date,games:[{...slate[1],Date:date}],forecasts:[f],publicTrialGrades:[card]};
  const {document}=require('linkedom').parseHTML(renderNba('Full Slate',data));
  assert(document.querySelector('.nbaMarketCard[aria-label="Total forecast"] .projectionGradeBadge[title="Model grade A"]'));
  const compact = component('app/CompactMatchup.tsx',{react:{...React,useState:()=>[true,()=>{}],useEffect:()=>{}}});
  const mobile = component('app/NcaamMobileMatchup.tsx',{'./CompactMatchup':compact});
  const phoneBoard = component('app/NbaBoard.tsx',{...nbaBoardImports,'./NcaamMobileMatchup':mobile});
  const phone = render(React.createElement(phoneBoard.default,{tab:'Full Slate',data}));
  assert(require('linkedom').parseHTML(phone).document.querySelector('.ncaamCompactMarkets .projectionGradeBadge[title="Model grade A"]'));
  const other=renderNba('Full Slate',{...data,publicTrialGrades:[{...card,markets:[{...card.markets[0],line:237.5}]}]});
  assert.doesNotMatch(other,/title="Model grade A"/);
});
test('NBA model and Full Slate choose the newest lock regardless of API response order; Records show official summaries', () => {
  const staleForecast = { ...early, away_score: 98.7, total: 218.1 };
  for (const forecasts of [[staleForecast, pregame], [pregame, staleForecast]]) {
    for (const tab of ['Full Slate']) {
      const html = renderNba(tab, { ...forecastData, forecasts });
      assert.match(html, /111\.2/);
      assert.match(html, /230\.6/);
      assert.match(html, /Under 236.5/);
      assert.doesNotMatch(html, /98\.7|218\.1|Under 237.5|Early forecast|Pregame refresh/);
    }
  }
  const html = renderNba('Records');
  for (const text of ['NBA Records', 'Model Plays', 'EZPZ Picks', 'Win rate', 'Net units', 'ROI', 'Season', 'Last 7 days']) assert(html.includes(text), text);
  assert.doesNotMatch(html, /NBA Model Tracking|Early forecast|Pregame refresh/);
});

test('NBA EZPZ tab has an honest empty state instead of showing model forecasts', () => {
  const html = renderNba('EZPZ Picks');
  assert.match(html, /NBA EZPZ Picks/);
  assert.match(html, /No qualifying NBA EZPZ Picks yet/);
  assert.doesNotMatch(html, /Spread forecast|Total forecast/);
});
test('an unmodeled NBA slate stays complete and never invents a projection, grade or missing market line', () => {
  const html = renderNba('Full Slate', { ...forecastData, forecasts: [], splits: [] });
  assert.equal((html.match(/<article /g) || []).length, 2);
  assert.equal((html.match(/No saved model forecast for this matchup\./g) || []).length, 2);
  assert.equal((html.match(/Not captured/g) || []).length, 4);
  assert.doesNotMatch(html, /Grade |Projected score|Spread forecast|Total forecast/);
  const empty = renderNba('Full Slate', { ...forecastData, games: [], forecasts: [], splits: [] });
  assert.match(empty, /No NBA games have been collected for this date/);
  assert.doesNotMatch(empty, /<article /);
});
test('RotoWire forecasts identify source-checked availability and distinguish expected from confirmed starters', () => {
  for (const starters_confirmed of [false, true]) {
    const html = renderNba('Full Slate', { ...forecastData, forecasts: [{ ...pregame, availability_mode: 'rotowire_html', starters_confirmed }] });
    assert.match(html, /RotoWire availability checked/);
    assert(html.includes(starters_confirmed ? 'Starting fives confirmed' : 'Projected starting fives'));
    assert.match(html, /Unresolved statuses remain conditional/);
    assert.doesNotMatch(html, /Injury availability unchecked/);
  }
});


test('NCAAM reuses basketball pages with research status and its own pending qualification, without NBA labels', () => {
  const data={...forecastData,sport:'NCAAM',forecasts:[{...pregame,spread_grade:'Research',total_grade:'Research',availability_mode:'team_ratings'}]};
  const full=renderNba('Full Slate',data);
  const {document}=require('linkedom').parseHTML(full);
  assert.equal(document.querySelector('.nbaIntro h2').textContent,'NCAAM Projections');
  assert.doesNotMatch(document.querySelector('.nbaBoard').textContent,/NBA Projections/);
  assert.match(full,/Grade Research/);assert.match(full,/Player availability unchecked/);
  assert.doesNotMatch(full,/NBA Projections|Lineup-aware projections/);
  const picksHtml=render(React.createElement(ezpz.default,{data:{...data,signals:{...board,sport:'NCAAM',today:'2026-11-01',sides:[]}}}));
  assert.match(picksHtml,/NCAAM EZPZ Picks/);
  assert.match(picksHtml,/Official NCAAM EZPZ Picks are on hold/);
  assert.doesNotMatch(picksHtml,/3\+ signals qualify|Backed by 3|need 3\+ signals/);
  const live=render(React.createElement(football.default,{board:{...board,sport:'NCAAM',today:date}}));
  assert.match(live,/Filters/);assert.doesNotMatch(live,/EZPZ only|3\+ only/);
  assert.doesNotMatch(live,/class="nbaLineups"|fs-detail-inline/);
  assert.match(render(React.createElement(records.default,{data})),/NCAAM Records/);
});

test('compact summaries omit pending results but retain every settled result and numeric adjustment', () => {
  const compact = component('app/CompactMatchup.tsx', { react: { ...React,
    useState: () => [true, () => {}], useEffect: () => {},
  } }).default;
  const props = { id: 'qa-mobile', sport: 'NBA', away: 'Orlando Magic', home: 'Boston Celtics',
    awayScore: 111.1, homeScore: 123.2, awayAdjustment: 1.0, homeAdjustment: 1.1, status: 'Preview',
    markets: [{ name: 'Spread', selection: 'Orlando +12.5', result: 'Pending' },
      { name: 'Total', selection: 'Over 230.5', result: ' pending ' }], children: null };
  const pending = render(React.createElement(compact, props));
  assert.doesNotMatch(pending, /Result:/);
  for (const text of ['111.1', '123.2', '↑ 1.0 pts', '↑ 1.1 pts', 'Preview']) assert(pending.includes(text), text);
  for (const result of ['WIN', 'LOSS', 'PUSH', 'VOID']) {
    const settled = render(React.createElement(compact, { ...props, status: 'Final',
      finalScore: { away: 0, home: 22 }, markets: [{ name: 'Total', selection: 'Under 230.5', result }] }));
    const doc = require('linkedom').parseHTML(settled).document;
    assert.equal(doc.querySelector('.compactResult').textContent, `Result: ${result}`);
    assert.deepEqual([...doc.querySelectorAll('.compactFinalTeams strong')].map(e => e.textContent), ['0', '22']);
  }
});

test('the NCAAM Graded Plays tab lists only spreads from mixed published decisions',()=>{
  const card={policy:'ncaam-public-same-line-flips-v2',gameId:'test-only',date:'2026-12-01',tipoff:'2026-12-01T16:00:00Z',
    publishedAt:'2026-12-01T15:45:21Z',away:'Visitors',home:'Hosts',
    markets:[{market:'Spread',grade:'B',pick:'Visitors +3.5',line:3.5,edge:-1.001,change:2.001},
      {market:'Total',grade:'A',pick:'Over 145.5',line:145.5,edge:11.01,change:13.01}]};
  const data={...forecastData,sport:'NCAAM',date:card.date,publicHybridGrades:[card]};
  const html=renderNba('Today’s Model Plays',data);
  for(const text of ['NCAAM Graded Plays','spreads only','Visitors +3.5','Model grade B','2.00 pt change','Final edge','1.001'])assert(html.includes(text));
  for(const text of ['assumed -110','Retrospective replay','Over 145.5','Model grade A','Total grades',pregame.total_pick])assert(!html.includes(text));
  for(const date of [undefined,'2026-12-01']){
    const empty=renderNba('Today’s Model Plays',{...data,date,publicHybridGrades:[]});
    assert(empty.includes('No NCAAM spread grades have been published'));
    assert(!empty.includes(pregame.total_pick));
  }
  assert(!renderNba('EZPZ Picks',data).includes('Visitors +3.5'));
});

test('phone Graded Plays replaces provisional rows, expires stale rows and keeps them off Picks and Records',()=>{
 for(const sport of ['NBA','NCAAM']){
  const date='2026-12-01',now=Date.now();
  const first={policy:'ncaam-public-same-line-flips-v2',gameId:'preview-only',date,away:'Visitors',home:'Hosts',tipoff:new Date(now+3600000).toISOString(),
    quoteAt:new Date(now).toISOString(),expiresAt:now+300000,markets:[{market:'Spread',grade:'B',edge:-5.21,pick:'Visitors +2.5',line:2.5}]};
  const data={...forecastData,sport,date,pendingAdjustedGrades:[first]};
  let html=renderNba('Today’s Model Plays',data);assert(html.includes('>Pending<'));assert(html.includes('Provisional B'));assert(html.includes('Visitors +2.5'));
  const second={...first,publishedAt:first.quoteAt,markets:[{market:'Total',grade:'A',edge:12,pick:'Over 140',line:140}]};delete second.expiresAt;
  html=renderNba('Today’s Model Plays',{...data,[sport==='NBA'?'publicTrialGrades':'publicHybridGrades']:[second]});
  assert.equal(html.includes('Model grade A'),sport==='NBA');
  assert.equal(html.includes('Over 140'),sport==='NBA');
  if(sport==='NCAAM')assert(!html.includes('<article'));
  assert(!html.includes('Visitors +2.5'));assert(!html.includes('>Pending<'));
  assert(!renderNba('Today’s Model Plays',{...data,pendingAdjustedGrades:[{...first,expiresAt:now-1}]}).includes('Visitors +2.5'));
  for(const other of ['Records','EZPZ Picks'])assert(!renderNba(other,data).includes('Visitors +2.5'));
 }
});

test('NCAAM Graded Plays drops total-only cards after precedence and keeps mixed spread evidence intact',()=>{
  const now=Date.now(), date='2026-12-13', stamp=ms=>new Date(now+ms).toISOString();
  const total={market:'Total',grade:'A',pick:'Under 150',line:150,edge:-11,change:-12};
  const spread={market:'Spread',grade:'B',pick:'Visitors +3.5',line:3.5,edge:-1,change:2};
  for(const source of ['publicHybridGrades','pendingAdjustedGrades','lastCheckedPendingGrades','restoredHybridGrades']){
    const pending=source.includes('ending'), restored=source==='restoredHybridGrades';
    const card={policy:'ncaam-public-same-line-flips-v2',date,away:'Visitors',home:'Hosts',
      tipoff:stamp(restored?-1000:3600000),quoteAt:stamp(-5000),publishedAt:stamp(-2000),
      ...(pending?{expiresAt:now+60000,displayUntil:now+120000}:{}),...(restored?{restoredAfterTip:true}:{})};
    const rows=[{...card,gameId:'total-only',markets:[total]},{...card,gameId:'mixed',markets:[total,spread]}];
    const snapshot=JSON.stringify(rows);
    const html=renderNba('Today’s Model Plays',{...forecastData,sport:'NCAAM',date,[source]:rows});
    const doc=require('linkedom').parseHTML(html).document;
    assert.equal(doc.querySelectorAll('article').length,1,source);
    assert.equal(doc.querySelector('article').getAttribute('data-game-id'),'mixed');
    assert.equal(doc.querySelector('[aria-label="Spread grade"] .nbaSelection').textContent,'Visitors +3.5');
    assert.doesNotMatch(html,/Total grade|Under 150|total-only|flip rule/);
    assert.equal(JSON.stringify(rows),snapshot);
  }
});

test('NBA line grades show Graded Play on both views and keep the independent total separate',()=>{
  const f={...pregame,modelVersion:'nba-rolling-ratings-v1',recordId:'nba-line-test',total:233.5,
    total_grade:'Ungraded',total_pick:'Under 236.5',total_edge:-3,
    independent:{margin:1,total:245},lineModel:{total:{probability:.575,edge:-3},spread:{probability:.51,edge:0}}};
  const card={gameId:f.gameId,away:f.away_team,home:f.home_team,tipoff:f.tipoff,date,recordId:f.recordId,lockedAt:f.lockedAt,
    quoteAt:f.market.as_of,publishedAt:time,markets:[{market:'Total',grade:'Primary',line:236.5,pick:'Under 236.5',
      edge:3,probability:.575,rules:['Total model'],odds:-110}]};
  const data={...forecastData,date,games:[{...slate[1],Date:date}],forecasts:[f],publicTrialGrades:[card]};
  const compact=component('app/CompactMatchup.tsx',{react:{...React,useState:()=>[true,()=>{}],useEffect:()=>{}}});
  const mobile=component('app/NcaamMobileMatchup.tsx',{'./CompactMatchup':compact});
  const phone=component('app/NbaBoard.tsx',{...nbaBoardImports,'./NcaamMobileMatchup':mobile});
  for(const html of [renderNba('Full Slate',data),renderNba('Today’s Model Plays',data),
      render(React.createElement(phone.default,{tab:'Full Slate',data}))]) {
    const {document}=require('linkedom').parseHTML(html);
    assert.equal(document.querySelector('.astraPrimaryBadge')?.textContent,'Graded Play');
    assert.match(html,/Under 236.5/);
    assert.doesNotMatch(html,/Model grade Primary|Grade A|Grade B/);
  }
  const desktop=renderNba('Full Slate',data);
  assert.match(desktop,/ncaamAstraPoints/);
  assert.match(desktop,/Independent team forecast/);
  assert.match(desktop,/Cover Probability: 57.5%/);
  for (const patch of [{total_pick:"Over 236.5"}, {total_pick:"Under 235.5"}, {lineModelExpiresAt:1}]) {
    assert.doesNotMatch(renderNba('Full Slate',{...data,forecasts:[{...f,...patch}]}),/Cover Probability:/);
  }
  assert.doesNotMatch(renderNba('Full Slate',{...data,publicTrialGrades:[{...card,recordId:'different'}]}),/astraPrimaryBadge/);
});

test('NBA model pass keeps the exact pregame spread as a quote, not a selection or grade', () => {
  const { testForecastCard } = component('app/NbaBoard.tsx', nbaBoardImports, '\nexport const testForecastCard = ForecastCard;');
  const f = {...pregame, modelVersion:'nba-rolling-ratings-v1', spread_pick:undefined, home_spread_edge:null,
    combinedSpread:{state:'Pass', reason:'Pass', branch:null, direction:null, pick:null, probability:null},
    market:{...pregame.market, source:'ScoresAndOdds', home_spread:1.5},
    lineModel:{spread:{probability:.5,edge:0},total:{probability:.575,edge:-3}},
    total_pick:'Under 236.5'};
  const g = {...slate[1], Date:date};
  const renderCard = (forecast, game = g) => render(React.createElement(testForecastCard,{forecast,game,now:Date.parse(f.tipoff)+1000}));
  const section = (html, label) => require('linkedom').parseHTML(html).document.querySelector(`[aria-label="${label}"]`);
  const html = renderCard(f);
  const spread = section(html, 'Spread projection');
  assert.match(spread.textContent,/Oklahoma City Thunder \+1.5/);
  assert.match(spread.textContent,/Market line only/);
  assert.doesNotMatch(spread.innerHTML,/Graded Play|Pending|Cover Probability:|pt edge/);
  assert.match(section(html,'Spread forecast').textContent,/Market spread\+1.5Model decisionNo model side/);
  assert.match(section(html,'Total projection').textContent,/Under 236.5/);
  const neutral = renderCard({...f,market:{...f.market,home_spread:0}});
  assert.match(section(neutral,'Spread projection').textContent,/Oklahoma City Thunder PK/);
  for (const patch of [{market:null}, {market:{...f.market,as_of:f.tipoff}}, {market:{...f.market,source:'unknown'}}])
    assert.match(section(renderCard({...f,...patch}),'Spread projection').textContent,/No market line/);
  assert.match(section(renderCard(f,{...g,'Game ID':'wrong'}),'Spread projection').textContent,/No market line/);
  assert.doesNotMatch(section(renderCard({...f,spread_pick:'Denver Nuggets -1.5'}),'Spread projection').textContent,/Market line only/);
});

test('NBA progressive empty slate and settled frozen total use the active label',()=>{
 const empty=renderNba('Today’s Model Plays',{...forecastData,progressiveActive:true});
 assert.match(empty,/No progressive NBA Graded Plays/);assert.doesNotMatch(empty,/trial model grades/);
 const html=renderNba('Today’s Model Plays',{...forecastData,progressiveActive:true,publicTrialGrades:[{
   policy:'nba-progressive-lines-v1',gameId:'second',away:'Denver Nuggets',home:'Oklahoma City Thunder',tipoff:time,publishedAt:time,
   outcomes:{Total:'PUSH'},markets:[{market:'Total',grade:'Primary',pick:'Under 236',edge:4,line:236}]}]});
 assert.match(html,/Progressive v1 · PUSH/);assert.match(html,/Under 236/);
});

test('a dated NCAAM projection without an Astra evaluation uses the slate tile without claiming a grade', () => {
  const Matchup = component('app/NcaamMobileMatchup.tsx').default;
  const props = { sport:'NCAAM', game:{Date:'2026-12-14','Game ID':'missing-evaluation','Home Team':'Home','Away Team':'Away','Game Time':'2026-12-14T20:00:00Z'},
    forecast:{away_score:73,home_score:79,spread_pick:'Away +8.5',home_spread_edge:-2.5,total_pick:'Over 150',total_edge:2} };
  const tile = require('linkedom').parseHTML(render(React.createElement(Matchup,props))).document.querySelector('.astraSlateTile');
  assert.equal(tile.getAttribute('data-primary'),'false');
  assert.match(tile.textContent,/Saved projection/);
  assert.match(tile.textContent,/Away \+8.5/);
  assert.match(tile.textContent,/Over 150/);
  assert.equal(tile.querySelector('.projectionGradeBadge'),null);
  assert.equal(tile.querySelector('.projectionAdjustment'),null);
  assert.equal(tile.querySelectorAll('details > summary').length,1);
});

test('NBA model pass preview displays actual margin lean and estimated probability without a badge', () => {
  const { testForecastCard } = component('app/NbaBoard.tsx', nbaBoardImports, '\nexport const testForecastCard = ForecastCard;');
  const f = {...pregame,modelVersion:'nba-rolling-ratings-v1',spread_pick:undefined,home_spread_edge:null,
    combinedSpread:{state:'Pass',reason:'Pass',branch:null,direction:null,pick:null,probability:null},
    market:{...pregame.market,source:'ScoresAndOdds',home_spread:1.5},
    lineModel:{spread:{probability:.5,edge:0},total:{probability:.575,edge:-3}},
    total_pick:'Under 236.5',spreadPreview:{direction:-1,line:-1.5,edge:2.25,probability:.541,qualificationScore:2.625,quoteAt:pregame.market.as_of}};
  const g={...slate[1],Date:date};
  const renderCard=(forecast,game=g)=>render(React.createElement(testForecastCard,{forecast,game,now:Date.parse(f.tipoff)-1000}));
  const section=html=>require('linkedom').parseHTML(html).document.querySelector('[aria-label="Spread projection"]');
  const spread=section(renderCard(f));
  assert.match(spread.textContent,/Denver Nuggets -1.5/);
  assert.match(spread.textContent,/2.25 pt edge/);
  assert.match(spread.textContent,/Cover Probability: 54.1% \(est.\)/);
  assert.match(spread.textContent,/Margin score: 2.63\/6 · No grade/);
  assert.doesNotMatch(spread.innerHTML,/Graded Play|Pending|Market line only/);
  for(const patch of [{lineModelExpiresAt:1},{spreadPreview:{...f.spreadPreview,quoteAt:"bad"}},{spreadPreview:{...f.spreadPreview,line:1.5}}])
    assert.match(section(renderCard({...f,...patch})).textContent,/Market line only/);
  assert.match(section(renderCard(f,{...g,'Game ID':'wrong'})).textContent,/No market line/);
});
