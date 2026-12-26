const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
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
function harness({authority=fixtures.map(live), feed=fixtures.flatMap(quotes), extra=[],now=defaultNow}={}) {
  class Clock extends Date { constructor(...args){super(...(args.length ? args : [now]));} static now(){return now;} }
  const stale = fixtures.slice(1).map(f=>({...stored(f),Date:'2026-12-27','Game Date':'2026-12-27','Game Time':'2026-12-27T18:00:00Z'}));
  const tables={schedule:[stored(fixtures[0]),...stale,...extra], daily_slate:fixtures.slice(1).map(f=>stored(f)), posted_games:[]};
  const writes=[],reads=[];
  const store={ensureSportWorksheet:async()=>{},readSportWorksheet:async(sport,tab)=>structuredClone(tables[tab]||[]),readSportWorksheetByDateKeys:async(sport,tab)=>structuredClone(tables[tab]||[]),
    writeSportWorksheet:async(sport,tab,headers,rows)=>{writes.push({tab,rows});tables[tab]=structuredClone(rows);},
    upsertSportRows:async(sport,tab,headers,rows,key)=>{writes.push({tab,rows});const map=new Map((tables[tab]||[]).map(r=>[key(r),r]));for(const r of rows)map.set(key(r),r);tables[tab]=[...map.values()];},
    appendSportRows:async(sport,tab,headers,rows)=>{writes.push({tab,rows});tables[tab]=[...(tables[tab]||[]),...structuredClone(rows)];}};
  const api={};
  vm.runInNewContext(code,{exports:api,Date:Clock,Intl,console,process,require:id=>id==='./sportSheets'?store:id==='./footballScheduleSource'?{
    loadFootballWeekSchedule:async(sport,start,end,strict)=>{assert.equal(sport,'NFL');assert.equal(start,end);assert.equal(strict,true);reads.push(start);return authority.filter(r=>r.Date===start);}
  }:{...coverage,loadScoresAndOddsConsensus:async()=>({splits:feed})}});
  return {api,tables,writes,reads};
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

test('NFL collector fails closed when exact official fixture missing, conflicting or kickoff unverified',async()=>{
  for(const authority of [[],fixtures.map(live).map(r=>r['Game ID']==='401873145'?{...r,'Time Valid':'FALSE'}:r),[...fixtures.map(live),{...live(fixtures[1]),'Game ID':'401999999'}]]){
    const h=harness({authority});
    await assert.rejects(h.api.syncPostedFootballMarkets('NFL'),/partial slate rejected/);
    assert.equal(h.writes.filter(w=>['odds_snapshot','posted_games','weekly_market_trends'].includes(w.tab)).length,0);
  }
});

test('NFL collector does not collapse different explicit fixture IDs or accept a truly missing game',async()=>{
  const conflicting={...stored(fixtures[1]),'Game ID':'401999999'};
  const another={Date:'2026-12-26','Game Time':'2026-12-26T18:00:00Z','Game ID':'2026_16_BUF_DEN','Away Team':'BUF','Home Team':'DEN'};
  for(const extra of [[conflicting],[another]]){
    const h=harness({extra}); await assert.rejects(h.api.syncPostedFootballMarkets('NFL'),/partial slate rejected/);
    assert.equal(h.writes.filter(w=>['odds_snapshot','posted_games','weekly_market_trends'].includes(w.tab)).length,0);
  }
});

test('NFL collector does not accept partial market sides after schedule reconciliation',async()=>{
  const h=harness({feed:fixtures.flatMap(quotes).filter((r,i)=>i!==11)});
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
  await assert.rejects(uncertain.api.syncPostedFootballMarkets('NFL'),/partial slate rejected/);
});
