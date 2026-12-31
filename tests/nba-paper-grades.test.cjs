const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript'),{DatabaseSync}=require('node:sqlite');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {nbaLineDecision,projectRollingNba,nbaPaperDecision,nbaPaperWindow,nbaPaperQuote,NBA_ROLLING_VERSION}=require('../lib/nbaPaperGrades.ts');
const {advanceNbaPaperGrades,readNbaPaperSlate,readNbaProgressiveRecords}=require('../lib/nbaPaperGradeStore.ts');
const {projectionGradeDecision,projectionMarketBadge}=require('../lib/projectionGradeBadge.ts');
const db=require('../lib/tursoStore.ts');
const iso=t=>new Date(t).toISOString();
const tip=Date.parse('2026-12-28T01:00:00Z');
const near=n=>tip-n*60000;
const identity={gameId:'401937105',date:'2026-12-27',away:'Brooklyn Nets',home:'Chicago Bulls',awayId:'17',homeId:'4',tipoff:iso(tip)};
const game={Date:identity.date,'Game ID':identity.gameId,'Game Time':identity.tipoff,'Game Key':`${identity.date}|nba|${identity.gameId}`,
  'Away Team':identity.away,'Home Team':identity.home,'Away Team ID':identity.awayId,'Home Team ID':identity.homeId,Status:'STATUS_SCHEDULED',Completed:'FALSE',
  Source:'ESPN NBA schedule; ScoresAndOdds market lines'};
const forecast={...identity,version:NBA_ROLLING_VERSION,recordId:'a'.repeat(64),lockedAt:iso(near(35)),injury:null,
  baseline:{margin:5.173,total:235.0413,pace:99,seasonProgress:.2666666667,historyThrough:'2026-12-26',historyGames:2800}};
const assume={odds:-110};

function fixture({spread=-1.5,opener=-3.5,total=226.5,odds=-110,final=true}={}) {
  return [['Spread',game['Home Team'],spread,opener],['Spread',game['Away Team'],-spread,-opener],['Total','Over',total,total],['Total','Under',total,total]].map(([market,selection,line,open])=>
    ({...game,Market:market,Selection:selection,Side:market==='Total'?selection:'',Line:String(line),'Opening Line':String(open),'Updated At':iso(near(19)),
      'Frozen At':final?iso(near(19)):'','Snapshot Status':final?'FINAL_PREGAME':'LIVE',Source:'ScoresAndOdds','Market Policy':'nba-scoresandodds-v1',
      'Source URL':`https://www.scoresandodds.com/nba/consensus-picks?date=${identity.date}`,'Trial Odds':String(odds),'Trial Book':'DraftKings','Trial Price At':iso(near(19)-20_000)}));
}

test('selective NBA rules match the saved line and price without stacking duplicate markets',()=>{
  const quartet=fixture(), q=nbaPaperQuote(game,quartet,near(15));
  assert.ok(q?.final);
  const a=nbaPaperDecision(forecast,q).markets[0];
  assert.deepEqual([a.grade,a.pick,a.book,a.odds,a.rules],['A','Under 226.5','DraftKings',-110,['Totals reversal']]);
  assert.ok(Math.abs(a.probability-.543)<.0002);
  assert.deepEqual(nbaPaperDecision(forecast,nbaPaperQuote(game,fixture({odds:-130}),near(15))).markets,[]);
  assert.equal(nbaPaperQuote(game,quartet.slice(1),near(15)),null);
  assert.equal(nbaPaperQuote(game,quartet.map((r,i)=>i===0?{...r,Line:'0'}:r),near(15)),null);
  assert.equal(nbaPaperQuote(game,quartet.map(r=>({...r,'Trial Price At':iso(near(35))})),near(15)).prices.under.book,undefined);
  const spreadQuote=nbaPaperQuote(game,fixture({spread:-7,opener:-4}),near(15));
  assert.deepEqual(nbaPaperDecision(forecast,spreadQuote).markets.map(m=>[m.grade,m.pick,m.rules]),[['B','Brooklyn Nets +7',['Spread fade']]]);
  assert.equal(nbaPaperDecision({...forecast,baseline:{...forecast.baseline,margin:6.01}},spreadQuote).markets.length,0);
  const injury={reportAt:iso(near(40)),url:'https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-12-27_06_00PM.pdf',impactMonth:'2026-12-01',sha256:'b'.repeat(64),
    weighted:{margin:.2,total:1},questionableIn:{margin:.2,total:1},questionableOut:{margin:.2,total:1}};
  const nearEven={...q,homeSpread:0,openingHomeSpread:0,total:233.5,prices:{home:assume,away:assume,over:assume,under:assume}};
  const input={...forecast,injury,baseline:{...forecast.baseline,seasonProgress:0}};
  assert.deepEqual(nbaPaperDecision(input,nearEven).markets.map(m=>[m.grade,m.rules]),[['B',['Injury confirmation']]]);
  assert.deepEqual(nbaPaperDecision({...forecast,injury},q).markets[0].rules,['Totals reversal','Injury confirmation']);
  assert.deepEqual(nbaPaperDecision({...input,injury:{...injury,reportAt:iso(near(10))}},nearEven).markets,[]);
});

function withHistory(rows) {
  return rows.map(r=>({...r,'First Tracked At':iso(near(240)),
    'Opening Line':r.Market==='Total'?'230.5':r['Opening Line'],
    'Opening Bets %':r.Selection==='Under'?'30':'70','Current Bets %':r.Selection==='Under'?'20':'80'}));
}

test('NBA line model uses one anchored score per side, including a total reversal',()=>{
  const rows=withHistory(fixture({spread:-1.5,opener:2})), quote=nbaPaperQuote(game,rows,near(15));
  const f={...forecast,baseline:{...forecast.baseline,margin:-4}};
  const card=nbaLineDecision(f,quote,rows);
  assert.deepEqual(card.markets.map(m=>[m.grade,m.pick]),[['Primary','Brooklyn Nets +1.5'],['Primary','Under 226.5']]);
  const view=projectRollingNba(f,game,quote,card,near(15));
  assert.ok(view.independent.total>226.5 && view.total<226.5);
  const [s,t]=card.markets;
  assert.equal(card.lineModel.fade,-1);
  assert.equal(card.lineModel.reversal,-1);
  const extreme=rows.map(r=>({...r,'Current Bets %':r.Selection==='Under'?'10':'90'}));
  const capped=nbaLineDecision(f,quote,extreme).lineModel.total.edge;
  assert.ok(Math.abs(capped-card.lineModel.total.edge+9.904209005469403*.11777374803844214*5/8)<1e-12);
  assert.ok(Math.abs(s.probability-1/(1+Math.exp(-(.28235691763875587+.13588014161092773*1.5/7-.01046250843355595))))<1e-12);
  assert.ok(Math.abs(t.probability-1/(1+Math.exp(-(.06341851495442216*2+.11777374803844214*1.25+.019031638038940674+.23262602358938053))))<1e-12);
  assert.ok(Math.abs(view.total-(view.away_score+view.home_score))<1e-10);
  assert.ok(Math.abs(view.home_score-view.away_score+view.fair_home_spread)<1e-10);
  assert.equal(view.total,226.5-t.edge);
  assert.equal(view.fair_home_spread,-1.5+s.edge);
  assert.equal(view.home_spread_edge,-s.edge);
  assert.equal(view.total_edge,-t.edge);
  const expensive=withHistory(fixture({spread:-1.5,opener:2,odds:-200}));
  const rejected=nbaLineDecision(f,nbaPaperQuote(game,expensive,near(15)),expensive);
  assert.deepEqual(rejected.markets,[]);
  assert.deepEqual(rejected.lineModel,card.lineModel);
  const final={...game,Status:'STATUS_FINAL',Completed:'TRUE','Away Score':'114','Home Score':'112','Result Updated':iso(tip+60_000)};
  const settled=projectRollingNba(f,final,quote,card,tip+120_000);
  assert.equal(settled.totalResult,'WIN');
  assert.equal(settled.spreadResult,'WIN');
  const wrongSide=projectionMarketBadge({pending:false,markets:card.markets},'Spread','Chicago Bulls -1.5',-1.5,'NBA');
  assert.equal(wrongSide,undefined);
  assert.equal(projectionMarketBadge({pending:false,markets:card.markets},'Total',t.pick,t.line,'NCAAM'),undefined);
});

test('New decisions require an earlier paired first quote and complementary totals tickets',()=>{
  const rows=withHistory(fixture()), q=nbaPaperQuote(game,rows,near(15));
  for(const patch of [{'Opening Line':''},{'Opening Line':'231.5'},{'First Tracked At':q.at},
      {'Current Bets %':''},{'Opening Bets %':'71'},{'Current Bets %':'-1'},{'Opening Bets %':'NaN'}]) {
    assert.equal(nbaLineDecision(forecast,q,rows.map((r,i)=>i===2?{...r,...patch}:r)),null);
  }
  assert.equal(nbaLineDecision(forecast,q,rows.map(r=>({...r,'First Tracked At':q.at}))),null);
  assert.equal(nbaLineDecision(forecast,q,rows.slice(1)),null);
  const quiet=withHistory(fixture({spread:-2,total:230.5})).map(r=>({...r,'Current Bets %':r['Opening Bets %']}));
  const none=nbaLineDecision(forecast,nbaPaperQuote(game,quiet,near(15)),quiet);
  assert.deepEqual(none.markets,[]);
  assert.ok(none.lineModel.total.edge<0);
});

for (const policy of ["paper","progressive","combined"]) test('SQLite publishes once and replays by saved policy after flag change, policy='+policy,async()=>{
  const progressive=policy!=="paper", combined=policy==="combined";
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE dataset_rows(sport,dataset,row_index INTEGER,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at,PRIMARY KEY(sport,dataset,row_index));
    CREATE TABLE nba_rolling_forecasts(record_id,date_key,game_id,saved_at,payload_json);
    CREATE TABLE nba_combined_spread_history(date_key,game_id,payload_json);
    CREATE TABLE nba_spread_report_receipts(date_key,game_id,payload_json);`);
  if(combined) sqlite.prepare('INSERT INTO nba_combined_spread_history VALUES (?,?,?)').run(identity.date,identity.gameId,JSON.stringify({
    schema:"nba-combined-history-v1",date:identity.date,gameId:identity.gameId,tipoff:identity.tipoff,homeId:identity.homeId,awayId:identity.awayId,
    venue:"home",season:2027,rating:{margin:12.25,homeGames:6,awayGames:6},observedAt:iso(near(120)),through:"2026-12-26",
    history:null,players:null,roster:null}));
  let now=near(17), dbNow=now;
  sqlite.function('strftime',{varargs:true},()=>iso(dbNow));
  const quartet=withHistory(fixture()), insert=sqlite.prepare('INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,market,selection,payload_json) VALUES (?,?,?,?,?,?,?,?)');
  const canonical=row=>JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b))));
  const setGame=g=>sqlite.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='schedule'").run(JSON.stringify(g));
  insert.run('NBA','schedule',1,identity.date,game['Game Key'],'','',JSON.stringify(game));
  quartet.forEach((r,i)=>insert.run('NBA','public_split_snapshots',i+1,identity.date,game['Game Key'],r.Market,r.Selection,canonical(r)));
  sqlite.prepare('INSERT INTO nba_rolling_forecasts VALUES (?,?,?,?,?)').run(forecast.recordId,identity.date,identity.gameId,iso(near(34)),JSON.stringify(forecast));
  const previous={sql:db.runTursoSql,atomic:db.runTursoAtomicSql,rows:db.readTursoDatasetByDateKeys,now:Date.now,env:process.env.VERCEL_ENV,flag:process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED};
  db.runTursoSql=async stmts=>stmts.map(s=>sqlite.prepare(s).all());
  db.runTursoAtomicSql=async stmts=>{sqlite.exec('BEGIN IMMEDIATE');for(const s of stmts)sqlite.exec(s);sqlite.exec('COMMIT');};
  db.readTursoDatasetByDateKeys=async(_sport,dataset)=>dataset==='schedule' ? sqlite.prepare("SELECT payload_json FROM dataset_rows WHERE dataset='schedule'").all().map(r=>JSON.parse(r.payload_json)) : quartet;
  Date.now=()=>now;
  delete process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED;
  const priorDate=process.env.EZPZ_NBA_LINE_FROM, priorCombined=process.env.EZPZ_NBA_COMBINED_SPREAD_FROM;
  if(combined) process.env.EZPZ_NBA_COMBINED_SPREAD_FROM=identity.date;
  else delete process.env.EZPZ_NBA_COMBINED_SPREAD_FROM;
  const expected=progressive?'Primary':'A';
  if (progressive) process.env.EZPZ_NBA_LINE_FROM=identity.date;
  else delete process.env.EZPZ_NBA_LINE_FROM;
  const win=nbaPaperWindow(game['Game Time']);
  const read=(games=[game])=>readNbaPaperSlate(identity.date,games,quartet);
  const advance=()=>advanceNbaPaperGrades(identity.date,[game]);
  const badge=(state,scheduled=true)=>{
    const f=state.forecasts[0];
    const decision=projectionGradeDecision({sport:'NBA',id:f.gameId,date:identity.date,away:identity.away,home:identity.home,
      tip,scheduled,lockedAt:f.lockedAt,recordId:f.recordId},{finals:state.finals,pending:state.pending},now);
    return projectionMarketBadge(decision,'Total',f.total_pick,f.market.total,'NBA');
  };
  try {
    process.env.VERCEL_ENV='production';
    if (combined) {
      const original=sqlite.prepare('SELECT payload_json FROM nba_combined_spread_history').get().payload_json;
      const change=(value)=>sqlite.prepare('UPDATE nba_combined_spread_history SET payload_json=?').run(JSON.stringify(value));
      const history=JSON.parse(original);
      change({...history,rating:{margin:3,homeGames:6,awayGames:6}});
      const noSelection=await read(), preview=noSelection.forecasts[0].spreadPreview;
      assert.equal(noSelection.forecasts[0].combinedSpread.state,'Pass');
      assert.equal(noSelection.forecasts[0].spread_pick,undefined);
      assert.equal(preview.edge,1.5);
      assert.equal(preview.qualificationScore,1.875);
      assert.equal(preview.quoteAt,iso(near(19)));
      assert.ok(preview.probability>.5);
      assert.ok(!noSelection.pending.some(c=>c.markets.some(m=>m.market==='Spread')));
      assert.ok(!noSelection.finals.length);
      change({...history,observedAt:iso(near(18))});
      assert.equal((await read()).forecasts[0].spreadPreview,undefined);
      change(history);
    }
    await advance();
    assert.deepEqual(badge(await read()),{grade:expected,pending:true});
    now=dbNow=win.target+11_946;
    process.env.VERCEL_ENV='preview';
    await advance();
    assert.deepEqual((await read()).finals,[]);
    process.env.VERCEL_ENV='production';
    setGame({...game,Status:'STATUS_IN_PROGRESS'});
    await advance();
    assert.deepEqual((await read()).finals,[]);
    setGame(game);
    dbNow=win.deadline+1;
    await advance();
    assert.deepEqual((await read()).finals,[]);
    dbNow=now;
    await advance();await advance();
    if (progressive) delete process.env.EZPZ_NBA_LINE_FROM;
    else process.env.EZPZ_NBA_LINE_FROM=identity.date;
    await advance();
    const state=await read();
    assert.deepEqual(badge(state),{grade:expected,pending:false});
    assert.equal(Boolean(state.forecasts[0].lineModel),progressive);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM dataset_rows WHERE market='Published'").get().n,1);
    assert.equal(state.finals.length,1);
    assert.equal(state.finals[0].publishedAt,iso(now));
    if(combined){
      assert.equal(state.finals[0].policy,"nba-combined-spread-grade-v2");
      assert.equal(state.finals[0].markets[0].pick,"Chicago Bulls -1.5");
      assert.equal(state.forecasts[0].combinedSpread.branch,"Margin");
    }
    assert.equal(state.forecasts[0].total_pick,'Under 226.5');
    now=dbNow=tip+3*3600000;
    const settled=await read([{...game,Status:'STATUS_FINAL',Completed:'TRUE','Away Score':'118','Home Score':'91','Result Updated':iso(now-1000)}]);
    assert.deepEqual(badge(settled,false),{grade:expected,pending:false});
    assert.equal(settled.forecasts[0].totalResult,'WIN');
    assert.equal(settled.finals[0].outcomes?.Total,progressive?'WIN':undefined);
    setGame({...game,Status:'STATUS_FINAL',Completed:'TRUE','Away Score':'118','Home Score':'91','Result Updated':iso(now-1000)});
    const records=await readNbaProgressiveRecords(identity.date,now);
    if (progressive) assert.ok(records.some(r=>r.market==='Total' && r.selection==='Under 226.5' && r.result==='WIN'));
    else assert.deepEqual(records,[]);
    assert.deepEqual(await readNbaProgressiveRecords('2026-12-26',now),[]);

    assert.deepEqual((await read([{...game,Status:'STATUS_POSTPONED'}])).finals,[]);
    if (progressive) {
      sqlite.exec("UPDATE dataset_rows SET payload_json=json_set(payload_json,'$.card.lineModel.total.probability',0.99) WHERE market='Published'");
      assert.deepEqual((await read()).finals,[]);
      assert.deepEqual(await readNbaProgressiveRecords(identity.date,now),[]);
    }
  } finally {
    Object.assign(db,{runTursoSql:previous.sql,runTursoAtomicSql:previous.atomic,readTursoDatasetByDateKeys:previous.rows});
    Date.now=previous.now;
    for(const [k,v] of [['VERCEL_ENV',previous.env],['EZPZ_NBA_PUBLIC_GRADES_ENABLED',previous.flag]]) v===undefined?delete process.env[k]:process.env[k]=v;
    if(priorCombined===undefined) delete process.env.EZPZ_NBA_COMBINED_SPREAD_FROM;
    else process.env.EZPZ_NBA_COMBINED_SPREAD_FROM=priorCombined;
    if(priorDate===undefined) delete process.env.EZPZ_NBA_LINE_FROM;
    else process.env.EZPZ_NBA_LINE_FROM=priorDate;
    sqlite.close();
  }
});

test('prospective NBA T-30 finalization publishes immediately only with validated current-policy evidence; no late or historical rewrite',async()=>{
  const {readyEarlyNbaReceipts}=require('../lib/nbaPaperGradeStore.ts');
  const {advanceNbaMarkets}=require('../lib/nbaMarketCore.ts');
  const {pdfUrl}=require('../lib/nbaCombinedSpreadInputs.ts');
  const nextTip=Date.parse('2026-12-30T01:00:00Z'), at=n=>nextTip-n*60000;
  const move=x=>JSON.parse(JSON.stringify(x).replaceAll('2026-12-28','2026-12-30').replaceAll('2026-12-27','2026-12-29').replaceAll('2026-12-26','2026-12-28'));
  const g=move(game), f=move(forecast), rows=withHistory(fixture()).map(r=>({...move(r),'Updated At':iso(at(27)),'Frozen At':iso(at(27)),'Trial Price At':iso(at(27)-20000)}));
  const live=rows.map(r=>({...r,'Frozen At':'','Snapshot Status':'LIVE'}));
  const old=rows.map(r=>({...r,'Snapshot Status':'LIVE','Updated At':iso(at(240))}));
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE dataset_rows(sport,dataset,row_index INTEGER,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at,PRIMARY KEY(sport,dataset,row_index));
    CREATE TABLE nba_rolling_forecasts(record_id,date_key,game_id,saved_at,payload_json);
    CREATE TABLE nba_combined_spread_history(date_key,game_id,payload_json);
    CREATE TABLE nba_spread_report_receipts(date_key,game_id,payload_json);`);
  let now=at(27), dbNow=now;
  sqlite.function('strftime',{varargs:true},()=>iso(dbNow));
  const insert=sqlite.prepare('INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,market,selection,payload_json) VALUES (?,?,?,?,?,?,?,?)');
  const canonical=row=>JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b))));
  insert.run('NBA','schedule',1,g.Date,g['Game Key'],'','',JSON.stringify(g));
  rows.forEach((r,i)=>insert.run('NBA','public_split_snapshots',i+1,g.Date,g['Game Key'],r.Market,r.Selection,canonical(r)));
  sqlite.prepare('INSERT INTO nba_rolling_forecasts VALUES (?,?,?,?,?)').run(f.recordId,g.Date,f.gameId,iso(at(34)),JSON.stringify(f));
  const metadata={date:g.Date,gameId:f.gameId,tipoff:f.tipoff,homeId:f.homeId,awayId:f.awayId};
  const players=Object.fromEntries([f.awayId,f.homeId].map((id,i)=>[id,Array.from({length:5},(_,j)=>({playerId:String(100+i*10+j),nameKey:'p'+j}))]));
  const history={...metadata,schema:"nba-combined-history-v1",venue:"home",season:2027,through:"2026-12-28",
    observedAt:iso(at(120)),rating:{margin:12.25,homeGames:6,awayGames:6},players,
    roster:{date:"2026-12-28",teams:Object.fromEntries(Object.entries(players).map(([id,p])=>[id,p.map(x=>x.playerId)]))},
    history:Object.entries(players).map(([teamId,p],i)=>({gameId:'prior'+i,teamId,season:2027,date:"2026-12-28",rotations:null,
      box:p.map(x=>({playerId:x.playerId,minutes:35,pie:.1}))}))};
  sqlite.prepare('INSERT INTO nba_combined_spread_history VALUES (?,?,?)').run(g.Date,f.gameId,JSON.stringify(history));
  const reports=sqlite.prepare('INSERT INTO nba_spread_report_receipts VALUES (?,?,?)');
  const report=(lead,seen=lead)=>({...metadata,schema:"nba-spread-report-receipt-v1",publishedAt:iso(at(lead)),observedAt:iso(at(seen)),
    url:pdfUrl(at(lead)),sha256:'a'.repeat(64),teams:{[f.home]:{p0:"Available"},[f.away]:{p0:"Available"}}});
  const prev={sql:db.runTursoSql,atomic:db.runTursoAtomicSql,rows:db.readTursoDatasetByDateKeys,now:Date.now,env:{...process.env}};
  db.runTursoSql=async stmts=>stmts.map(s=>sqlite.prepare(s).all());
  db.runTursoAtomicSql=async stmts=>{sqlite.exec('BEGIN IMMEDIATE');for(const s of stmts)sqlite.exec(s);sqlite.exec('COMMIT');};
  db.readTursoDatasetByDateKeys=async(_sport,dataset)=>dataset==='schedule'?[g]:rows;
  Date.now=()=>now;
  process.env.VERCEL_ENV='production';
  process.env.EZPZ_NBA_COMBINED_SPREAD_FROM=g.Date;
  process.env.EZPZ_NBA_LINE_FROM=g.Date;
  delete process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED;
  try {
    assert.equal(nbaPaperWindow(f.tipoff,at(30)).target,at(30));
    for(const lead of [31,9]) assert.equal(nbaPaperQuote(g,rows.map(r=>({...r,'Updated At':iso(at(lead)),'Frozen At':iso(at(lead))})),at(lead)),null);
    assert.equal(nbaPaperQuote(game,fixture().map(r=>({...r,'Updated At':iso(near(27)),'Frozen At':iso(near(27))})),near(27)),null);
    assert.deepEqual([...await readyEarlyNbaReceipts(g.Date,[g],rows,now)],[]);
    assert.equal(advanceNbaMarkets(live,old,now).finals.length,0);
    reports.run(g.Date,f.gameId,JSON.stringify(report(60,59)));
    reports.run(g.Date,f.gameId,JSON.stringify(report(30,26)));
    assert.deepEqual([...await readyEarlyNbaReceipts(g.Date,[g],rows,now)],[]);
    sqlite.exec('DELETE FROM nba_spread_report_receipts');
    reports.run(g.Date,f.gameId,JSON.stringify(report(60,59)));
    reports.run(g.Date,f.gameId,JSON.stringify(report(30,29)));
    const ids=await readyEarlyNbaReceipts(g.Date,[g],rows,now);
    assert.deepEqual([...ids],[f.gameId]);
    assert.equal(advanceNbaMarkets(live,old,at(31),ids).finals.length,0);
    const captured=advanceNbaMarkets(live,old,now,ids);
    assert.equal(captured.finals.length,4);
    assert.equal(advanceNbaMarkets(live,captured.latest,at(19),ids).finals.length,0);
    dbNow=at(28);await advanceNbaPaperGrades(g.Date,[g]);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM dataset_rows WHERE market='Published'").get().n,0);
    dbNow=now;await advanceNbaPaperGrades(g.Date,[g]);
    await advanceNbaPaperGrades(g.Date,[g]);
    assert.equal(sqlite.prepare("SELECT count(*) n FROM dataset_rows WHERE market='Published'").get().n,1);
    const state=await readNbaPaperSlate(g.Date,[g],rows,now);
    assert.ok(state.forecasts.length===1);
    assert.equal(state.finals[0].publishedAt,iso(now));
    assert.equal(state.finals[0].quoteAt,iso(now));
    const later=await readNbaPaperSlate(g.Date,[g],rows,nextTip+120000);
    assert.deepEqual(later.finals,state.finals);
  } finally {
    db.runTursoSql=prev.sql;db.runTursoAtomicSql=prev.atomic;db.readTursoDatasetByDateKeys=prev.rows;Date.now=prev.now;
    for(const key of ['VERCEL_ENV','EZPZ_NBA_COMBINED_SPREAD_FROM','EZPZ_NBA_LINE_FROM','EZPZ_NBA_PUBLIC_GRADES_ENABLED']) {
      if(prev.env[key]===undefined)delete process.env[key];else process.env[key]=prev.env[key];
    }
    sqlite.close();
  }
});

test('NBA delayed current-model save recovers an exact pregame quartet, not a quote persisted after tip',async t=>{
 const d='2026-12-31',nt=Date.parse(d+'T20:00:00Z'),rclock=nt+120000,at=nt-31*60000;
 const g={...game,Date:d,'Game Time':iso(nt),'Game Key':d+'|nba|'+game['Game ID'],Status:'STATUS_IN_PROGRESS'};
 const f={...forecast,date:d,tipoff:iso(nt),lockedAt:iso(nt-34*60000),baseline:{...forecast.baseline,historyThrough:'2026-12-30',margin:-4}};
 const quartet=withHistory(fixture({spread:-1.5,opener:2,final:false})).map(row=>({...row,Date:d,'Game Time':iso(nt),'Game Key':g['Game Key'],
  'Source URL':'https://www.scoresandodds.com/nba/consensus-picks?date='+d,'Updated At':iso(at),'Trial Price At':iso(at-20000),'First Tracked At':iso(nt-240*60000)}));
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,payload_json TEXT,source_hash TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index));CREATE TABLE nba_rolling_forecasts(record_id,date_key,game_id,saved_at,payload_json);`);
 sqlite.function('strftime',{varargs:true},()=>iso(rclock));
 const insert=sqlite.prepare("INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,market,selection,payload_json,imported_at) VALUES('NBA',?,?,?,?,?,?,?,?)");
 const canonical=row=>JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b))));
 insert.run('schedule',1,d,g['Game Key'],'','',JSON.stringify(g),iso(rclock));
 quartet.forEach((r,i)=>insert.run('weekly_market_trends',i+1,d,g['Game Key'],r.Market,r.Selection,canonical(r),iso(nt+1)));
 sqlite.prepare('INSERT INTO nba_rolling_forecasts VALUES (?,?,?,?,?)').run(f.recordId,d,f.gameId,iso(nt-33*60000),JSON.stringify(f));
 const prev={sql:db.runTursoSql,atomic:db.runTursoAtomicSql,rows:db.readTursoDatasetByDateKeys,now:Date.now,env:process.env.VERCEL_ENV,line:process.env.EZPZ_NBA_LINE_FROM,combo:process.env.EZPZ_NBA_COMBINED_SPREAD_FROM};
 t.after(()=>{db.runTursoSql=prev.sql;db.runTursoAtomicSql=prev.atomic;db.readTursoDatasetByDateKeys=prev.rows;Date.now=prev.now;
  for(const [key,v] of [['VERCEL_ENV',prev.env],['EZPZ_NBA_LINE_FROM',prev.line],['EZPZ_NBA_COMBINED_SPREAD_FROM',prev.combo]])if(v===undefined)delete process.env[key];else process.env[key]=v;sqlite.close();});
 process.env.VERCEL_ENV='production';process.env.EZPZ_NBA_LINE_FROM='2026-12-14';delete process.env.EZPZ_NBA_COMBINED_SPREAD_FROM;Date.now=()=>rclock;
 db.runTursoSql=async stmts=>stmts.map(s=>sqlite.prepare(s).all());
 db.runTursoAtomicSql=async stmts=>{sqlite.exec('BEGIN');try{for(const s of stmts)sqlite.exec(s);sqlite.exec('COMMIT');}catch(e){sqlite.exec('ROLLBACK');throw e;}};
 db.readTursoDatasetByDateKeys=async(_sport,table)=>sqlite.prepare("SELECT payload_json FROM dataset_rows WHERE dataset=?").all(table).map(r=>JSON.parse(r.payload_json));
 const read=()=>readNbaPaperSlate(d,[g],quartet,rclock);
 await advanceNbaPaperGrades(d,[g]);assert.equal((await read()).finals.length,0);
 sqlite.prepare("UPDATE dataset_rows SET imported_at=? WHERE dataset='weekly_market_trends'").run(iso(at+1000));
 await advanceNbaPaperGrades(d,[g]);await advanceNbaPaperGrades(d,[g]);
 const result=await read();assert.equal(result.finals.length,1);assert.equal(result.finals[0].recoveredPregame,true);
 assert.equal(result.finals[0].quoteAt,iso(at));assert.equal(result.finals[0].publishedAt,iso(rclock));
 assert(result.finals[0].markets.some(m=>m.pick==='Under 226.5'));
 assert.equal((await readNbaProgressiveRecords(d,rclock)).length,result.finals[0].markets.length);
});
