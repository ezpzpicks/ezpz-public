const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require('typescript'),React=require('react'),{renderToStaticMarkup:render}=require('react-dom/server');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const policy=require('../lib/marketProjectionPolicy.ts');
const root=path.resolve(__dirname,'..'),empty=()=>null;
function component(file,append='',injected={}){
 const api={},overrides={
  'next/dynamic':{default:()=>empty},'./TeamLogoName':{MatchupWithLogos:p=>p.game,SelectionWithTeamLogo:p=>p.selection,TeamLogoName:p=>p.team},
  './NbaEzpzPicks':{default:empty},'./NbaGameLineups':{default:empty,NbaLineupProvider:p=>p.children},'./NcaamModelDetails':{default:empty},
  './NcaamMatchupGrade':{default:empty},'./NcaamSpreadGrade':{default:empty},'./FootballModelFormBadges':{default:empty},'./NcaafModelDetails':{default:empty}, ...injected,
 };
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8')+append,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,
  {exports:api,Date,Intl,console,require:n=>overrides[n]||(n.startsWith('.')?(()=>{const p=path.resolve(path.dirname(path.join(root,file)),n);return fs.existsSync(p+'.tsx')?component(path.relative(root,p+'.tsx')):require(p+'.ts');})():require(n))});
 return api;
}
const Nba=component('app/NbaBoard.tsx','\nexports.testCard=ForecastCard;').testCard;
const Ncaaf=component('app/NcaafModelBoard.tsx').default;
const Mlb=component('app/MlbSlateCard.tsx');
function tracking(sport){return {policy:policy.MARKET_PROJECTION_POLICY,sport,profile:'balanced',status:'applied',spread_adjustment:2,total_adjustment:-4};}
function row(sport,tracked=true){return {Date:'2035-11-23','Game ID':'one',Game:'Away @ Home','Game Time':'2035-11-23T20:00:00Z','Away Team':'Away','Home Team':'Home',
 'Spread Probability':'0.95','Total Probability':'0.94','Projected Away':'17','Projected Home':'29','Projected Margin':'12','Projected Total':'46','Spread Pick':'Home -10','Total Pick':'Under 50','Market Home Spread':'-10','Market Total':'50','Spread Edge':'2','Total Edge':'4',
 ...(tracked?{'Market Tracking JSON':JSON.stringify(tracking(sport)),'Market Tracking Grade Status':'ungraded','Spread Grade':'Ungraded','Total Grade':'Ungraded'}:{'Spread Grade':'Research','Total Grade':'Research'})};}
test('NBA forecast card shows only the selected spread side with its market line and adjustment',()=>{
 const forecast={gameId:'one',modelVersion:policy.trackingModelVersion('NBA'),lockedAt:'2035-11-23T18:00:00Z',tipoff:'2035-11-23T20:00:00Z',phase:'early',away_team:'Away',home_team:'Home',away_score:97,home_score:109,total:206,fair_home_spread:-12,market:{home_spread:-10,total:210},spread_pick:'Home -10',home_spread_edge:2,spread_grade:'Ungraded',total_grade:'Ungraded',grading_status:'awaiting_market_tracking_grades',market_tracking:tracking('NBA')};
 const html=render(React.createElement(Nba,{sport:'NBA',forecast}));
 assert.match(html,/Home strength increased by 2\.0/);assert.doesNotMatch(html,/Away strength/);assert.match(html,/total decreased by 4\.0/);
 assert.match(html,/Home score decreased by 1\.0/);assert.match(html,/Away score decreased by 3\.0/);assert.match(html,/>Ungraded</);
 const {parseHTML}=require('linkedom'),spread=parseHTML(html).document.querySelector('[aria-label="Spread forecast"]');
 assert.deepEqual([...spread.querySelectorAll('dt')].map(el=>el.textContent),['Model spread','Market spread','Edge']);
 assert.equal(spread.querySelectorAll('dd')[0].childNodes[0].textContent,'-12');assert.equal(spread.querySelectorAll('dd')[1].textContent,'-10');
 const away=render(React.createElement(Nba,{sport:'NBA',forecast:{...forecast,fair_home_spread:-8,spread_pick:'Away +10',home_spread_edge:-2}}));
 const awaySpread=parseHTML(away).document.querySelector('[aria-label="Spread forecast"]');
 assert.equal(awaySpread.querySelectorAll('dd')[0].childNodes[0].textContent,'+8');assert.equal(awaySpread.querySelectorAll('dd')[1].textContent,'+10');
 assert.match(awaySpread.innerHTML,/Away strength decreased by 2\.0/);assert.doesNotMatch(awaySpread.innerHTML,/Home strength/);
 assert.equal(parseHTML(away).document.querySelector('[aria-label="Total forecast"]').outerHTML,parseHTML(html).document.querySelector('[aria-label="Total forecast"]').outerHTML);
});
test('NCAAF full slate uses the compact arrows and suppresses inherited probabilities',()=>{
 const sport='NCAAF';
 const r={...row(sport),...(sport==="NCAAF"?{Date:"2026-12-15"}:{})},html=render(React.createElement(Ncaaf,{sport,fullSlate:true,rows:[r],groups:[]}));
 assert.match(html,/Home strength increased by 2\.0/);assert.doesNotMatch(html,/Away strength/);assert.match(html,/total decreased by 4\.0/);
 assert.match(html,/Home score decreased by 1\.0/);assert.match(html,/Away score decreased by 3\.0/);assert.match(html,/Ungraded/);
 assert.doesNotMatch(html,/Model probability|95\.0%|94\.0%/);
 const {document}=require('linkedom').parseHTML(html),board=document.querySelector('.nbaBoard');
 assert.equal(board.children[0].textContent,`${sport} Projections`);assert.equal(board.children[1].tagName,'ARTICLE');
 assert.equal(board.querySelectorAll('.nbaMarketCard').length,2);
 const awayRow={...r,'Projected Margin':'-9','Market Home Spread':'7.5','Spread Pick':'Away -7.5','Spread Edge':'1.5'};
 const awayHtml=render(React.createElement(Ncaaf,{sport,fullSlate:true,rows:[awayRow],groups:[]}));
 const awaySpread=require('linkedom').parseHTML(awayHtml).document.querySelector('[aria-label="Spread forecast"]');
 assert.deepEqual([...awaySpread.querySelectorAll('dt')].map(el=>el.textContent),['Model spread','Market spread','Edge']);
 assert.equal(awaySpread.querySelectorAll('dd')[0].childNodes[0].textContent,'-9');assert.equal(awaySpread.querySelectorAll('dd')[1].textContent,'-7.5');
 assert.equal(awaySpread.querySelectorAll('dd')[2].textContent,'1.5 pts');assert.match(awaySpread.innerHTML,/Away strength decreased by 2\.0/);assert.doesNotMatch(awaySpread.innerHTML,/Home strength/);
 const older=row(sport,false),legacy=render(React.createElement(Ncaaf,{sport,fullSlate:true,rows:[older],groups:[]}));
 assert.doesNotMatch(legacy,/class="projectionAdjustment"/);
});

test('MLB uses the same always-visible cards and market panels without inventing team projections',()=>{
 const r={'Game ID':'dh-2','Game Label':'Away at Home','Away Team':'Away','Home Team':'Home','Total Runs Projection':'8.4'};
 const market=React.createElement(Mlb.MlbMarketPanel,{title:'Game Total',grade:'B TOTAL',isGreen:true,metrics:[{label:'Projection',value:'8.4'},{label:'Line',value:'8.5'}]},React.createElement('span',null,'Saved splits'));
 const html=render(React.createElement(Mlb.default,{row:r,time:'7:10 PM',modelBuilt:true,markets:market},React.createElement('div',{className:'pitcherGrid'},'Starter and bulk pitcher information')));
 const {document}=require('linkedom').parseHTML(html);
 assert.equal(document.querySelector('article.nbaCard').getAttribute('data-game-id'),'dh-2');
 assert.equal(document.querySelectorAll('details').length,0);assert.equal(document.querySelectorAll('.nbaMarketCard').length,1);
 assert.equal(document.querySelector('time').textContent,'7:10 PM ET');
 assert.match(html,/8.4/);assert.match(html,/8.5/);assert.match(html,/Saved splits/);assert.match(html,/Starter and bulk pitcher information/);
 assert.doesNotMatch(html,/Projected score/);
 const captured=render(React.createElement(Mlb.default,{row:{...r,'Away Runs Projection':'3.6','Home Runs Projection':'4.8'},time:'',modelBuilt:true,markets:market}));
 assert.match(captured,/Projected score/);assert.match(captured,/>3.6</);assert.match(captured,/>4.8</);
 const scheduled=render(React.createElement(Mlb.default,{row:r,time:'',modelBuilt:false,markets:null}));
 assert.match(scheduled,/No saved model forecast/);assert.match(scheduled,/Time unavailable/);
});

test('NFL Full Slate routes to Astra-only cards while Model Plays keeps expanding tiles',()=>{
 const Board=component('app/FootballGameTabs.tsx').default,r=row('NFL');
 const data={today:r.Date,slateToday:[r],bestPlays:[],footballWeeklyMarket:{games:[],splits:[]}};
 const html=render(React.createElement(Board,{sport:'NFL',tab:'Full Slate',data}));
 const {document}=require('linkedom').parseHTML(html);
 assert.equal(document.querySelectorAll('.nflAstra').length,1);
 assert.equal(document.querySelectorAll('.nbaCard').length,0);
 assert.equal(document.querySelectorAll('.fgtGame').length,0);
 assert.match(html,/Checking Astra pregame inputs/);
 assert.doesNotMatch(html,/Home -10|Under 50|Home strength increased/);
 const plays=render(React.createElement(Board,{sport:'NFL',tab:'Today’s Model Plays',data:{...data,bestPlays:[{game:r.Game,gameTime:r['Game Time'],role:'Player Prop',playType:'B Prop',play:'Player Over 50',playerName:'Player',propMarket:'Receiving Yards',propSide:'Over',propLine:50}]}}));
 assert.match(plays,/fgtModelGame/);assert.match(plays,/<details/);
});

test('NFL native market selections, projections and adjustments never leak without Astra',()=>{
 const r={...row('NFL'),Game:'Cincinnati Bengals @ Washington Commanders','Away Team':'Cincinnati Bengals','Home Team':'Washington Commanders',
  'Projected Margin':'-10.8','Market Home Spread':'6','Spread Pick':'CIN -6','Spread Edge':'4.8'};
 for(const selection of ['CIN -6','WSH +6']){
  const html=render(React.createElement(Ncaaf,{sport:'NFL',fullSlate:true,rows:[{...r,'Spread Pick':selection}],groups:[]}));
  const doc=require('linkedom').parseHTML(html).document;
  assert.ok(doc.querySelector('article.nflAstra'));
  assert.equal(doc.querySelector('[aria-label="Spread forecast"],[aria-label="Spread projection"]'),null);
  assert.deepEqual([...doc.querySelectorAll('.nflAstraScore strong')].map(el=>el.textContent),['—','—']);
  assert.doesNotMatch(html,/CIN -6|WSH \+6|10\.8|strength decreased|95\.0%|94\.0%/);
 }
});

test("NCAAF tiles badge only the matching eligible saved model play and its event receipt",()=>{
 const r={...row("NCAAF",false),Date:"2026-12-15","Spread Grade":"A Spread","Total Grade":"B Total"};
 const plays=["Spread","Total"].map(m=>({role:m,playType:r[m+" Grade"],play:r[m+" Pick"]}));
 const tracker=plays.map(p=>({Date:r.Date,"Game ID":r["Game ID"],"Bet Type":p.role,Selection:p.play,Grade:p.playType}));
 const props={sport:"NCAAF",fullSlate:true,today:r.Date,rows:[r],groups:[{game:r.Game,row:r,time:r["Game Time"],plays}],tracker};
 const badges=over=>[...require("linkedom").parseHTML(render(React.createElement(Ncaaf,{...props,...over}))).document.querySelectorAll(".projectionGradeBadge")].map(b=>b.title);
 assert.deepEqual(badges({}),["Model grade A","Model grade B"]);
 assert.deepEqual(badges({groups:[]}),[]);
 assert.deepEqual(badges({tracker:[{...tracker[0],"Game ID":"other"}]}),[]);
 assert.deepEqual(badges({tracker:[{...tracker[1],Selection:"Over 50"}]}),[]);
 assert.deepEqual(badges({boardStale:true}),[]);
});

test("NCAAM Projections displays matching spread receipts and keeps total grades hidden", (t) => {
 const Board=component('app/NbaBoard.tsx').default;
 const today='2035-11-23', tipoff=today+'T20:00:00Z', lockedAt=today+'T18:00:00Z';
 const now=Date.parse(today+'T18:40:00Z'), displayUntil=Date.parse(today+'T19:48:00Z');
 t.mock.method(Date,'now',()=>now);
 const game={'Game ID':'one',Date:today,'Game Time':tipoff,'Away Team':'Away','Home Team':'Home',Status:'STATUS_SCHEDULED',Completed:'FALSE'};
 const forecast={gameId:'one',modelVersion:'saved-model',lockedAt,tipoff,phase:'early',away_team:'Away',home_team:'Home',
  away_score:70,home_score:79,total:149,fair_home_spread:-9,market:{home_spread:-5.5,total:146},
  spread_pick:'Home -5.5',total_pick:'Over 146',home_spread_edge:3.5,total_edge:3};
 const checked={policy:'ncaam-public-same-line-flips-v2',gameId:'one',away:'Away',home:'Home',tipoff,lockedAt,
  quoteAt:lockedAt,expiresAt:now-1,displayUntil,
  markets:[{market:'Spread',grade:'A',line:-5.5,pick:'Home -5.5'},{market:'Total',grade:'B',line:146,pick:'Over 146'}]};
 const data={sport:'NCAAM',date:today,games:[game],forecasts:[forecast],splits:[],lastCheckedPendingGrades:[checked]};
 const badges=(over={})=>{
  const html=render(React.createElement(Board,{tab:'Full Slate',data:{...data,...over}}));
  const doc=require('linkedom').parseHTML(html).document;
  assert.ok(doc.querySelector('[aria-label="View NCAAM projections"]'));
  const total=doc.querySelector('[aria-label="Total forecast"]');
  assert.equal(total.querySelector('.nbaGrade, .projectionGradeBadge, [data-grade]'),null);
  assert.doesNotMatch(total.textContent,/grade|pending|awaiting update/i);
  assert.match(total.textContent,/3\.0 pts/);
  assert.doesNotMatch(doc.querySelector('.ncaamModelDetails summary')?.textContent || '',/Total [AB]/);
  const labels=selector=>[...doc.querySelectorAll(selector)].map(b=>b.title || b.textContent);
  const summary=labels('.astraSlateTile > .nflAstraMarkets .projectionGradeBadge');
  assert.deepEqual(summary,labels('.astraSlateTile > details .projectionGradeBadge'));
  assert.equal(doc.querySelector('[aria-label="Total projection"] .projectionGradeBadge'),null);
  return summary;
 };
 assert.deepEqual(badges(),['A · Awaiting update']);
 const rating={offense:110,defense:100,tempo:70};
 const withFactors={...forecast,away_rating:{team:'Away',...rating},home_rating:{team:'Home',...rating},
  matchup_total:{side:'Over',grade:'B'},total_grade:'B'};
 assert.deepEqual(badges({forecasts:[withFactors],publicHybridGrades:[checked]}),['Model grade A']);
 assert.deepEqual(badges({pendingAdjustedGrades:[{...checked,expiresAt:now+1}]}),['Pending model grade A']);
 const fresh={...checked,expiresAt:now+1,markets:[{...checked.markets[0],grade:'B'}]};
 assert.deepEqual(badges({pendingAdjustedGrades:[fresh]}),['Pending model grade B']);
 assert.deepEqual(badges({pendingAdjustedGrades:[fresh],pendingRefreshFailed:true}),['B · Awaiting update']);
 assert.deepEqual(badges({pendingAdjustedGrades:[{...fresh,expiresAt:now}]}),['B · Awaiting update']);
 assert.deepEqual(badges({pendingAdjustedGrades:[{...fresh,markets:[{...fresh.markets[0],line:-6,pick:'Home -6'}]}]}),[]);
 const newQuote={'Game ID':'one',Market:'Spread',Selection:'Home',Line:'-5.5','Updated At':today+'T18:30:00Z'};
 assert.deepEqual(badges({splits:[newQuote]}),['A · Awaiting update']);
 assert.deepEqual(badges({splits:[{...newQuote,Line:'-6'}]}),[]);
 assert.deepEqual(badges({forecasts:[{...forecast,total_pick:'Under 146'}]}),['A · Awaiting update']);
 assert.deepEqual(badges({forecasts:[{...forecast,market:{...forecast.market,home_spread:-6},spread_pick:'Home -6'}]}),[]);
 assert.deepEqual(badges({pendingAdjustedGrades:[fresh],publicHybridGrades:[{...checked,markets:[checked.markets[0]]}]}),['Model grade A']);
 assert.deepEqual(badges({publicHybridGrades:[{...checked,markets:[]}]}),[]);
 assert.deepEqual(badges({lastCheckedPendingGrades:[{...checked,displayUntil:now}]}),[]);
});

test('the Bucknell B is visibly restored on both dated tabs and yields to a timely grade',t=>{
 const Board=component('app/NbaBoard.tsx').default;
 const {game,quotes,forecast}=require('./fixtures/ncaam-bucknell-frozen-market.json');
 const {ncaamRestoredHybridGrades}=require('../lib/ncaamRestoredHybridGrades.ts');
 const now=Date.parse(game['Game Time'])+1;
 t.mock.method(Date,'now',()=>now);
 const staleScore={...game,Status:'STATUS_FINAL',Completed:'TRUE','Away Score':'61','Home Score':'72'};
 const restored=ncaamRestoredHybridGrades(game.Date,[staleScore],quotes,[forecast],[],now);
 const data={sport:'NCAAM',date:game.Date,games:[staleScore],splits:quotes,forecasts:[forecast],restoredHybridGrades:restored};
 const show=(tab,over={})=>require('linkedom').parseHTML(render(React.createElement(Board,{tab,data:{...data,...over}}))).document;
 const projected=show('Full Slate');
 assert.equal(projected.querySelector('[aria-label="Spread forecast"] [data-restored-after-tip]').textContent,'B · Restored after tip');
 assert.equal(projected.querySelector('[aria-label="Total forecast"] .projectionGradeBadge'),null);
 const graded=show('Today’s Model Plays');
 assert.match(graded.querySelector('article .nbaMeta').textContent,/Restored after tip/);
 assert.equal(graded.querySelector('[aria-label="Spread grade"] .nbaGrade').textContent,'Model grade B');
 assert.equal(graded.querySelector('[aria-label="Spread grade"] .nbaSelection').textContent,'Bucknell Bison +4.5');
 assert.equal(graded.querySelector('[aria-label="Total grade"]'),null);
 const {restoredAfterTip,evidence,...ordinary}=restored[0];
 const over={publicHybridGrades:[{...ordinary,policy:'ncaam-public-same-line-flips-v2',publishedAt:'2026-12-08T22:45:33Z'}]};
 assert.equal(show('Full Slate',over).querySelector('[data-restored-after-tip]'),null);
 assert.equal(show('Full Slate',over).querySelector('.projectionGradeBadge').title,'Model grade B');
 const deduped=show('Today’s Model Plays',over);
 assert.equal(deduped.querySelectorAll(`article[data-game-id="${game['Game ID']}"]`).length,1);
 assert.doesNotMatch(deduped.querySelector('article .nbaMeta').textContent,/Restored after tip/);
 assert.equal(show('Today’s Model Plays',{date:'2026-12-09'}).querySelector('article'),null);
});

test('NCAAF progressive cards use the pinned line on both tabs and hide invalid or duplicate grades',()=>{
 const row=require('./fixtures/ncaaf-progressive-example.json');
 const show=(rows,fullSlate)=>render(React.createElement(Ncaaf,{sport:'NCAAF',fullSlate,rows,groups:[],today:row.Date}));
 const slate=show([row],true),grades=show([row],false);
 for(const markup of [slate,grades]){
  const dom=require('linkedom').parseHTML(markup).document;
  assert.equal(dom.querySelector('[aria-label="Spread projection"] strong').textContent,'Home -6.5');
  const prob=JSON.parse(row['Market Tracking JSON']).progressive.probability;
  assert.equal(dom.querySelector('[aria-label="Spread projection"] span[style="display:block"]').textContent,
    `Cover Probability: ${(100*prob).toFixed(1)}%`);
  assert.equal(dom.querySelector('[aria-label="Total projection"] span[style="display:block"]'),null);
  assert.match(markup,/>Graded Play</);assert.match(markup,/data-primary="true"/);
  assert.doesNotMatch(markup,/Paper B|A Spread|B Spread|Primary/);
 }
 assert.match(slate,/Total projection/);assert.doesNotMatch(grades,/Total projection/);
 for (const input of [[row,row],[{...row,'Game ID':'fake'}],[{...row,'Spread Pick':'Away +6.5'}],[{...row,Status:'POSTPONED'}]]) {
  assert.doesNotMatch(show(input,false),/>Graded Play</);
  assert.doesNotMatch(show(input,true),/>Graded Play</);
 }
 if(process.env.NCAAF_UI_SMOKE)fs.writeFileSync(process.env.NCAAF_UI_SMOKE,slate+grades);
});

test('NCAAF progressive validation accepts a known team alias but still requires the selected side and exact line',()=>{
 const fixture=require('./fixtures/ncaaf-progressive-example.json');
 const tracking=JSON.parse(fixture['Market Tracking JSON']);
 const key=tracking.baseline_forecast_record_id.split('|');
 key[2]='texas'; key[3]='boise state';
 tracking.baseline_forecast_record_id=key.join('|');
 const row={...fixture,Game:'Texas @ Boise St','Away Team':'Texas','Home Team':'Boise St',
   'Spread Pick':'Boise State -6.5','Market Tracking JSON':JSON.stringify(tracking)};
 const show=(r,fullSlate)=>render(React.createElement(Ncaaf,{sport:'NCAAF',fullSlate,rows:[r],groups:[],today:r.Date}));
 const slate=show(row,true);
 assert.match(slate,/Boise State -6\.5/);
 assert.match(slate,/Cover Probability/);
 assert.match(slate,/Total projection/);
 assert.doesNotMatch(slate,/No saved model forecast/);
 assert.match(show(row,false),/>Graded Play</);
 for(const pick of ['Texas -6.5','Boise State -7.5','Boise State +6.5','Boise State -6.50']){
   const invalid={...row,'Spread Pick':pick};
   assert.doesNotMatch(show(invalid,true),/Cover Probability|>Graded Play</);
   assert.doesNotMatch(show(invalid,false),/>Graded Play</);
 }
});

test("NCAAF forward fallback is market-only; mixed slates never surface legacy projections or grades",()=>{
 const fresh=require("./fixtures/ncaaf-progressive-example.json");
 const legacy={...row("NCAAF",false),Date:fresh.Date,"Game ID":"legacy-test","Spread Grade":"A Spread","Total Grade":"B Total"};
 const plays=["Spread","Total"].map(m=>({role:m,playType:legacy[m+" Grade"],play:legacy[m+" Pick"]}));
 const tracker=plays.map(p=>({Date:legacy.Date,"Game ID":legacy["Game ID"],"Bet Type":p.role,Selection:p.play,Grade:p.playType}));
 const view=(rows, fullSlate, dated=legacy)=>require("linkedom").parseHTML(render(React.createElement(Ncaaf,{
   sport:"NCAAF",fullSlate,rows,today:dated.Date,tracker:tracker.map(t=>({...t,Date:dated.Date})),
   groups:[{game:dated.Game,row:dated,time:dated["Game Time"],plays}]
 }))).document;
 const grading=view([legacy],false);
 assert.match(grading.querySelector(".nbaBoard").textContent,/No locked NCAAF grades/);
 assert.equal(grading.querySelector("article"),null);
 const fallback=view([legacy],true);
 assert.ok(fallback.querySelector('[aria-label="Total projection"]'));
 assert.match(fallback.querySelector('[aria-label="Total projection"]').textContent,/O\/U 50.*Last saved market line/);
 assert.match(fallback.querySelector(".nbaBoard").textContent,/Waiting for verified NCAAF inputs/);
 assert.doesNotMatch(fallback.querySelector(".nbaBoard").textContent,/17\.0|29\.0|Under 50|pt edge/);
 assert.equal(fallback.querySelector(".nbaGrade,.projectionGradeBadge"),null);
 const mixed=view([legacy,fresh],false);
 assert.equal(mixed.querySelectorAll("article").length,1);
 assert.match(mixed.querySelector(".nbaBoard").textContent,/Graded Play/);
 assert.match(mixed.querySelector(".nbaBoard").textContent,/Cover Probability/);
 assert.doesNotMatch(mixed.querySelector(".nbaBoard").textContent,/Under 50|Paper B|Grade B/);
 const archive={...legacy,Date:"2026-12-15"};
 assert.match(view([archive],false,archive).querySelector(".nbaBoard").textContent,/Under 50/);
});

test('NCAAF ordinary backup renders market lines only on prospective slates and cannot create projections or grades',t=>{
 const fixture=require('./fixtures/ncaaf-progressive-example.json');
 const tip=Date.parse(fixture.Date+'T20:00:00Z'), now=tip-25*60000;
 t.mock.method(Date,'now',()=>now);
 const base={...row('NCAAF',false),Date:fixture.Date,Status:'STATUS_SCHEDULED',Completed:'FALSE','Time Valid':'TRUE',
   'Source Game Time':new Date(tip).toISOString(),'Game Time':new Date(tip).toISOString()};
 const quote={id:base['Game ID'],date:base.Date,tip,observed:now-60000,away:'Away',home:'Home',spread:-4,providerId:'ordinary'};
 const Board=component('app/NcaafModelBoard.tsx','',{'./useNcaafScoreboardLines':{useNcaafScoreboardLines:()=>[quote]}}).default;
 const renderBoard=(r,fullSlate)=>require('linkedom').parseHTML(render(React.createElement(Board,
   {sport:'NCAAF',fullSlate,rows:[r],groups:[],today:r.Date}))).document;
 const projected=renderBoard(base,true);
 assert.match(projected.querySelector('[aria-label="Spread projection"]').textContent,/Home -4.*Market line only/i);
 assert.match(projected.querySelector('[aria-label="Total projection"]').textContent,/O\/U 50.*Last saved market line/);
 assert.doesNotMatch(projected.querySelector(".nbaBoard").textContent,/17\.0|29\.0|Under 50|pt edge/);
 assert.equal(projected.querySelector('.nbaGrade,.projectionGradeBadge'),null);
 assert.doesNotMatch(projected.querySelector('.nbaBoard').textContent,/ScoresAndOdds|Cover Probability/);
 assert.equal(renderBoard(base,false).querySelector('article'),null);
 const invalid={...base,'Model Version':fixture['Model Version'],'Market Tracking JSON':'{}','Spread Pick':'Invented -13'};
 const safe=renderBoard(invalid,true);
 assert.match(safe.querySelector('[aria-label="Spread projection"]').textContent,/Home -4/);
 assert.doesNotMatch(safe.querySelector('.nbaBoard').textContent,/Invented|pt edge|Cover Probability/);
});

test('NCAAF dual projections show the two same-side probabilities and line-based total without a totals grade',()=>{
 const row={...require('./fixtures/ncaaf-progressive-example.json')};
 const combo=require('../lib/ncaafCombined.ts'), c=JSON.parse(row['Market Tracking JSON']);
 const p=c.progressive,line=Number(row['Market Total']);
 p.confirmation={policy:combo.NCAAF_COMBINED,hash:combo.NCAAF_COMBINED_HASH,homeCover:.57};
 const total=line;
 p.lineTotal={policy:combo.NCAAF_COMBINED_TOTAL,hash:combo.NCAAF_COMBINED_TOTAL_HASH,overProbability:.5,line,projection:total};
 c.total_adjustment=total-c.baseline_total;c.market_models.total={...c.market_models.total,projection:total,adjustment:c.total_adjustment};
 c.paper_grades.Total=null;row['Projected Total']=String(total);row['Total Edge']='0';row['Total Pick']='No total edge';
 row['Projected Home']=String((total+p.margin)/2);row['Projected Away']=String((total-p.margin)/2);
 const show=(fullSlate)=>render(React.createElement(Ncaaf,{sport:'NCAAF',fullSlate,rows:[{...row,'Market Tracking JSON':JSON.stringify(c)}],groups:[],today:row.Date}));
 assert.match(show(true),/Model 1: 61\.6%/);
 assert.match(show(true),/Model 2: 57\.0%/);
 assert.doesNotMatch(show(true),/Projected total:/);
 assert.match(show(true),/Line-based total/);
 assert.match(show(true),/Independent drive total/);
 assert.equal((show(true).match(/Graded Play</g)||[]).length,1);
 assert.doesNotMatch(show(false),/Total projection/);
 p.confirmation.homeCover=.48;p.status='ungraded';
 assert.match(show(true),/Model 2: 48\.0%/);
 assert.doesNotMatch(show(true),/>Graded Play</);
 assert.doesNotMatch(show(false),/>Graded Play</);
});

test('NCAAF total-only lock appears in Graded Plays without showing an ungraded spread',()=>{
 const row={...require('./fixtures/ncaaf-progressive-example.json')};
 const combo=require('../lib/ncaafCombined.ts'), c=JSON.parse(row['Market Tracking JSON']);
 const p=c.progressive,line=Number(row['Market Total']);
 const fixed=combo.parseCombinedModel(JSON.stringify({intercept:.4,terms:Object.fromEntries(combo.NCAAF_COMBINED_FEATURES.map(k=>[k,[0,1,0]]))}));
 p.confirmation={policy:combo.NCAAF_COMBINED,hash:combo.NCAAF_COMBINED_HASH,homeCover:.49};
 p.status='ungraded';p.lineTotal=combo.totalProjectionReceipt(Object.fromEntries(combo.NCAAF_COMBINED_FEATURES.map(k=>[k,0])),line,fixed);
 const {projection:total}=p.lineTotal, tip=Number(c.baseline_forecast_record_id.split('|')[4]), locked=Date.parse(c.published_at), observed=Date.parse(c.decision_as_of);
 p.totalGrade=combo.dualTotalReceipt(p.lineTotal,.57,c.paper_prices.Total,true,tip,observed,locked);
 c.total_adjustment=total-c.baseline_total;c.market_models.total={...c.market_models.total,projection:total,adjustment:c.total_adjustment};
 c.paper_grades.Total=null;row['Projected Total']=String(total);row['Total Edge']=String(total-line);
 row['Total Pick']='Over '+line;row['Total Odds']=p.totalGrade.odds==null?'':String(p.totalGrade.odds);
 row['Projected Home']=String((total+p.margin)/2);row['Projected Away']=String((total-p.margin)/2);
 const show=(fullSlate)=>require('linkedom').parseHTML(render(React.createElement(Ncaaf,{sport:'NCAAF',fullSlate,
  rows:[{...row,'Market Tracking JSON':JSON.stringify(c)}],groups:[],today:row.Date}))).document;
 assert.equal(p.totalGrade.status,'locked');
 const full=show(true), graded=show(false);
 assert(full.querySelector('[aria-label="Spread projection"]'));
 assert.match(full.querySelector('[aria-label="Total projection"]').textContent,/Graded Play.*Model 1: 59\.9%.*Model 2: 57\.0%/);
 const metadata = (label) => full.querySelector(`[aria-label="${label} projection"] > strong + div`);
 for(const market of ['Spread','Total']){
  assert(metadata(market).classList.contains('ncaafAstraMarketMetrics'));
  const lines=[...metadata(market).children].map(el=>[el.tagName,el.getAttribute('style'),el.textContent.split(':')[0]]);
  assert.deepEqual(lines,[['SPAN','display:block','Model 1'],['SPAN','display:block','Model 2']]);
 }
 assert.doesNotMatch(full.querySelector('[aria-label="Total projection"]').textContent,/Projected total/i);
 assert.match(full.querySelector('details').textContent,/Line-based total/);
 assert.match(graded.querySelector('[aria-label="Total projection"]').textContent,/Graded Play/);
 assert(!graded.querySelector('[aria-label="Spread projection"]'));
 const odds = p.totalGrade.odds;
 p.totalGrade.odds=odds===-112?-111:-112;
 assert(!show(false).querySelector('[aria-label="Total projection"]'),'a mismatched price receipt cannot display a grade');
});

test("NBA late recovered spread and total stay visible in both live and completed projections",t=>{
 const Board=component('app/NbaBoard.tsx').default;
 const {NBA_ROLLING_VERSION}=require('../lib/nbaPaperGrades.ts');
 const date='2026-12-31', tipoff='2027-01-01T02:00:00Z', lockedAt='2027-01-01T01:15:00Z';
 const now=Date.parse(tipoff)+600000; t.mock.method(Date,'now',()=>now);
 const game={Date:date,'Game ID':'401910234','Game Time':tipoff,'Away Team':'New York Knicks','Home Team':'Phoenix Suns',
  'Away Team ID':'18','Home Team ID':'21',Status:'STATUS_IN_PROGRESS',Completed:'FALSE'};
 const forecast={gameId:game['Game ID'],modelVersion:NBA_ROLLING_VERSION,recordId:'a'.repeat(64),lockedAt,tipoff,phase:'pregame',
  away_team:game['Away Team'],home_team:game['Home Team'],away_score:109,home_score:113,total:222,fair_home_spread:-4,
  market:{home_spread:-1.5,total:218,source:'ScoresAndOdds',as_of:'2027-01-01T01:50:00Z'},
  spread_pick:'Phoenix Suns -1.5',total_pick:'Over 218',home_spread_edge:2.5,total_edge:4,
  spread_grade:'Ungraded',total_grade:'Ungraded',rollingFinal:true};
 const receipt={date,gameId:forecast.gameId,away:forecast.away_team,home:forecast.home_team,awayId:'18',homeId:'21',tipoff,lockedAt,
  recordId:forecast.recordId,quoteAt:forecast.market.as_of,publishedAt:'2027-01-01T02:02:00Z',recoveredPregame:true,
  markets:[{market:'Spread',grade:'Primary',line:-1.5,pick:forecast.spread_pick},{market:'Total',grade:'A',line:218,pick:forecast.total_pick}]};
 function display(g,c=receipt) {
  const html=render(React.createElement(Board,{tab:'Full Slate',data:{sport:'NBA',date,games:[g],forecasts:[forecast],splits:[],publicTrialGrades:[c]}}));
  return require('linkedom').parseHTML(html).document;
 }
 for(const g of [game,{...game,Status:'STATUS_FINAL',Completed:'TRUE','Away Score':'105','Home Score':'114'}]) {
  const doc=display(g);
  assert.match(doc.querySelector('[aria-label="Spread projection"]').textContent,/Phoenix Suns -1\.5/);
  assert.match(doc.querySelector('[aria-label="Total projection"]').textContent,/Over 218/);
  assert.equal(doc.querySelectorAll('.nflAstraMarkets .projectionGradeBadge').length,2);
  const wrong=display(g,{...receipt,recordId:'b'.repeat(64)});
  assert.equal(wrong.querySelectorAll('.nflAstraMarkets .projectionGradeBadge').length,0);
 }
});
