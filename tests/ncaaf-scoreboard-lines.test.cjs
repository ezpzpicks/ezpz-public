const {test}=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
const {parseNcaafScoreboard}=require('../lib/ncaafScoreboardLines.ts');
const {ncaafDisplayLine,ncaafLineMarket}=require('../lib/ncaafScoreboardView.ts');
const date='2026-12-16', now=Date.parse(date+'T19:24:30Z'),tip='2026-12-17T00:30:00Z';
const game={Date:date,'Game ID':'401932016','Source Game Time':tip,'Time Valid':'TRUE','Neutral Site':'TRUE',
 'Away Team':'South Alabama','Home Team':'Fresno St',Status:'STATUS_SCHEDULED',Completed:'FALSE'};
const tr=(s,n,x,t)=>`<tr class="event-card-row" data-side="${s}"><td><span class="team-name"><a aria-label="${n}">${n}</a></span></td>
 <td data-field="current-spread" data-side="${s}"><span class="data-value">${x}</span></td>
 <td data-field="current-total" data-side="${s==='away'?'over':'under'}"><span class="data-value">${t}</span></td></tr>`;
const html=(under='u55.5')=>`<div id="ncaaf.241998440" class="event-card" data-time="${Date.parse(tip)/1000}" data-live="2"><table>
<thead><tr class="event-card-header"><th><span data-field="state" data-value="${tip}"></span></th></tr></thead>
<tbody>${tr('away','Fresno State','-4','o55.5')}${tr('home','South Alabama','+4',under)}</tbody></table>
<div class="event-card-buttons"><a href="/ncaaf/fresno-state-vs-south-alabama">Matchup</a></div></div>`;
const split=(selection,line,market='Spread',side='')=>({...game,'Game Time':'19:30',Source:'ScoresAndOdds',Selection:selection,Line:line,
 Market:market,Side:side,'Snapshot Status':'LIVE','Updated At':'12/16/2026, 2:24:00 PM EST','Current Bets %':'50','Current Handle %':'50'});
const parse=(h=html(),g=game,s=[],clock=now,obs=now)=>parseNcaafScoreboard(h,date,[g],s,clock,obs);
test('exact neutral-site reversal binds spread to correct official team, even without native forecast',()=>{
  const [quote]=parse();
  assert.equal(quote.id,game['Game ID']); assert.equal(quote.spread,-4); assert.equal(quote.total,55.5);
  assert.deepEqual(ncaafLineMarket('Spread',quote.spread,quote.away,quote.home,null,null),{name:'Spread',selection:'Fresno St -4'});
  assert.deepEqual(ncaafLineMarket('Total',quote.total,quote.away,quote.home,null,null),{name:'Total',selection:'O/U 55.5'});
  assert.deepEqual(ncaafLineMarket('Spread',quote.spread,quote.away,quote.home,24,27),{name:'Spread',selection:'South Alabama +4',detail:'1.0 pt edge'});
  assert.deepEqual(ncaafLineMarket('Total',quote.total,quote.away,quote.home,24,27),{name:'Total',selection:'Under 55.5',detail:'4.5 pt edge'});
  assert.equal(parse(html(),{...game,'Neutral Site':'FALSE'}).length,0);
  assert.equal(ncaafDisplayLine([quote],game,now),quote);
  assert.equal(ncaafDisplayLine([quote],game,now+36*60_000),undefined);
});
test('real paired splits win per market; other fallback remains without any split fields',()=>{
  const spread=[split('Fresno St','-4'),split('South Alabama','4')];
  const total=[split('Over','55.5','Total','Over'),split('Under','55.5','Total','Under')];
  const [quote]=parse(html(),game,spread);
  assert.equal(quote.spread,undefined); assert.equal(quote.total,55.5); assert.equal(quote['Current Handle %'],undefined);
  assert.equal(parse(html(),game,[...spread,...total]).length,0);
  assert.equal(parse(html(),game,[spread[0]])[0].spread,-4);
  assert.equal(parse(html(),game,total)[0].total,undefined);
});
test('late, duplicate, stale or mismatched fixture evidence never binds',()=>{
  assert.equal(parse(html()+html()).length,0);
  assert.equal(parse(html(),{...game,'Source Game Time':'2026-12-17T00:31:00Z'}).length,0);
  assert.equal(parse(html(),{...game,'Away Team':'Alabama'}).length,0);
  assert.equal(parse(html(),game,[],Date.parse(tip)).length,0);
  assert.equal(parse(html(),game,[],now,now-36*60000).length,0);
  assert.equal(parse(html('u56.5'))[0].total,undefined);
});
if(process.env.NCAAF_REAL_HTML && process.env.NCAAF_REAL_BOARD) test('real scoreboard matches exact dated public slate event',()=>{
  const board=JSON.parse(fs.readFileSync(process.env.NCAAF_REAL_BOARD,'utf8'));
  const quotes=parseNcaafScoreboard(fs.readFileSync(process.env.NCAAF_REAL_HTML,'utf8'),date,board.slateToday,[],now,now);
  const match=quotes.find(x=>x.id==='401932016');
  assert.deepEqual([match.spread,match.total,match.providerId],[-4,55.5,'241998440']);
});

test('Active NCAAF projections show market-only lines without an unverified forecast, edge or grade',()=>{
  const React=require('react'), {renderToStaticMarkup}=require('react-dom/server');
  require.extensions['.tsx']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,filename);
  const hook=require('../app/useNcaafScoreboardLines.ts'), original=hook.useNcaafScoreboardLines;
  const dateNow=Date.now;
  try {
    Date.now=()=>now;
    let quotes=parse();
    hook.useNcaafScoreboardLines=()=>quotes;
    const Board=require('../app/NcaafModelBoard.tsx').default;
    const render=(r)=>renderToStaticMarkup(React.createElement(Board,{sport:'NCAAF',fullSlate:true,rows:[r],groups:[],today:date}));
    const lineOnly=render(game);
    assert.match(lineOnly,/Fresno St -4/);
    assert.match(lineOnly,/O\/U 55\.5/);
    assert.doesNotMatch(lineOnly,/pt edge|ScoresAndOdds|Graded Play|Cover Probability/);
    const original=quotes;
    quotes=original.map(x=>({...x,total:undefined}));
    const savedTotal=render({...game,"Market Total":"53.5"});
    assert.match(savedTotal,/Fresno St -4/);
    assert.match(savedTotal,/O\/U 53\.5/);
    assert.doesNotMatch(savedTotal,/55\.5|pt edge|Graded Play/);
    quotes=original.map(x=>({...x,spread:undefined}));
    const savedSpread=render({...game,"Home Spread":"-3.5"});
    assert.match(savedSpread,/Fresno St -3\.5/);
    assert.match(savedSpread,/O\/U 55\.5/);
    assert.doesNotMatch(savedSpread,/pt edge|Graded Play/);
    const noSecondMarket=render({...game,"Home Spread":"unknown"});
    assert.doesNotMatch(noSecondMarket,/aria-label="Spread projection"/);
    quotes=[];
    assert.match(render({...game,Total:"53.5"}),/Last saved market line/);
    quotes=original;
    const withForecast=render({...game,'Projected Away':'24','Projected Home':'27','Spread Grade':'A Spread'});
    assert.match(withForecast,/Fresno St -4/);
    assert.match(withForecast,/O\/U 55\.5/);
    assert.match(withForecast,/Waiting for verified NCAAF inputs/);
    assert.doesNotMatch(withForecast,/pt edge|ScoresAndOdds|Graded Play|Cover Probability|Grade A|>24\.0<|>27\.0</);
  } finally {Date.now=dateNow;hook.useNcaafScoreboardLines=original;}
});
