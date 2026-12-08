const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),ts=require('typescript'),{DatabaseSync}=require('node:sqlite');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {nbaPaperDecision,nbaPaperWindow,nbaPaperQuote,NBA_ROLLING_VERSION}=require('../lib/nbaPaperGrades.ts');
const {advanceNbaPaperGrades,readNbaPaperSlate}=require('../lib/nbaPaperGradeStore.ts');
const {projectionGradeDecision,projectionMarketBadge}=require('../lib/projectionGradeBadge.ts');
const db=require('../lib/tursoStore.ts');
const iso=t=>new Date(t).toISOString();
const tip=Date.parse('2035-12-08T01:00:00Z');
const near=n=>tip-n*60000;
const identity={gameId:'401937105',date:'2035-12-07',away:'Brooklyn Nets',home:'Chicago Bulls',awayId:'17',homeId:'4',tipoff:iso(tip)};
const game={Date:identity.date,'Game ID':identity.gameId,'Game Time':identity.tipoff,'Game Key':`${identity.date}|nba|${identity.gameId}`,
  'Away Team':identity.away,'Home Team':identity.home,'Away Team ID':identity.awayId,'Home Team ID':identity.homeId,Status:'STATUS_SCHEDULED',Completed:'FALSE',
  Source:'ESPN NBA schedule; ScoresAndOdds market lines'};
const forecast={...identity,version:NBA_ROLLING_VERSION,recordId:'a'.repeat(64),lockedAt:iso(near(35)),injury:null,
  baseline:{margin:5.173,total:235.0413,pace:99,seasonProgress:.2666666667,historyThrough:'2035-12-06',historyGames:2800}};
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
  const injury={reportAt:iso(near(40)),url:'https://ak-static.cms.nba.com/referee/injury/Injury-Report_2035-12-07_06_00PM.pdf',impactMonth:'2035-12-01',sha256:'b'.repeat(64),
    weighted:{margin:.2,total:1},questionableIn:{margin:.2,total:1},questionableOut:{margin:.2,total:1}};
  const nearEven={...q,homeSpread:0,openingHomeSpread:0,total:233.5,prices:{home:assume,away:assume,over:assume,under:assume}};
  const input={...forecast,injury,baseline:{...forecast.baseline,seasonProgress:0}};
  assert.deepEqual(nbaPaperDecision(input,nearEven).markets.map(m=>[m.grade,m.rules]),[['B',['Injury confirmation']]]);
  assert.deepEqual(nbaPaperDecision({...forecast,injury},q).markets[0].rules,['Totals reversal','Injury confirmation']);
  assert.deepEqual(nbaPaperDecision({...input,injury:{...injury,reportAt:iso(near(10))}},nearEven).markets,[]);
});

test('SQLite publishes an exact pregame receipt and feeds the existing Projections badge',async()=>{
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE dataset_rows(sport,dataset,row_index INTEGER,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at,PRIMARY KEY(sport,dataset,row_index));
    CREATE TABLE nba_rolling_forecasts(record_id,date_key,game_id,saved_at,payload_json);`);
  let now=near(17), dbNow=now;
  sqlite.function('strftime',{varargs:true},()=>iso(dbNow));
  const quartet=fixture(), insert=sqlite.prepare('INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,market,selection,payload_json) VALUES (?,?,?,?,?,?,?,?)');
  const canonical=row=>JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a],[b])=>a.localeCompare(b))));
  const setGame=g=>sqlite.prepare("UPDATE dataset_rows SET payload_json=? WHERE dataset='schedule'").run(JSON.stringify(g));
  insert.run('NBA','schedule',1,identity.date,game['Game Key'],'','',JSON.stringify(game));
  quartet.forEach((r,i)=>insert.run('NBA','public_split_snapshots',i+1,identity.date,game['Game Key'],r.Market,r.Selection,canonical(r)));
  sqlite.prepare('INSERT INTO nba_rolling_forecasts VALUES (?,?,?,?,?)').run(forecast.recordId,identity.date,identity.gameId,iso(near(34)),JSON.stringify(forecast));
  const previous={sql:db.runTursoSql,atomic:db.runTursoAtomicSql,rows:db.readTursoDatasetByDateKeys,now:Date.now,env:process.env.VERCEL_ENV,flag:process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED};
  db.runTursoSql=async stmts=>stmts.map(s=>sqlite.prepare(s).all());
  db.runTursoAtomicSql=async stmts=>{sqlite.exec('BEGIN IMMEDIATE');for(const s of stmts)sqlite.exec(s);sqlite.exec('COMMIT');};
  db.readTursoDatasetByDateKeys=async()=>quartet;
  Date.now=()=>now;
  delete process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED;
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
    await advance();
    assert.deepEqual(badge(await read()),{grade:'A',pending:true});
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
    const state=await read();
    assert.deepEqual(badge(state),{grade:'A',pending:false});
    assert.equal(state.finals.length,1);
    assert.equal(state.finals[0].publishedAt,iso(now));
    assert.equal(state.forecasts[0].total_pick,'Under 226.5');
    now=dbNow=tip+3*3600000;
    const settled=await read([{...game,Status:'STATUS_FINAL',Completed:'TRUE','Away Score':'118','Home Score':'91','Result Updated':iso(now-1000)}]);
    assert.deepEqual(badge(settled,false),{grade:'A',pending:false});
    assert.equal(settled.forecasts[0].totalResult,'WIN');
    assert.deepEqual((await read([{...game,Status:'STATUS_POSTPONED'}])).finals,[]);
  } finally {
    Object.assign(db,{runTursoSql:previous.sql,runTursoAtomicSql:previous.atomic,readTursoDatasetByDateKeys:previous.rows});
    Date.now=previous.now;
    for(const [k,v] of [['VERCEL_ENV',previous.env],['EZPZ_NBA_PUBLIC_GRADES_ENABLED',previous.flag]]) v===undefined?delete process.env[k]:process.env[k]=v;
    sqlite.close();
  }
});
