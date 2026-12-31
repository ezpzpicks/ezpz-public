const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const earlyWindow = require('./load-typescript.cjs')(path.resolve(__dirname,'../lib/pregameFinalWindow.ts'));
const coverage = require('./load-typescript.cjs')(path.resolve(__dirname, '../lib/scoresAndOddsBettingSplits.ts'));
const source = fs.readFileSync(path.join(__dirname, '../lib/footballWeeklyMarket.ts'), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const defaultNow = Date.parse('2026-12-24T19:55:00Z');

const fixtures = [
  ['HOU','PHI','401873140','2026-12-24','2026-12-25T01:15:00Z'],
  ['CIN','IND','401873145','2026-12-26','2026-12-26T21:30:00Z'],
  ['WAS','MIN','401873147','2026-12-26','2026-12-27T01:00:00Z'],
];
function stored([away,home,id,date,tip], native=true) {
  return {Date:date,'Game Date':date,'Game Time':tip,'Game ID':native?`2026_16_${away}_${home}`:id,
    'Away Team':away,'Home Team':home,Game:`${away} @ ${home}`,Week:'16',Completed:'FALSE'};
}
function live(f) {return {...stored(f,false),'Source Game Time':f[4],'Time Valid':'TRUE',Status:'STATUS_SCHEDULED'};}
function quotes([away,home]) {
  return [['Spread',away,'',-6.5],['Spread',home,'',6.5],['Total','','Over',45.5],['Total','','Under',45.5]].map(([market,selectionTeam,side,line])=>({date:'2026-12-24',eventTime:'',awayTeam:away,homeTeam:home,game:`${away} @ ${home}`,market,selectionTeam,side,line,odds:'-110',betsPct:50,moneyPct:50}));
}
function harness({authority=fixtures.map(live), feed=fixtures.flatMap(quotes), extra=[],now=defaultNow,failedDate='',summary}={}) {
  class Clock extends Date { constructor(...args){super(...(args.length ? args : [now]));} static now(){return now;} }
  const stale = fixtures.slice(1).map(f=>({...stored(f),Date:'2026-12-27','Game Date':'2026-12-27','Game Time':'2026-12-27T18:00:00Z'}));
  const tables={schedule:[stored(fixtures[0]),...stale,...extra], daily_slate:fixtures.slice(1).map(f=>stored(f)), posted_games:[]};
  const writes=[],reads=[];
  const store={ensureSportWorksheet:async()=>{},readSportWorksheet:async(sport,tab)=>structuredClone(tables[tab]||[]),readSportWorksheetByDateKeys:async(sport,tab)=>structuredClone(tables[tab]||[]),
    writeSportWorksheet:async(sport,tab,headers,rows)=>{writes.push({tab,rows});tables[tab]=structuredClone(rows);},
    upsertSportRows:async(sport,tab,headers,rows,key)=>{writes.push({tab,rows});const map=new Map((tables[tab]||[]).map(r=>[key(r),r]));for(const r of rows)map.set(key(r),r);tables[tab]=[...map.values()];},
    appendSportRows:async(sport,tab,headers,rows)=>{writes.push({tab,rows});tables[tab]=[...(tables[tab]||[]),...structuredClone(rows)];}};
  const api={};
  vm.runInNewContext(code,{exports:api,Date:Clock,Intl,console,process,...(summary?{URL,AbortSignal,fetch:async()=>({ok:true,json:async()=>summary})}:{}),require:id=>id==='./collegeSourceIdentity'?require('./load-typescript.cjs')(require('node:path').resolve(__dirname,'../lib/collegeSourceIdentity.ts')):id==='./pregameFinalWindow'?earlyWindow:id==='./sportSheets'?store:id==='./footballScheduleSource'?{
    loadFootballWeekSchedule:async(sport,start,end,strict)=>{assert.equal(sport,'NFL');assert.equal(start,end);assert.equal(strict,true);reads.push(start);if(start===failedDate)throw Error('schedule unavailable');return authority.filter(r=>r.Date===start);}
  }:{...coverage,loadScoresAndOddsConsensus:async()=>({splits:feed})}});
  return {api,tables,writes,reads,setFeed: value=>{feed=value;},setTime:value=>{now=Date.parse(value);}};
}

test('NFL week 16 collector reconciles two flexed duplicate dates, including an unrelated valid game, without mutating saved schedule',async()=>{
  const h=harness(); const prior=structuredClone(h.tables.schedule);
  const dry=await h.api.inspectPostedFootballMarkets('NFL');
  assert.equal(dry.coverage.ok,true); assert.equal(dry.coverage.expectedGames,3); assert.equal(dry.marketSidesFound,12);
  assert.equal(dry.warnings.filter(w=>w.includes('Reconciled NFL')).length,2);
  assert.equal(h.writes.length,0);
  const saved=await h.api.syncPostedFootballMarkets('NFL');
  assert.equal(saved.coverage.ok,true); assert.equal(saved.marketHistoryRowsAppended,12); assert.equal(saved.refreshCompleted,true);
  assert.equal(h.tables.weekly_market_trends.length,12); assert.equal(h.tables.posted_games.length,3);
  assert.deepEqual(h.tables.schedule,prior);
  for(const [away,home,id,date,tip] of fixtures){
    for(const row of h.tables.weekly_market_trends.filter(r=>r['Away Team']===away && r['Home Team']===home)){
      assert.equal(row.Date,date);assert.equal(Date.parse(row['Game Time']),Date.parse(tip));assert.equal(row.Source,'ScoresAndOdds');
    }
  }
  assert.equal(h.tables.odds_snapshot.filter(r=>r.Date==='2026-12-27').length,0);
});

test('NFL collector quarantines only unresolved flexed fixtures when exact official identity or kickoff is unavailable',async()=>{
  for(const authority of [[],fixtures.map(live).map(r=>r['Game ID']==='401873145'?{...r,'Time Valid':'FALSE'}:r),[...fixtures.map(live),{...live(fixtures[1]),'Game ID':'401999999'}]]){
    const h=harness({authority});
    const result=await h.api.syncPostedFootballMarkets('NFL');
    assert.equal(result.coverage.ok,false);
    assert.ok(result.coverage.missingGames.some(g=>g.includes('CIN @ IND')));
    assert.equal(result.refreshCompleted,true);
    assert.ok(h.tables.odds_snapshot.some(r=>r['Away Team']==='HOU'));
    assert.ok(h.tables.odds_snapshot.every(r=>r['Away Team']!=='CIN'));
  }
});

test('NFL collector excludes ambiguous fixture and reports a genuinely missing game while accepting valid peers',async()=>{
  const conflicting={...stored(fixtures[1]),'Game ID':'401999999'};
  const another={Date:'2026-12-26','Game Time':'2026-12-26T18:00:00Z','Game ID':'2026_16_BUF_DEN','Away Team':'BUF','Home Team':'DEN'};
  for(const extra of [[conflicting],[another]]){
    const h=harness({extra});
    const result=await h.api.syncPostedFootballMarkets('NFL');
    assert.equal(result.coverage.ok,false);
    assert.equal(result.refreshCompleted,true);
    assert.ok(h.tables.odds_snapshot.some(r=>r['Away Team']==='HOU'));
    assert.ok(h.tables.odds_snapshot.every(r=>r['Away Team']!==(extra[0]===conflicting?'CIN':'BUF')));
  }
});

test('NFL incomplete or incoherent paired markets do not stop valid games or get saved as fresh',async()=>{
  for(const feed of [
    fixtures.flatMap(quotes).filter((r,i)=>i!==11),
    fixtures.flatMap(quotes).map((r,i)=>i===11?{...r,line:47}:r),
    [...fixtures.flatMap(quotes),{...quotes(fixtures[2])[3],line:47}],
  ]){
    const h=harness({feed});
    const result=await h.api.syncPostedFootballMarkets('NFL');
    assert.equal(result.coverage.ok,false);
    assert.ok(result.coverage.incompleteGames.some(g=>g.includes('WAS @ MIN')));
    assert.equal(result.refreshCompleted,true);
    assert.equal(result.marketHistoryRowsAppended,10);
    assert.equal(h.tables.odds_snapshot.filter(r=>r['Away Team']==='WAS'&&r.Market==='Total').length,0);
    assert.equal(h.tables.odds_snapshot.filter(r=>r['Away Team']==='WAS'&&r.Market==='Spread').length,2);
  }
});

test('a missing game retains its prior timestamps and complete market history while two peers refresh',async()=>{
  const h=harness();
  await h.api.syncPostedFootballMarkets('NFL');
  const oldRows=structuredClone(h.tables.weekly_market_trends.filter(r=>r['Away Team']==='WAS'));
  const oldPosted=structuredClone(h.tables.posted_games.find(r=>r['Away Team']==='WAS'));
  const oldHistory=structuredClone(h.tables.odds_snapshot.filter(r=>r['Away Team']==='WAS'));
  h.setTime('2026-12-24T20:00:00Z');
  h.setFeed(fixtures.slice(0,2).flatMap(quotes));
  const result=await h.api.syncPostedFootballMarkets('NFL');
  assert.equal(result.coverage.ok,false);
  assert.ok(result.coverage.missingGames.includes('WAS @ MIN'));
  assert.equal(result.marketHistoryRowsAppended,8);
  assert.deepEqual(structuredClone(h.tables.weekly_market_trends.filter(r=>r['Away Team']==='WAS')),oldRows);
  assert.deepEqual(structuredClone(h.tables.posted_games.find(r=>r['Away Team']==='WAS')),oldPosted);
  assert.deepEqual(structuredClone(h.tables.odds_snapshot.filter(r=>r['Away Team']==='WAS')),oldHistory);
  assert.notEqual(h.tables.posted_games.find(r=>r['Away Team']==='HOU')['Last Seen'],oldPosted['Last Seen']);
});

test('NFL zero coherent active pairs still fail closed',async()=>{
  const h=harness({feed:fixtures.flatMap(f=>quotes(f).slice(0,1))});
  await assert.rejects(h.api.syncPostedFootballMarkets('NFL'),/partial slate rejected/);
  assert.equal(h.writes.filter(w=>['odds_snapshot','posted_games','weekly_market_trends'].includes(w.tab)).length,0);
});

test('a previous-week fixture alone cannot authorize next-week market collection',async()=>{
  const next={...stored(['BUF','DEN','401873150','2026-12-31','2027-01-01T01:00:00Z']),Week:'17'};
  const authority=fixtures.map(live).map(r=>({...r,Status:'STATUS_FINAL',Completed:'TRUE'}));
  const h=harness({authority,feed:fixtures.flatMap(quotes),extra:[next],now:Date.parse('2026-12-28T23:00:00Z')});
  await assert.rejects(h.api.syncPostedFootballMarkets('NFL'),/partial slate rejected/);
  assert.equal(h.writes.filter(w=>['odds_snapshot','posted_games','weekly_market_trends'].includes(w.tab)).length,0);
});

test('started flexed CIN–IND no longer poisons WAS–MIN refresh, never rewrites history',async()=>{
  const now=Date.parse('2026-12-26T23:00:00Z');
  const authority=fixtures.map(live).map(r=>r['Game ID']==='401873145'?{...r,Status:'STATUS_IN_PROGRESS'}:r);
  const feed=quotes(fixtures[2]);
  const h=harness({authority,feed,now});
  const prior=structuredClone(h.tables.schedule);
  const dry=await h.api.inspectPostedFootballMarkets('NFL');
  assert.equal(dry.coverage.ok,true);
  assert.equal(dry.coverage.expectedGames,1);
  assert.equal(dry.marketSidesFound,4);
  const saved=await h.api.syncPostedFootballMarkets('NFL');
  assert.equal(saved.refreshCompleted,true);
  assert.equal(h.tables.weekly_market_trends.length,4);
  assert.ok(h.tables.odds_snapshot.every(r=>r['Away Team']==='WAS'));
  assert.deepEqual(h.tables.schedule,prior);
  const absent=harness({authority,feed:[],now});
  await assert.rejects(absent.api.syncPostedFootballMarkets('NFL'),/missing WAS @ MIN/);
  const uncertain=harness({authority:authority.map(r=>r['Game ID']==='401873145'?{...r,Status:'STATUS_DELAYED'}:r),feed,now});
  const partial=await uncertain.api.syncPostedFootballMarkets('NFL');
  assert.equal(partial.coverage.ok,false);
  assert.equal(partial.marketHistoryRowsAppended,4);
  assert.ok(uncertain.tables.odds_snapshot.every(r=>r['Away Team']==='WAS'));
});

test('NFL dropout preserves its real T-15 lock without creating a new observation',async()=>{
  const h=harness({now:Date.parse('2026-12-25T01:00:00Z')});
  await h.api.syncPostedFootballMarkets('NFL');
  const origin = h.tables.odds_snapshot.find(r=>r['Away Team']==='HOU')['Snapshot Time ET'];
  const oldArchive = structuredClone(h.tables.odds_snapshot.filter(r=>r['Away Team']==='HOU'));
  h.setTime('2026-12-25T01:05:00Z'); h.setFeed(fixtures.slice(1).flatMap(quotes));
  await h.api.syncPostedFootballMarkets('NFL');
  const frozen = structuredClone(h.tables.weekly_market_trends.filter(r=>r['Away Team']==='HOU'));
  assert.equal(frozen.length,4);
  assert.ok(frozen.every(r=>r['Snapshot Status']==='FINAL_PREGAME' && r['Updated At']===origin));
  assert.deepEqual(structuredClone(h.tables.odds_snapshot.filter(r=>r['Away Team']==='HOU')),oldArchive);
  h.setTime('2026-12-25T01:06:00Z');
  await h.api.syncPostedFootballMarkets('NFL');
  assert.deepEqual(structuredClone(h.tables.weekly_market_trends.filter(r=>r['Away Team']==='HOU')),frozen);
});

test('a failed official-date lookup isolates implicated identities without allowing the surviving lookup to mask ambiguity',async()=>{
  const h=harness({failedDate:'2026-12-27'});
  const result=await h.api.syncPostedFootballMarkets('NFL');
  assert.equal(result.coverage.ok,false);
  assert.equal(result.marketHistoryRowsAppended,4);
  assert.ok(h.tables.odds_snapshot.every(r=>r['Away Team']==='HOU'));
});
test('same-date conflicting ESPN IDs cannot receive fresh quotes and do not block the verified peer',async()=>{
  const h=harness({extra:[{...stored(fixtures[0],false),'Game ID':'401999999'},stored(fixtures[0],false)]});
  const result=await h.api.syncPostedFootballMarkets('NFL');
  assert.equal(result.coverage.ok,false);
  assert.equal(result.marketHistoryRowsAppended,8);
  assert.ok(h.tables.odds_snapshot.every(r=>r['Away Team']!=='HOU'));
});

test('same-date verified kickoff move preserves old final and records a fresh new-time market generation',async()=>{
 const shifted=[...fixtures[0]];shifted[4]='2026-12-25T02:15:00Z';
 const authority=fixtures.map(live);
 const h=harness({authority,now:Date.parse('2026-12-25T01:00:00Z')});
 await h.api.syncPostedFootballMarkets('NFL');
 h.setTime('2026-12-25T01:05:00Z');
 await h.api.syncPostedFootballMarkets('NFL');
 const saved=structuredClone(h.tables.weekly_market_trends.filter(r=>r['Away Team']==='HOU'));
 assert.equal(saved.length,4);assert(saved.every(r=>r['Snapshot Status']==='FINAL_PREGAME'));
 authority[0]=live(shifted);
 h.setTime('2026-12-25T01:12:00Z');
 const updated=await h.api.syncPostedFootballMarkets('NFL');
 assert.equal(updated.refreshCompleted,true);
 const newRows=h.tables.weekly_market_trends.filter(r=>r['Away Team']==='HOU');
 assert.equal(newRows.length,4);assert(newRows.every(r=>Date.parse(r['Game Time'])===Date.parse(shifted[4])&&r['Snapshot Status']==='LIVE'));
 assert.equal(h.tables.fixture_market_revision_archive.length,4);
 assert.deepEqual(h.tables.fixture_market_revision_archive.map(r=>JSON.parse(r['Original JSON'])),saved);
 assert(h.tables.odds_snapshot.some(r=>r['Away Team']==='HOU'&&r['Snapshot Time ET']===saved[0]['Updated At']));
});

test('a missing current-day NFL fixture moves to an adjacent date only with exact summary corroboration', async()=>{
  const newDate='2026-12-25', newTip='2026-12-25T21:15:00Z';
  const exact={...live(fixtures[0]),Date:newDate,'Game Date':newDate,'Game Time':newTip,'Source Game Time':newTip};
  const id=fixtures[0][2];
  const header={id,season:{year:2026},competitions:[{id,date:newTip,status:{type:{state:'pre',name:'STATUS_SCHEDULED',completed:false}},competitors:[
    {id:'34',homeAway:'away',team:{id:'34',abbreviation:'HOU'}},{id:'21',homeAway:'home',team:{id:'21',abbreviation:'PHI'}}]}]};
  const authority=[exact,...fixtures.slice(1).map(live)];
  const h=harness({authority,summary:{header}});
  const old=structuredClone(h.tables.schedule);
  const result=await h.api.syncPostedFootballMarkets('NFL');
  assert.ok(result.coverage.ok);
  const rows=h.tables.weekly_market_trends.filter(r=>r['Away Team']==='HOU');
  assert.equal(rows.length,4);assert.ok(rows.every(r=>r.Date===newDate&&Date.parse(r['Game Time'])===Date.parse(newTip)));
  assert.deepEqual(h.tables.schedule,old);
  assert.equal(h.tables.odds_snapshot.filter(r=>r['Away Team']==='HOU'&&r.Date!==newDate).length,0);
  assert.ok(h.tables.weekly_market_trends.some(r=>r['Away Team']==='CIN'));
  const bad=harness({authority,summary:{header:{...header,id:'401999999'}}});
  const denied=await bad.api.syncPostedFootballMarkets('NFL');
  assert.equal(denied.coverage.ok,false);
  assert.ok(bad.tables.weekly_market_trends.every(r=>r['Away Team']!=='HOU'));
  assert.ok(bad.tables.weekly_market_trends.some(r=>r['Away Team']==='CIN'));
});

test('adjacent move never finalizes the old pending market and does not rewrite its real observations',async()=>{
  const id=fixtures[0][2], newDate='2026-12-25', newTip='2026-12-25T21:15:00Z';
  const authority=fixtures.map(live);
  const header={id,season:{year:2026},competitions:[{id,date:newTip,status:{type:{state:'pre',name:'STATUS_SCHEDULED',completed:false}},competitors:[
    {id:'34',homeAway:'away',team:{id:'34',abbreviation:'HOU'}},{id:'21',homeAway:'home',team:{id:'21',abbreviation:'PHI'}}]}]};
  const h=harness({authority,summary:{header},now:Date.parse('2026-12-25T00:54:00Z')});
  await h.api.syncPostedFootballMarkets('NFL');
  const saved=structuredClone(h.tables.weekly_market_trends.filter(r=>r['Away Team']==='HOU'));
  assert.equal(saved.length,4);
  authority[0]={...authority[0],Date:newDate,'Game Date':newDate,'Game Time':newTip,'Source Game Time':newTip};
  h.setTime('2026-12-25T01:10:00Z');
  await h.api.syncPostedFootballMarkets('NFL');
  assert.equal(JSON.stringify(h.tables.weekly_market_trends.filter(r=>r['Away Team']==='HOU'&&r.Date==='2026-12-24')),JSON.stringify(saved));
  assert.equal(h.tables.weekly_market_trends.filter(r=>r['Away Team']==='HOU'&&r.Date===newDate).length,4);
});
