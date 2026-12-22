const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const ts=require('typescript'),React=require('react'),{renderToStaticMarkup:render}=require('react-dom/server');
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file);
const {ncaamProjectionAdjustments:adjustments}=require('../lib/ncaamProjectionAdjustments.ts');
const {NCAAM_MARKET_TRACKING_MODEL:modelVersion}=require('../lib/ncaamMarketTrackingPolicy.ts');
const {ncaamModelFor}=require('../lib/ncaamTrendLeaderboard.ts');
const forecast=(spread=2,total=-4)=>({gameId:'one',modelVersion,lockedAt:'2026-11-23T13:30:00Z',tipoff:'2026-11-23T16:00:00Z',
 phase:'pregame',away_team:'Away',home_team:'Home',away_score:67,home_score:79,total:146,fair_home_spread:-12,
 spread_grade:'Ungraded',total_grade:'Ungraded',spread_pick:'Home -10',total_pick:'Under 150',home_spread_edge:2,total_edge:-4,
 market:{home_spread:-10,total:150,source:'ScoresAndOdds',as_of:'2026-11-23T14:30:00Z'},
 market_tracking:{status:'applied',spread_adjustment:spread,total_adjustment:total}});

function loadUi(file) {
 const api={},empty=()=>null;
 const imports={'next/dynamic':()=>empty,'./TeamLogoName':{MatchupWithLogos:p=>p.game,TeamLogoName:p=>p.team,NcaamSpreadLabel:p=>p.selection},
  './NbaEzpzPicks':{__esModule:true,default:empty},'./NbaGameLineups':{__esModule:true,default:empty,NbaLineupProvider:p=>p.children},
  './NcaamModelDetails':{__esModule:true,default:empty},'./NcaamMatchupGrade':{__esModule:true,default:empty},'./NcaamSpreadGrade':{__esModule:true,default:empty}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,
  target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,{exports:api,Date,Intl,console,
  require:name=>imports[name] || (name.startsWith('.') ? (()=>{const target=path.resolve(path.dirname(file),name);
   return fs.existsSync(target+'.tsx')?loadUi(target+'.tsx'):require(target+'.ts');})() : require(name))});
 return api;
}
const Arrow=loadUi(path.resolve(__dirname,'../app/ProjectionAdjustment.tsx')).default;
const Board=loadUi(path.resolve(__dirname,'../app/NbaBoard.tsx')).default;
const slate=(f,sport='NCAAM')=>render(React.createElement(Board,{tab:'Full Slate',data:{sport,date:'2026-11-23',availableDates:[],
 games:[{'Game ID':'one','Game Time':f.tipoff,'Away Team':'Away','Home Team':'Home',Status:'STATUS_SCHEDULED'}],forecasts:[f],splits:[]}}));

test('spread arrows mirror team strength while score arrows account for the total change',()=>{
 const a=adjustments(forecast());
 assert.deepEqual(a,{homeSpread:2,awaySpread:-2,total:-4,homeScore:-1,awayScore:-3});
 assert.equal(a.homeScore+a.awayScore,a.total);
 assert.equal(a.homeScore-a.awayScore,a.homeSpread);
 const reversed=adjustments(forecast(-4,6));
 assert.equal(reversed.homeSpread,-4);assert.equal(reversed.awaySpread,4);
 assert.equal(reversed.homeScore,1);assert.equal(reversed.awayScore,5);
});
test('legacy, waiting and invalid tracking inputs do not acquire adjustment arrows',()=>{
 for(const f of [undefined,{}, {...forecast(),modelVersion:'ncaam-v0.16'},
  {...forecast(),market_tracking:{status:'waiting_for_history',spread_adjustment:2,total_adjustment:4}},
  forecast(NaN,2),forecast(2,Infinity),forecast(null,2)])assert.equal(adjustments(f),null);
});
test('compact arrows render direction, points and an accessible baseline explanation',()=>{
 const up=render(React.createElement(Arrow,{points:2,label:'Home strength'}));
 assert.match(up,/data-direction="up"/);assert.match(up,/↑ 2\.0 pts/);
 assert.match(up,/Home strength increased by 2\.0 points from baseline/);
 const down=render(React.createElement(Arrow,{points:-1.25}));
 assert.match(down,/data-direction="down"/);assert.match(down,/↓ 1\.3 pts/);
 for(const points of [undefined,null,NaN,Infinity,0,-0,0.049,-0.049])assert.equal(render(React.createElement(Arrow,{points})), '');
});
test('NCAAM slate retains projection, selected side, line and edge without betting changes',()=>{
 const markup=slate(forecast());
 assert.match(markup,/Model spread/);
 assert.doesNotMatch(markup,/Model home spread|Model away spread|Market home spread|Away strength/);
 assert.doesNotMatch(markup,/projectionAdjustment|strength increased|score decreased|market adjustment/i);
 const away=slate({...forecast(-2,-2),fair_home_spread:9,home_spread_edge:-1.5,spread_pick:'Away -7.5',market:{...forecast().market,home_spread:7.5}});
 const spread=require('linkedom').parseHTML(away).document.querySelector('[aria-label="Spread forecast"]');
 assert.equal(spread.querySelectorAll('dd')[0].childNodes[0].textContent,'-9');assert.equal(spread.querySelectorAll('dd')[1].textContent,'-7.5');
 assert.equal(spread.querySelectorAll('dd')[2].textContent,'1.5 pts');assert.doesNotMatch(spread.innerHTML,/projectionAdjustment/);
 const homeDog=slate({...forecast(),fair_home_spread:1.5,spread_pick:'Home +3',market:{...forecast().market,home_spread:3}});
 const dogSpread=require('linkedom').parseHTML(homeDog).document.querySelector('[aria-label="Spread forecast"]');
 assert.equal(dogSpread.querySelectorAll('dd')[0].childNodes[0].textContent,'+1.5');assert.equal(dogSpread.querySelectorAll('dd')[1].textContent,'+3');
 assert.doesNotMatch(dogSpread.innerHTML,/projectionAdjustment/);
 assert.doesNotMatch(slate({...forecast(),modelVersion:'legacy'}),/class="projectionAdjustment"/);
 assert.doesNotMatch(slate(forecast(),'NBA'),/class="projectionAdjustment"/);
 assert.doesNotMatch(slate(forecast(0,0)),/class="projectionAdjustment"/);
});
test('both spread sides and both total choices retain the correct adjustment in model context',()=>{
 const f=forecast(),asOf=Date.parse(f.lockedAt)+1000;
 for(const [market,side,selectionTeam,expected] of [['Spread','','Home',2],['Spread','','Away',-2],['Total','Over','',-4],['Total','Under','',-4]]) {
  const result=ncaamModelFor({market,side,selectionTeam,awayTeam:'Away',homeTeam:'Home',gameTime:f.tipoff,line:market==='Spread'?-10:150},[f],asOf);
  assert.equal(result.context.projectionAdjustment,expected);
  assert.equal(result.active,false);assert.equal(result.context.grade,'Ungraded');
 }
});

const { ncaamReversedTotalView } = require('../lib/ncaamTotalDisplay.ts');
const nov25 = overrides => ({...forecast(),tipoff:'2026-11-25T05:00:00Z',total:146,
 market_tracking:{...forecast().market_tracking,baseline_total:150},...overrides});
test('experimental total reverses and doubles the saved delta without changing spread or stored forecast',()=>{
 const f=nov25(),copy=JSON.stringify(f),v=ncaamReversedTotalView(f);
 assert.deepEqual(v,{total:158,edge:8,awayScore:73,homeScore:85,pick:'Over 150',
  adjustments:{homeSpread:2,awaySpread:-2,total:8,homeScore:5,awayScore:3}});
 assert.equal(v.homeScore-v.awayScore,12);
 assert.equal(JSON.stringify(f),copy);
 const positive=nov25({total:154,market_tracking:{...f.market_tracking,total_adjustment:4}});
 assert.equal(ncaamReversedTotalView(positive).pick,'Under 150');
 const zero=nov25({total:150,market_tracking:{...f.market_tracking,total_adjustment:0}});
 assert.equal(ncaamReversedTotalView(zero).pick,'No total edge');
});
test('excludes prior Eastern date, missing or inconsistent data and invalid scores',()=>{
 const f=nov25();
 for (const row of [nov25({tipoff:'2026-11-25T04:59:59.999Z'}),nov25({modelVersion:'legacy'}),
  nov25({total:147}),nov25({market:null}),nov25({tipoff:'bad'}),nov25({fair_home_spread:-160}),
  nov25({market_tracking:{...f.market_tracking,status:'waiting_for_history'}})]) assert.equal(ncaamReversedTotalView(row),null);
});
test('Projections shows the reversed total and saved spread without arrows; NBA is unchanged',()=>{
 const f=nov25(), {parseHTML}=require('linkedom');
 const html=slate(f), {document}=parseHTML(html);
 const total=document.querySelector('[aria-label="Total forecast"]');
 assert.equal(total.querySelector('.nbaSelection').textContent,'Over 150');
 assert.doesNotMatch(total.textContent,/experimental|market adjustment/i);
 assert.match(total.querySelector('dd').textContent,/158\.0/);
 assert.doesNotMatch(html,/projectionAdjustment/);
 const spread=document.querySelector('[aria-label="Spread forecast"]');
 assert.equal(spread.outerHTML,parseHTML(slate(forecast())).document.querySelector('[aria-label="Spread forecast"]').outerHTML);
 assert.doesNotMatch(slate(f,'NBA'),/Experimental total/);
});
test('mobile and expanded canonical projections render the legacy bridge result without a second inversion',()=>{
 const legacy=nov25(), view=ncaamReversedTotalView(legacy);
 const current={...legacy,modelVersion:require('../lib/ncaamMarketTrackingPolicy.ts').NCAAM_REVERSED_TOTAL_MODEL,
  total:view.total,total_edge:view.edge,total_pick:view.pick,home_score:view.homeScore,away_score:view.awayScore,
  market_tracking:{...legacy.market_tracking,total_adjustment:view.adjustments.total}};
 assert.deepEqual(ncaamReversedTotalView(current),view);
 assert.equal(slate(current),slate(legacy));
});

test('November spread bridge turns a home lean into the away lean, keeps the total and bypasses canonical rows',()=>{
 const {ncaamSpreadDisplay}=require('../lib/ncaamTotalDisplay.ts');
 const {NCAAM_REVERSED_SPREAD_MODEL}=require('../lib/ncaamMarketTrackingPolicy.ts');
 const old=nov25();old.market_tracking={...old.market_tracking,baseline_margin:10};
 const json=JSON.stringify(old),v=ncaamSpreadDisplay(old),display=ncaamReversedTotalView(v);
 assert.equal(v.fair_home_spread,-6);assert.equal(v.spread_pick,'Away +10');assert.equal(v.home_spread_edge,-4);
 assert.equal(display.total,158);assert.equal(display.homeScore-display.awayScore,6);
 assert.equal(display.adjustments.awaySpread,4);assert.equal(JSON.stringify(old),json);
 assert.equal(ncaamSpreadDisplay({...old,tipoff:'2026-11-24T20:00:00Z'}).fair_home_spread,old.fair_home_spread);
 const canonical={...v,modelVersion:NCAAM_REVERSED_SPREAD_MODEL,total:158,total_edge:8,total_pick:'Over 150',
   away_score:display.awayScore,home_score:display.homeScore,market_tracking:{...v.market_tracking,total_adjustment:8}};
 assert.strictEqual(ncaamSpreadDisplay(canonical),canonical);
 assert.equal(slate(old),slate(canonical));
 assert.doesNotMatch(slate(old),/projectionAdjustment/);
});

test('v0.19 displays flipped 1x from the matching shadow and leaves the saved 2x row and total intact',()=>{
 const {ncaamSpreadDisplay}=require('../lib/ncaamTotalDisplay.ts');
 const f=nov25({modelVersion:require('../lib/ncaamMarketTrackingPolicy.ts').NCAAM_REVERSED_SPREAD_MODEL,
   fair_home_spread:-8,home_spread_edge:-2,spread_pick:'Away +10',home_score:77,away_score:69});
 f.market_tracking={...f.market_tracking,baseline_margin:14,spread_adjustment:-6,
   original_spread_shadow:{baseline:14,adjustment:3,projection:17,home_line:-10}};
 const game={'Game ID':'one','Game Time':f.tipoff,'Away Team':'Away','Home Team':'Home'};
 const before=JSON.stringify(f),v=ncaamSpreadDisplay(f,game);
 assert.equal(v.spread_pick,'Home -10');assert.equal(v.fair_home_spread,-11);assert.equal(v.home_spread_edge,1);
 assert.equal(v.home_score-v.away_score,11);assert.equal(v.home_score+v.away_score,f.total);
 assert.equal(v.market_tracking.spread_adjustment,-3);assert.equal(v.total_pick,f.total_pick);
 assert.doesNotMatch(slate(f),/projectionAdjustment/);assert.equal(JSON.stringify(f),before);
 for(const mismatch of [{'Game ID':'other'},{'Home Team':'Away'},{'Game Time':'bad'}])
   assert.strictEqual(ncaamSpreadDisplay(f,{...game,...mismatch}),f);
 for(const mismatch of [{home_line:10},{adjustment:1},{baseline:13},{projection:null}]) {
   const row={...f,market_tracking:{...f.market_tracking,original_spread_shadow:{...f.market_tracking.original_spread_shadow,...mismatch}}};
   assert.strictEqual(ncaamSpreadDisplay(row,game),row);
 }
});

test('normal 2x display reconciles each original shadow at the saved decision line and clock',()=>{
 const {ncaamNormalDisplay}=require('../lib/ncaamTotalDisplay.ts');
 const policy=require('../lib/ncaamMarketTrackingPolicy.ts'), tipoff='2026-11-26T17:00:00Z',lock='2026-11-26T16:40:00Z';
 const f=nov25({tipoff,lockedAt:lock,modelVersion:policy.NCAAM_REVERSED_SPREAD_MODEL,fair_home_spread:-8,
  market:{home_spread:-10,total:150,source:'ScoresAndOdds',as_of:lock}});
 Object.assign(f.market_tracking,{baseline_margin:14,baseline_forecast_record_id:'one|native',decision_as_of:lock,published_at:lock,
  baseline_captured_at:lock,source:'ScoresAndOdds',spread_adjustment:-6,spread_policy_effective_at:policy.NCAAM_REVERSED_SPREAD_FROM,
  total_policy_effective_at:policy.NCAAM_REVERSED_TOTAL_FROM,original_spread_shadow:{baseline:14,adjustment:3,projection:17,home_line:-10},
  original_total_shadow:{baseline:150,adjustment:2,projection:152,line:150}});
 const game={'Game ID':'one','Game Time':tipoff,'Away Team':'Away','Home Team':'Home'},before=JSON.stringify(f);
 const v=ncaamNormalDisplay(f,game).forecast;
 assert.deepEqual([v.fair_home_spread,v.spread_pick,v.home_spread_edge,v.total,v.total_pick,v.total_edge,v.away_score,v.home_score],[-20,'Home -10',10,154,'Over 150',4,67,87]);
 assert.equal(JSON.stringify(f),before);assert.doesNotMatch(slate(f),/market adjustment/i);
 f.market_tracking.original_total_shadow.line=149;assert.equal(ncaamNormalDisplay(f,game).forecast.total,146);
 f.market_tracking.published_at=tipoff;assert.equal(ncaamNormalDisplay(f,game).normalTotal,false);
});

test('Miami–Alabama ESPN last-saved quote uses the normal spread and total without granting a grade',()=>{
 const {ncaamNormalDisplay}=require('../lib/ncaamTotalDisplay.ts');
 const f=require('./fixtures/ncaam-miami-alabama-espn-display.json');
 const game={'Game ID':f.gameId,'Game Time':f.tipoff,'Away Team':f.away_team,'Home Team':f.home_team};
 const view=x=>ncaamNormalDisplay(x,game);
 const v=view(f).forecast;
 assert.equal(view(f).normalTotal,true);
 assert.equal(v.total,171.73654062851526);
 assert.equal(v.total_edge,v.total-168.5);
 assert.equal(v.market_tracking.total_adjustment,-4);
 assert.equal(v.market_tracking.spread_adjustment,-2);
 assert.equal(v.fair_home_spread,5.715831989957163);
 assert.equal(v.market_tracking.grade_status,'ungraded');
 assert.equal(f.total,179.73654062851526);
 for(const market of [{...f.market,provider_id:''},{...f.market,source_url:'wrong'},{...f.market,source:'other'}])
   assert.equal(view({...f,market}).normalTotal,false);
 assert.equal(view({...f,lockedAt:f.market.as_of}).normalTotal,false);
 assert.equal(view({...f,market_tracking:{...f.market_tracking,final_pregame:true}}).normalTotal,false);
});

test('completed slate prefers an exact frozen capture and otherwise labels the last saved pregame row',()=>{
 const {completedBasketballProjection:select}=require('../lib/completedProjectionDisplay.ts');
 const f=require('./fixtures/ncaam-miami-alabama-espn-display.json');
 const game={'Game ID':f.gameId,'Game Time':f.tipoff,'Away Team':f.away_team,'Home Team':f.home_team};
 const frozen=structuredClone(f), t=frozen.market_tracking;
 t.source=frozen.market.source='ScoresAndOdds';
 t.baseline_captured_at='2026-11-28T01:08:00Z';
 t.decision_as_of=frozen.market.as_of=t.published_at=frozen.lockedAt='2026-11-28T01:10:00Z';
 t.final_pregame=true;
 assert.equal(select([frozen,f],game,'NCAAM').saved,frozen);
 assert.match(select([f],game,'NCAAM').label,/Last saved pregame/);
 assert.equal(select([f],{...game,'Game Time':f.lockedAt},'NCAAM'),undefined);
 const bad=structuredClone(f);
 bad.market_tracking.original_spread_shadow.home_line+=1;
 assert.equal(select([bad],game,'NCAAM'),undefined);
});

test('mobile NCAAM Projections keeps stored conference hybrid scores without arrows',()=>{
 const {NCAAM_CONFERENCE_HYBRID_MODEL}=require('../lib/ncaamConferenceHybrid.ts');
 const canonical={...forecast(-6,8),modelVersion:NCAAM_CONFERENCE_HYBRID_MODEL,tipoff:'2026-11-30T23:00:00Z',
  lockedAt:'2026-11-30T22:45:00Z',total:158,away_score:76,home_score:82,fair_home_spread:-6,
  home_spread_edge:-4,spread_pick:'Away +10',total_edge:8,total_pick:'Over 150',
  market_tracking:{...forecast(-6,8).market_tracking,baseline_margin:12,baseline_total:150}};
 const clock=Date.now;
 let markup;
 try { Date.now=()=>Date.parse('2026-11-30T22:46:00Z'); markup=slate(canonical); }
 finally { Date.now=clock; }
 assert.match(markup,/Away \+10/);
 assert.match(markup,/Over 150/);
 assert.match(markup,/158\.0/);
 assert.match(markup,/76\.0/);assert.match(markup,/82\.0/);
 assert.doesNotMatch(markup,/projectionAdjustment|strength increased|score increased/);
});

const {savedNcaamTeamScore}=require('../lib/ncaamProjectionAdjustments.ts');
// Dec 13, 09:10 ET public board. A two-point margin change is one point per team here.
function navy() {
 const gameId='401921246',tipoff='2026-12-13T18:00:00+00:00',lockedAt='2026-12-13T11:10:06.556Z';
 const modelVersion='ncaam-v0.20-conference-hybrid-2026-11-30',as_of='2026-12-13T11:07:15.000Z';
 const input_digest='68100be060f03065a2628d36183cb4e4d912b8b72d398aad09d4fe88fdbcedf3';
 const f={gameId,modelVersion,recordId:[gameId,modelVersion,input_digest].join('|'),phase:'early',tipoff,lockedAt,
   away_id:'2426',home_id:'2697',away_team:'Navy Midshipmen',home_team:'West Florida Argonauts',
   away_score:61.60150916009864,home_score:68.5700469175161,total:130.17155607761472,fair_home_spread:-6.968537757417454,
   market:{source:'ESPN',as_of},market_tracking:{status:'applied',source:'ESPN',decision_as_of:as_of,published_at:lockedAt,
     input_digest,final_pregame:false,baseline_captured_at:'2026-12-13T11:07:50.736079+00:00',
     baseline_forecast_record_id:'401921246|ncaam-v0.21-pace-opponent-response-2026-12-07|early|c5a98feb81dd6a0c',
     baseline_away:62.60150916009864,baseline_home:67.5700469175161,baseline_total:130.17155607761472,
     baseline_margin:4.968537757417454,spread_adjustment:2,total_adjustment:0}};
 const game={Date:'2026-12-13','Game Key':'2026-12-13|ncaam|401921246','Game ID':gameId,'Game Time':'2026-12-13T18:00Z',
   'Away Team ID':f.away_id,'Home Team ID':f.home_id,'Away Team':f.away_team,'Home Team':f.home_team};
 return {f,game};
}
test('saved NCAAM team projections retain their own applied changes without adding them twice',()=>{
 const {f,game}=navy(),before=structuredClone(f);
 const result=savedNcaamTeamScore(f,game);
 assert.equal(result.away.toFixed(1),'61.6');assert.equal(result.home.toFixed(1),'68.6');
 assert.deepEqual(result.adjustments,{homeScore:1,awayScore:-1,total:0,homeSpread:2,awaySpread:-2});
 assert.deepEqual(f,before);
});
test('missing, inconsistent and waiting evidence leave valid scores visible without arrows',()=>{
 const {f,game}=navy();
 for (const update of [{status:'waiting_for_history'},{total_adjustment:null},{spread_adjustment:'2'},
   {source:'ScoresAndOdds'},{input_digest:''},{baseline_away:61},{baseline_home:null},{baseline_total:0},
   {baseline_forecast_record_id:'another|record'},{published_at:f.tipoff},{decision_as_of:f.tipoff},{final_pregame:true}]) {
   assert.deepEqual(savedNcaamTeamScore({...f,market_tracking:{...f.market_tracking,...update}},game),
     {away:f.away_score,home:f.home_score,adjustments:null});
 }
 assert.equal(savedNcaamTeamScore({...f,market_tracking:undefined},game).adjustments,null);
 assert.equal(savedNcaamTeamScore({...f,total:'130.17155607761472'},game).adjustments,null);
 for (const update of [{away_id:f.home_id},{home_team:f.away_team},{lockedAt:f.tipoff},{phase:'final'},
   {gameId:'another'},{home_score:NaN},{away_score:null},{away_score:0}])
   assert.equal(savedNcaamTeamScore({...f,...update},game),null);
 for (const update of [{Date:'2026-12-12'},{'Game Time':f.lockedAt},{Completed:'TRUE'}])
   assert.equal(savedNcaamTeamScore(f,{...game,...update}),null);
});

const { savedNcaamNeutralTeamScore } = require('../lib/ncaamProjectionAdjustments.ts');

function swappedNeutral({gameId, tipoff, away, home, awayId, homeId, awayPoints, homePoints, completed}) {
 const lockedAt=new Date(Date.parse(tipoff)-1_200_000).toISOString();
 const input_digest='f'.repeat(64);
 const game={Date:'2026-12-20','Game Key':'2026-12-20|ncaam|'+gameId,
  'Game ID':gameId,'Game Time':tipoff,'Neutral Site':'true','Away Team':away,'Home Team':home,
  'Away Team ID':awayId,'Home Team ID':homeId,Completed:completed?'TRUE':'FALSE',
  Status:completed?'STATUS_FINAL':'STATUS_IN_PROGRESS','Away Score':completed?'74':'','Home Score':completed?'96':''};
 const f={gameId,tipoff,lockedAt,phase:'pregame',modelVersion,recordId:[gameId,modelVersion,input_digest].join('|'),
  away_id:homeId,home_id:awayId,away_team:home,home_team:away,away_score:homePoints,home_score:awayPoints,
  total:awayPoints+homePoints,fair_home_spread:homePoints-awayPoints,neutral_site:true,
  market_tracking:{input_digest,decision_as_of:lockedAt,published_at:lockedAt,baseline_captured_at:lockedAt}};
 const primary={date:game.Date,gameId,tipoff,away,home,awayId,homeId,
  policy:'ncaam-progressive-v2',state:'Unavailable',reason:'Enrollment mismatch',grade:null};
 return {game,f,primary};
}

const kent=swappedNeutral({gameId:'401929397',tipoff:'2026-12-21T00:00:00Z',
 away:'Kent State Golden Flashes',home:'Omaha Mavericks',awayId:'2309',homeId:'2437',
 awayPoints:75.8697057765893,homePoints:68.49264565215698});
const fau=swappedNeutral({gameId:'401923266',tipoff:'2026-12-20T23:00:00Z',
 away:'Florida Atlantic Owls',home:'Colorado State Rams',awayId:'2226',homeId:'36',
 awayPoints:76.86019362961513,homePoints:82.39104274647967,completed:true});

test('projected scores match their actual team rows for reversed neutral-site games, live and final',()=>{
 const {parseHTML}=require('linkedom');
 const data={sport:'NCAAM',date:'2026-12-20',games:[kent.game,fau.game],forecasts:[kent.f,fau.f],
  primarySpreads:[kent.primary,fau.primary],splits:[]};
 const markup=render(React.createElement(Board,{tab:'Full Slate',data}));
 const doc=parseHTML(markup).document;
 for (const [x,away,home] of [[kent,'75.9','68.5'],[fau,'76.9','82.4']]) {
  const tile=doc.querySelector('.ncaamAstra[data-game-id="'+x.f.gameId+'"]');
  assert.ok(tile);
  const rows=[...tile.querySelectorAll('.ncaamAstraPoints')];
  assert.match(rows[0].parentElement.textContent,new RegExp(x.game['Away Team']));
  assert.match(rows[1].parentElement.textContent,new RegExp(x.game['Home Team']));
  assert.deepEqual(rows.map(el=>el.textContent),[away,home]);
  assert.equal(tile.getAttribute('data-primary'),'false');
  assert.match(tile.querySelector('[aria-label="Spread projection"]').textContent,/Unavailable/);
 }
 assert.match(doc.querySelector('.ncaamAstra[data-game-id="401923266"]').textContent,/Final/);
});

test('neutral display never accepts non-neutral, wrong team identity, corrupt, or post-tip rows',()=>{
 const {game,f}=kent;
 const before=JSON.stringify(f);
 assert.deepEqual(savedNcaamNeutralTeamScore([f],game),
  {away:f.home_score,home:f.away_score,adjustments:null,lockedAt:f.lockedAt});
 assert.equal(JSON.stringify(f),before);
 for (const update of [{neutral_site:false},{away_id:f.home_id},{away_team:f.home_team},{tipoff:f.lockedAt},
  {lockedAt:f.tipoff},{recordId:'wrong'},{phase:'final'},{home_score:NaN},{away_score:0},{gameId:'other'}]) {
  assert.equal(savedNcaamNeutralTeamScore([{...f,...update}],game),null);
 }
 for (const update of [{'Neutral Site':'false'},{'Home Team ID':'1'},{'Game Time':f.lockedAt},
  {Date:'2026-12-21','Game Key':'2026-12-21|ncaam|'+f.gameId}]) {
  assert.equal(savedNcaamNeutralTeamScore([f],{...game,...update}),null);
 }
});
test('Duke neutral reversal keeps the exact saved spread and total without a grade',()=>{
 const {parseHTML}=require('linkedom');
 const {game,f,primary}=swappedNeutral({gameId:'401909692',tipoff:'2026-12-21T00:00:00Z',
  away:'Duke Blue Devils',home:'Texas Tech Red Raiders',awayId:'150',homeId:'2641',
  awayPoints:72.4,homePoints:63.24304324295708,completed:true});
 const sourceUrl='https://www.scoresandodds.com/ncaab/duke-vs-texas-tech';
 const score={...f,total_pick:'Under 138.5',total_edge:f.total-138.5,market:{source:'ScoresAndOdds',source_url:sourceUrl,as_of:f.lockedAt,total:138.5},
  market_tracking:{...f.market_tracking,status:'applied',source:'ScoresAndOdds'}};
 const spread={'Game ID':f.gameId,'Game Key':game['Game Key'],'Game Time':f.tipoff,Date:game.Date,
  'Away Team':f.away_team,'Home Team':f.home_team,'Away Team ID':f.away_id,'Home Team ID':f.home_id,
  Selection:f.home_team,Market:'Spread',Line:'-3.5','Provider Event ID':'236937930',
  'Source URL':sourceUrl,Source:'ScoresAndOdds scoreboard (lines only)','Updated At':f.lockedAt};
 const board=(forecast)=>parseHTML(render(React.createElement(Board,{tab:'Full Slate',data:{
  sport:'NCAAM',date:game.Date,games:[game],forecasts:[forecast],primarySpreads:[primary],
  splits:[],scoreboardLines:[spread,{...spread,Market:'Total',Selection:'O/U',Line:'140.5'}],
 }}))).document.querySelector('.ncaamAstra');
 const tile=board(score);
 assert.match(tile.querySelector('[aria-label="Spread projection"]').textContent,/Duke Blue Devils -3.5/);
 const total=tile.querySelector('[aria-label="Total projection"]');
 assert.match(total.textContent,/Under 138.5/);
 assert.match(total.textContent,/2.9 pt edge/);
 assert.doesNotMatch(total.textContent,/Graded Play|Pending|140.5/);
 assert.equal(tile.getAttribute('data-primary'),'false');
 for (const suspect of [
  {...score,market:{...score.market,as_of:f.tipoff}},
  {...score,market:{...score.market,total:'138.5'}},
  {...score,market_tracking:{...score.market_tracking,source:'ESPN'}},
  {...score,total:180},
  {...score,total_pick:'Over 138.5'},
 ]) {
  assert.doesNotMatch(board(suspect).querySelector('[aria-label="Total projection"]').textContent,/Under 138.5/);
 }
});
