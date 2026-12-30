const {test}=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
const {parseNcaamScoreboardLines}=require('../lib/ncaamScoreboardLines.ts');
const {ncaamLineFallbackView}=require('../lib/ncaamLineFallbackView.ts');
const now=Date.parse('2026-12-16T17:30:00Z'),tipoff='2026-12-16T23:00:00Z';
const game={gameId:'401906788',date:'2026-12-16',tipoff,away:'West Georgia Wolves',home:'Georgia Bulldogs',
  awayId:'2698',homeId:'61',status:'STATUS_SCHEDULED',completed:false,aliases:{away:['West Georgia'],home:['Georgia']}};
const saved={Date:game.date,'Game ID':game.gameId,'Game Key':game.date+'|ncaam|'+game.gameId,'Game Time':tipoff,
  'Away Team':game.away,'Home Team':game.home,'Away Team ID':game.awayId,'Home Team ID':game.homeId,
  Status:'STATUS_SCHEDULED',Completed:'FALSE'};
const td=(m,s,n)=>`<td data-field="current-${m}" data-side="${s}"><span class="data-value">${n}</span></td>`;
const tr=(s,name,spread,total)=>`<tr class="event-card-row" data-side="${s}"><td><span class="team-name"><a aria-label="${name}">${name}</a></span></td>
 ${td('spread',s,spread)}${td('total',s==='away'?'over':'under',total)}</tr>`;
const html=(options={})=>`<div id="ncaab.236970190" class="event-card" data-time="1797462000" data-live="${options.state||2}"><table>
 <thead><tr class="event-card-header"><th><span data-field="state" data-value="${tipoff}"></span></th></tr></thead>
 <tbody>${tr('away','West Georgia','+29.5',options.over||'o161.5')}${tr('home','Georgia','-29.5',options.under||'u161.5')}</tbody>
 </table><footer><div class="event-card-buttons"><a href="/ncaab/georgia-vs-west-georgia">Matchup</a></div></footer></div>`;
const forecast={gameId:game.gameId,tipoff,lockedAt:new Date(now-90000).toISOString(),away_team:game.away,home_team:game.home,fair_home_spread:-24,total:156};
const row=(market,selection,line)=>({...saved,Market:market,Selection:selection,Line:line,Source:'ScoresAndOdds','Updated At':new Date(now).toISOString()});
test('each market can fall back independently without adding money or grading evidence',()=>{
  const spread=[row('Spread',game.away,'29.5'),row('Spread',game.home,'-29.5')];
  const quotes=parseNcaamScoreboardLines(html(),[game],spread,now,now-1000);
  assert.deepEqual(quotes.map(x=>x.Market),['Total']);
  assert(!quotes[0]['Current Handle %'] && !quotes[0]['Current Bets %'] && !quotes[0]['Snapshot Status']);
  const f=ncaamLineFallbackView(saved,quotes,spread,now,forecast);
  assert.equal(f.Total.selection,'Under 161.5'); assert.equal(f.Total.detail,'5.5 pt edge'); assert.equal(f.Spread,undefined);
  const all=parseNcaamScoreboardLines(html(),[game],[],now,now);
  assert.deepEqual(Object.keys(ncaamLineFallbackView(saved,all,[],now,forecast)),['Spread','Total']);
  assert.equal(ncaamLineFallbackView(saved,all,[],now,forecast).Spread.selection,'West Georgia Wolves +29.5');
  assert.equal(ncaamLineFallbackView(saved,all,[],now).Spread.detail,undefined);
});
test('rejects duplicates, mismatched sides, unsafe clocks, identity and started games',()=>{
  const parse=(h,g=game,observed=now)=>parseNcaamScoreboardLines(h,[g],[],now,observed);
  assert.equal(parse(html()+html()).length,0);
  assert.deepEqual(parse(html({under:'u162.5'})).map(x=>x.Market),['Spread']);
  assert.equal(parse(html({state:1})).length,0);
  assert.equal(parse(html(),game,now+1).length,0);
  assert.equal(parse(html(),game,now-91*60_000).length,0);
  assert.equal(parse(html(),{...game,tipoff:'2026-12-16T23:05:00Z'}).length,0);
  const all=parse(html());
  assert.deepEqual(ncaamLineFallbackView({...saved,'Home Team ID':'wrong'},all,[],now,forecast),{});
  assert.deepEqual(ncaamLineFallbackView({...saved,Status:'STATUS_IN_PROGRESS'},all,[],now,forecast),{});
  assert.deepEqual(ncaamLineFallbackView(saved,all.map(q=>({...q,'Updated At':new Date(now+1).toISOString()})),[],now,forecast),{});
});
test('retains last verified quotes until tip; new split pairs win market by market',()=>{
  const quotes=parseNcaamScoreboardLines(html(),[game],[],now,now);
  const later=Date.parse(tipoff)-1;
  const complete=ncaamLineFallbackView(saved,quotes,[],later,forecast);
  assert.equal(complete.Spread.selection,'West Georgia Wolves +29.5');
  assert.equal(complete.Spread.detail,'5.5 pt edge');
  assert.equal(complete.Total.selection,'Under 161.5');
  const laterSpread=[row('Spread',game.away,'27.5'),row('Spread',game.home,'-27.5')]
    .map(r=>({...r,'Updated At':new Date(later-1).toISOString()}));
  const replaced=ncaamLineFallbackView(saved,quotes,laterSpread,later,forecast);
  assert.equal(replaced.Spread,undefined);
  assert.equal(replaced.Total.selection,'Under 161.5');
  const tip=Date.parse(tipoff);
  for (const snapshot of [saved, {...saved,Status:'STATUS_IN_PROGRESS'}, {...saved,Status:'STATUS_FINAL',Completed:'TRUE'}]) {
    const display=ncaamLineFallbackView(snapshot,quotes,[],tip+60_000,forecast);
    assert.equal(display.Spread.selection,'West Georgia Wolves +29.5');
    assert.equal(display.Total.selection,'Under 161.5');
  }
  assert.deepEqual(ncaamLineFallbackView(saved,quotes.map(q=>({...q,'Updated At':tipoff})),[],tip+60_000,forecast),{});
  assert.deepEqual(ncaamLineFallbackView({...saved,Status:'STATUS_POSTPONED'},quotes,[],tip+60_000,forecast),{});

});
if (process.env.NCAAM_SCOREBOARD_LIVE_HTML) {
  test('actual saved HTML has complete, bound current scoreboard prices',()=>{
    const real=fs.readFileSync(process.env.NCAAM_SCOREBOARD_LIVE_HTML,'utf8');
    const quotes=parseNcaamScoreboardLines(real,[game],[],now,now);
    assert.deepEqual(quotes.map(x=>[x.Market,x.Line]),[['Spread','-29.5'],['Total','161.5']]);
  });
}
test('unavailable Astra card renders two line-only tiles with no grades',()=>{
  require.extensions['.tsx']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,filename);
  const React=require('react'), {renderToStaticMarkup}=require('react-dom/server');
  const Matchup=require('../app/NcaamMobileMatchup.tsx').default;
  const lines=parseNcaamScoreboardLines(html(),[game],[],now,now);
  const fallback=ncaamLineFallbackView(saved,lines,[],now+91*60_000,forecast);
  const rendered=renderToStaticMarkup(React.createElement(Matchup,
    {game:saved,primary:{state:'Unavailable',away:game.away,home:game.home,grade:null},fallback,teamScore:{away:65.9,home:89.9}}));
  assert.match(rendered,/West Georgia Wolves \+29\.5/);
  assert.match(rendered,/Under 161\.5/);
  assert.match(rendered,/5\.5 pt edge/);
  assert.doesNotMatch(rendered,/ScoresAndOdds|Posted line/);
  const lineOnly=renderToStaticMarkup(React.createElement(Matchup,
    {game:saved,primary:{state:'Unavailable',away:game.away,home:game.home,grade:null},fallback:ncaamLineFallbackView(saved,lines,[],now)}));
  assert.match(lineOnly,/O\/U 161\.5/);
  assert.doesNotMatch(lineOnly,/ScoresAndOdds|Posted line|pt edge/);
  const compact=renderToStaticMarkup(React.createElement(Matchup,{game:saved,fallback}));
  assert.match(compact,/5\.5 pt edge/);
  assert.doesNotMatch(compact,/ScoresAndOdds|Posted line/);
  assert.doesNotMatch(rendered,/Graded Play|Model 1:|Model 2:|Spread money:/);
});

test('recover the frozen spread when the Astra receipt is missing without making a grade',()=>{
  const tip=Date.parse(tipoff), observed=new Date(tip-20*60_000).toISOString();
  const inProgress={...saved,Status:'STATUS_IN_PROGRESS'};
  const pair=[row('Spread',game.away,'28.5'),row('Spread',game.home,'-28.5')].map(r=>({...r,
    'Updated At':observed,'Frozen At':observed,'Snapshot Status':'FINAL_PREGAME',
    'Source URL':'https://www.scoresandodds.com/ncaab/consensus-picks?date=2026-12-16'}));
  assert.deepEqual(ncaamLineFallbackView(inProgress,[],pair,tip+60_000,forecast),{});
  const fallback=ncaamLineFallbackView(inProgress,[],pair,tip+60_000,forecast,true);
  assert.equal(fallback.Spread.selection,'West Georgia Wolves +28.5');
  assert.equal(fallback.Spread.detail,'4.5 pt edge');
  assert.deepEqual(Object.keys(fallback.Spread).sort(),['detail','selection','sourceUrl']);
  const rolling=pair.map(r=>({...r,'Snapshot Status':'LIVE','Frozen At':''}));
  assert.equal(ncaamLineFallbackView(inProgress,[],rolling,tip+60_000,forecast,true).Spread.selection,fallback.Spread.selection);
  assert.equal(ncaamLineFallbackView(saved,[],rolling,tip-60_000,forecast,true).Spread.selection,fallback.Spread.selection);
  assert.deepEqual(ncaamLineFallbackView(inProgress,[],rolling.map(r=>({...r,'Updated At':tipoff})),tip+60_000,forecast,true),{});
  const React=require('react'), {renderToStaticMarkup}=require('react-dom/server');
  const Matchup=require('../app/NcaamMobileMatchup.tsx').default;
  const rendered=renderToStaticMarkup(React.createElement(Matchup,
    {game:inProgress,primary:{state:'Unavailable',away:game.away,home:game.home,grade:null},fallback,teamScore:{away:68.9,home:90.2}}));
  assert.match(rendered,/In progress/);
  assert.match(rendered,/West Georgia Wolves \+28\.5/);
  assert.doesNotMatch(rendered,/Graded Play|Model 1:|Model 2:|Spread money:/);
  for (const bad of [pair.slice(0,1), [...pair,pair[0]], [pair[0],{...pair[1],Line:'-27.5'}],
      [pair[0],{...pair[1],'Away Team ID':'999'}], pair.map(r=>({...r,'Snapshot Status':'LIVE'})),
      pair.map(r=>({...r,'Updated At':tipoff,'Frozen At':tipoff}))]) {
    assert.deepEqual(ncaamLineFallbackView(inProgress,[],bad,tip+60_000,forecast,true),{});
  }
});

test('neutral-site role reversal retains the exact named pregame spread, not a new grade',()=>{
  const tip=Date.parse(tipoff), observed=new Date(tip-20*60_000).toISOString();
  const actual={...saved,'Neutral Site':'true',Status:'STATUS_IN_PROGRESS',
    'Away Team':game.home,'Home Team':game.away,'Away Team ID':game.homeId,'Home Team ID':game.awayId};
  const pair=[row('Spread',game.away,'3.5'),row('Spread',game.home,'-3.5')].map(r=>({...r,
    'Updated At':observed,'Frozen At':observed,'Snapshot Status':'FINAL_PREGAME',
    'Source URL':'https://www.scoresandodds.com/ncaab/consensus-picks?date=2026-12-16'}));
  const fallback=ncaamLineFallbackView(actual,[],pair,tip+60_000,forecast,true);
  assert.equal(fallback.Spread.selection,'Georgia Bulldogs -3.5');
  assert.equal(fallback.Spread.detail,'Market line only');
  const board=parseNcaamScoreboardLines(html(),[game],[],now,now);
  assert.equal(ncaamLineFallbackView(actual,board,[],tip+60_000,forecast,true).Spread.selection,'Georgia Bulldogs -29.5');
  assert.deepEqual(ncaamLineFallbackView({...actual,'Neutral Site':'false'},board,pair,tip+60_000,forecast,true),{});
  for(const bad of [[pair[0],{...pair[1],'Home Team ID':'999'}],pair.map(x=>({...x,'Updated At':tipoff,'Frozen At':tipoff}))])
    assert.deepEqual(ncaamLineFallbackView(actual,[],bad,tip+60_000,forecast,true),{});
});

test('saved exact ESPN forecast supplies missing spread line without splits or a grade',()=>{
  const f={...forecast,away_id:game.awayId,home_id:game.homeId,
    market:{source:'ESPN',source_url:'https://www.espn.com/mens-college-basketball/game/_/gameId/'+game.gameId,
      home_spread:-29.5,as_of:new Date(now-120000).toISOString()}};
  const fallback=ncaamLineFallbackView(saved,[],[],now,f,true);
  assert.equal(fallback.Spread.selection,'West Georgia Wolves +29.5');
  assert.equal(fallback.Spread.detail,'5.5 pt edge');
  assert.equal(ncaamLineFallbackView(saved,[],[],now,{...f,home_id:'wrong'},true).Spread,undefined);
  assert.equal(ncaamLineFallbackView(saved,[],[],now,{...f,market:{...f.market,as_of:tipoff}},true).Spread,undefined);
});
