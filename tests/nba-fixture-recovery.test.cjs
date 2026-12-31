const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const load=require('./load-typescript.cjs');
const {nbaRevisedFixture,nbaFixtureRevisionSql,nbaRevisionWitness}=load(path.join(__dirname,'../lib/nbaFixtureRecovery.ts'));
const {advanceNbaMarkets}=load(path.join(__dirname,'../lib/nbaMarketCore.ts'));
const date='2026-12-31',tip='2026-12-31T22:00:00.000Z',newTip='2026-12-31T23:00:00.000Z',observed=Date.parse('2026-12-31T22:10:00Z');
const old={Date:date,'Game ID':'401910999','Game Key':date+'|nba|401910999','Game Time':tip,Game:'A @ H',
 'Away Team':'A','Home Team':'H','Away Team ID':'1','Home Team ID':'2',Status:'STATUS_SCHEDULED',Completed:'FALSE',Source:'ESPN NBA schedule; ScoresAndOdds market lines'};
const next={...old,'Game Time':newTip},iso=n=>new Date(n).toISOString();
const priorAt='2026-12-31T21:45:00.000Z';
const oldQuotes=[['Spread','A',1.5,40,45],['Spread','H',-1.5,60,55],['Total','Over',214.5,45,45],['Total','Under',214.5,55,55]].map(([market,selection,line,bets,money])=>({...old,Source:'ScoresAndOdds',Market:market,Selection:selection,Line:String(line),'Snapshot Status':'FINAL_PREGAME','Frozen At':priorAt,'Updated At':priorAt,'First Tracked At':priorAt,
 'Opening Line':String(line),'Opening Bets %':String(bets),'Opening Handle %':String(money),'Current Bets %':String(bets),'Current Handle %':String(money),
 'Details JSON':JSON.stringify({movementHistory:[{snapshotTime:priorAt,line,odds:'-110',betsPct:bets,moneyPct:money}]})}));
function setup(){
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,payload_json TEXT,source_hash TEXT,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index))");
 const add=(dataset,row,i=1)=>db.prepare("INSERT INTO dataset_rows VALUES('NBA',?,?,?,?,?,?,?,?,?,?,?,?)").run(dataset,i,JSON.stringify(row),'',row.Date,row['Game Key'],row.Game,row.Market||'',row.Selection||'','',priorAt,priorAt);
 add('schedule',old);oldQuotes.forEach((r,i)=>{add('weekly_market_trends',r,i+1);add('public_split_snapshots',r,i+1);add('odds_snapshot',r,i+1)});
 add('nba_selective_paper_grades_v1',{...old,Market:'Published',Selection:'old-sealed'});
 add('market_projection_updates',{...old,Market:'Final Forecast'});
 add('weekly_market_trends',{...old,'Game Key':date+'|nba|9'},5);
 return db;
}
test('a confirmed later or earlier unstarted tip rotates only that fixture; prior evidence remains exact and new quotes can lock',()=>{
 const db=setup();const tx=nbaFixtureRevisionSql(old,next,observed),clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
 for(const sql of tx.statements)db.exec(sql.replaceAll(clock,"'2026-12-31T22:10:05.000Z'"));
 const active=JSON.parse(db.prepare("SELECT payload_json FROM dataset_rows WHERE dataset='schedule'").get().payload_json);
 assert.equal(active['Game Time'],newTip);assert.equal(active['Fixture Revision'],tx.revision);
 assert.equal(db.prepare("SELECT count(*) n FROM dataset_rows WHERE dataset='weekly_market_trends'").get().n,1);
 assert.equal(db.prepare("SELECT count(*) n FROM dataset_rows WHERE dataset='odds_snapshot'").get().n,4);
 assert.equal(db.prepare("SELECT count(*) n FROM nba_fixture_superseded_rows_v1").get().n,9);
 assert.equal(db.prepare("SELECT count(*) n FROM dataset_rows WHERE dataset='nba_selective_paper_grades_v1'").get().n,0);
 const pregame=Date.parse(newTip)-15*60000;
 const incoming=oldQuotes.map(r=>({...r,'Game Time':newTip,'Updated At':iso(pregame),'Snapshot Status':'LIVE','Frozen At':''}));
 assert.equal(advanceNbaMarkets(incoming,oldQuotes,pregame).finals.length,0);
 const fresh=advanceNbaMarkets(incoming,oldQuotes,pregame,new Set(),new Set([old['Game Key']]));
 assert.equal(fresh.finals.length,4);assert.equal(fresh.finals[0]['Frozen At'],iso(pregame));
 assert.equal(JSON.parse(fresh.finals[0]['Details JSON']).movementHistory[0].snapshotTime,priorAt);
 assert(nbaRevisedFixture(old,{...next,'Game Time':'2026-12-31T21:55:00Z'},Date.parse('2026-12-31T21:15Z')));
 assert(!nbaRevisedFixture({...old,Status:'STATUS_IN_PROGRESS'},next,observed));
 assert(!nbaRevisedFixture({...old,Status:'STATUS_FINAL',Completed:'TRUE'},next,observed));
 assert(!nbaRevisedFixture(old,{...next,'Away Team ID':'3'},observed));
 for(const sql of tx.statements)db.exec(sql.replaceAll(clock,"'2026-12-31T22:10:05.000Z'"));
 assert.equal(db.prepare("SELECT count(*) n FROM nba_fixture_superseded_rows_v1").get().n,9);
});
test('independent exact summary confirms revised clock only while unstarted',()=>{
 const event={id:next['Game ID'],date:newTip,status:{type:{name:'STATUS_SCHEDULED',state:'pre',completed:false}},competitors:[{homeAway:'away',team:{id:'1'},score:'0'},{homeAway:'home',team:{id:'2'},score:'0'}]};
 const payload={header:{id:next['Game ID'],competitions:[event]}};
 assert(nbaRevisionWitness(next,payload,observed));assert(!nbaRevisionWitness(next,payload,Date.parse(newTip)));
 assert(!nbaRevisionWitness(next,{header:{...payload.header,competitions:[{...event,date:tip}]}},observed));
});

test('returning to same tip still needs a newly verified generation',()=>{
 const revisedAt=Date.parse(tip)-15*60000;
 const incoming=oldQuotes.map(r=>({...r,'Fixture Revision':'A-returned','Updated At':iso(revisedAt),'Snapshot Status':'LIVE','Frozen At':''}));
 assert.equal(advanceNbaMarkets(incoming,oldQuotes,revisedAt).finals.length,0);
 const fresh=advanceNbaMarkets(incoming,oldQuotes,revisedAt,new Set(),new Set([old['Game Key']]));
 assert.equal(fresh.finals.length,4);
 assert(fresh.finals.every(r=>r['Fixture Revision']==='A-returned'));
});
test('NBA independently verified adjacent Eastern-date move archives old active generation and keeps old date tombstone',()=>{
 const {nbaRevisedDateFixture,nbaFixtureDateRevisionSql}=load(path.join(__dirname,'../lib/nbaFixtureRecovery.ts'));
 const db=setup(),nextDay='2027-01-01',at=Date.parse('2027-01-01T05:10Z');
 const moved={...next,Date:nextDay,'Game Key':nextDay+'|nba|401910999','Game Time':'2027-01-01T06:00Z'};
 assert(nbaRevisedDateFixture(old,moved,at));
 assert(!nbaRevisedDateFixture({...old,Status:'STATUS_FINAL',Completed:'TRUE'},moved,at));
 assert(!nbaRevisedDateFixture(old,{...moved,'Away Team ID':'99'},at));
 assert(!nbaRevisedDateFixture(old,moved,Date.parse(moved['Game Time'])));
 const tx=nbaFixtureDateRevisionSql(old,moved,at),clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
 for(const sql of tx.statements)db.exec(sql.replaceAll(clock,"'2027-01-01T05:10:01Z'"));
 const rows=db.prepare("SELECT payload_json FROM dataset_rows WHERE dataset='schedule' ORDER BY date_key").all().map(x=>JSON.parse(x.payload_json));
 assert.equal(rows.length,2);assert.equal(rows[0].Status,'STATUS_POSTPONED');assert.equal(rows[0]['Rescheduled To'],nextDay);
 assert.equal(rows[1]['Fixture Revision'],tx.revision);assert.equal(rows[1]['Game Time'],moved['Game Time']);
 assert.equal(db.prepare("SELECT count(*) n FROM dataset_rows WHERE dataset='weekly_market_trends'").get().n,1);
 assert.equal(db.prepare("SELECT count(*) n FROM dataset_rows WHERE dataset='odds_snapshot'").get().n,4);
 assert.equal(db.prepare("SELECT count(*) n FROM dataset_rows WHERE dataset='market_projection_updates'").get().n,1);
 assert.equal(db.prepare("SELECT count(*) n FROM nba_fixture_superseded_rows_v1").get().n,9);
 for(const sql of tx.statements)db.exec(sql.replaceAll(clock,"'2027-01-01T05:10:02Z'"));
 assert.equal(db.prepare("SELECT count(*) n FROM nba_fixture_superseded_rows_v1").get().n,9);
});
test('NBA adjacent-day move will not supersede settled record or an already populated destination',()=>{
 const {nbaFixtureDateRevisionSql}=load(path.join(__dirname,'../lib/nbaFixtureRecovery.ts'));
 const db=setup(),nextDay='2027-01-01',at=Date.parse('2027-01-01T05:10Z');
 const moved={...next,Date:nextDay,'Game Key':nextDay+'|nba|401910999','Game Time':'2027-01-01T06:00Z'};
 db.exec("UPDATE dataset_rows SET result='W' WHERE dataset='nba_selective_paper_grades_v1'");
 const tx=nbaFixtureDateRevisionSql(old,moved,at),clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
 for(const sql of tx.statements)db.exec(sql.replaceAll(clock,"'2027-01-01T05:10:01Z'"));
 assert.equal(db.prepare("SELECT count(*) n FROM dataset_rows WHERE dataset='schedule'").get().n,1);
 assert.equal(db.prepare("SELECT count(*) n FROM dataset_rows WHERE dataset='weekly_market_trends'").get().n,5);
});
test('ordinary NBA schedule and market writes cannot recreate an archived old-date generation',async()=>{
 const {nbaFixtureDateRevisionSql}=load(path.join(__dirname,'../lib/nbaFixtureRecovery.ts'));
 const db=setup(),day='2027-01-01',at=Date.parse('2027-01-01T05:10Z'),moved={...next,Date:day,'Game Key':day+'|nba|401910999','Game Time':'2027-01-01T06:00Z'};
 db.exec("CREATE TABLE dataset_manifest(sport TEXT,dataset TEXT,source_workbook TEXT,source_worksheet TEXT,headers_json TEXT,row_count INTEGER,imported_at TEXT,source_kind TEXT,PRIMARY KEY(sport,dataset))");
 const tx=nbaFixtureDateRevisionSql(old,moved,at),clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
 for(const sql of tx.statements)db.exec(sql.replaceAll(clock,"'2027-01-01T05:10:01Z'"));
 const api={},ts=require('typescript'),fs=require('fs'),vm=require('vm');
 const content=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../lib/nbaMarketStore.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(content,{exports:api,require:name=>name==='./tursoStore'?{
  readTursoDatasetByDateKeys:async(s,d,ds)=>db.prepare('SELECT payload_json,date_key FROM dataset_rows WHERE sport=? AND dataset=?').all(s,d).filter(r=>ds.includes(r.date_key)).map(r=>JSON.parse(r.payload_json)),
  runTursoAtomicSql:async ss=>{for(const sql of ss)db.exec(sql)},invalidateTursoDatasetReadCache:()=>{}
 }:load(path.join(__dirname,'../lib/nbaMarketCore.ts'))});
 await api.saveNbaMarketRows('schedule',[old]);
 await api.saveNbaMarketRows('weekly_market_trends',oldQuotes);
 const oldSchedule=JSON.parse(db.prepare("SELECT payload_json FROM dataset_rows WHERE dataset='schedule' AND date_key=?").get(date).payload_json);
 assert.equal(oldSchedule.Status,'STATUS_POSTPONED');
 assert.equal(db.prepare("SELECT count(*) n FROM dataset_rows WHERE dataset='weekly_market_trends'").get().n,1);
});
