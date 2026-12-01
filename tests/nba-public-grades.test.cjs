const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),{DatabaseSync}=require('node:sqlite');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const core=require('../lib/marketProjectionTracking.ts'),tracking=require('../lib/marketProjectionStore.ts'),policy=require('../lib/marketProjectionPolicy.ts');
const grades=require('../lib/nbaPublicGrades.ts'),store=require('../lib/nbaPublicGradeStore.ts'),db=require('../lib/tursoStore.ts');
const iso=n=>new Date(n).toISOString(),tip=Date.parse('2035-12-02T00:00:00Z'),date='2035-12-01',quote=tip-18*60000,lock=quote-3600000,active=iso(lock-60000);
function fixture(final=true,margin=10,spreadLine=-5,returnVersion,quoteAt=quote){
 const quote=quoteAt, lock=quote-3600000;
 const home='Boston Celtics',away='Miami Heat',gid='401001';
 const game={Date:date,'Game ID':gid,'Game Key':`${date}|nba|${gid}`,'Game Time':iso(tip),'Away Team':away,'Home Team':home,'Away Team ID':'14','Home Team ID':'2',Status:'STATUS_SCHEDULED',Completed:'FALSE',Source:'ESPN NBA schedule; ScoresAndOdds market lines'};
 const reportTeam=(team,side)=>({team,confirmed:false,starters:Array.from({length:5},(_,i)=>side+i),players:Array.from({length:5},(_,i)=>({player_id:side+i,name:side+' Player '+i,status:'AVAILABLE'}))});
 const report={provider:'RotoWire',date,source_url:'https://www.rotowire.com/basketball/nba-lineups.php',fetched_at:iso(lock-60000),games:[{away:reportTeam(away,'a'),home:reportTeam(home,'h')}]};
 const selected={away_team:away,home_team:home,away_score:(230-margin)/2,home_score:(230+margin)/2,total:230,fair_home_spread:-margin,baseline_home_margin:margin-1,lineup_margin_change:1,baseline_total:228,lineup_total_change:2,availability_mode:'rotowire_html',availability_as_of:report.fetched_at,as_of:iso(lock),spread_grade:'Pass',total_grade:'Pass',spread_probability_estimate:0.1,total_probability_estimate:0.1};
 const verification={game_id:gid,tipoff:iso(tip),status:'STATUS_SCHEDULED',state:'pre',completed:false,time_valid:true,period:0,source:{observed_at:iso(lock)},away:{name:away,espn_team_id:'14'},home:{name:home,espn_team_id:'2'}};
 const native={schema:'nba-prospective-lock-v1',record_id:'b'.repeat(64),record_sha256:'a'.repeat(64),game_id:gid,model_version:returnVersion || 'nba-v0.5-market-grades-2026-10-22+nba-auto-rotowire-html-v1-pregame',locked_at:iso(lock),cutoff:iso(lock),tipoff:iso(tip),research_only:true,eligible_for_posting:false,selected,verification,
 inputs:{context:{game_id:gid,tipoff:iso(tip),as_of:iso(lock)},availability_provenance:{mode:'rotowire_html',injury_verified:true,report},scenarios:[{away:{players:[{player_id:'a0',minutes:48}]},home:{players:[{player_id:'h0',minutes:48}]}}],live_provenance:{game:verification,identity:{away:{1:'a0'},home:{2:'h0'}},rosters:{away:{source:{observed_at:iso(lock)}},home:{source:{observed_at:iso(lock)}}},recent:{away:{games:[]},home:{games:[]}}}}};
 const source={...selected,recordId:native.record_id,gameId:gid,modelVersion:native.model_version,lockedAt:native.locked_at,tipoff:native.tipoff};
 const base=core.normalizeProjectionBaseline('NBA',source,date,source.tipoff);
 const quartet=['Spread','Total'].flatMap(market=>[true,false].map(primary=>{
 const h=[{snapshotTime:iso(lock),line:market==='Spread'?-4:215,betsPct:50,moneyPct:50},{snapshotTime:iso(quote),line:market==='Spread'?spreadLine:216,betsPct:60,moneyPct:70}].map(p=>primary?p:{...p,line:market==='Spread'?-p.line:p.line,betsPct:100-p.betsPct,moneyPct:100-p.moneyPct});
 const p=h.at(-1),selection=market==='Spread'?primary?home:away:primary?'Over':'Under';
 return {...game,Market:market,Selection:selection,Side:market==='Total'?selection:'',Line:String(p.line),'Current Bets %':String(p.betsPct),'Current Handle %':String(p.moneyPct),'Updated At':iso(quote),'Frozen At':final?iso(quote):'','Snapshot Status':final?'FINAL_PREGAME':'LIVE',Source:'ScoresAndOdds','Source URL':`https://www.scoresandodds.com/nba/consensus-picks?date=${date}`,'Details JSON':JSON.stringify({movementHistory:h})};
 }));
 const trackingActivation={sport:'NBA',policy:policy.MARKET_PROJECTION_POLICY,modelVersion:policy.trackingModelVersion('NBA'),activatedAt:active,gradingStatus:'ungraded'};
 const inputs=core.projectionTrackingInputs(base,quartet,quote);
 const forecast=core.buildMarketTrackedProjection(base,inputs,trackingActivation,quote,tracking.projectionDigest(core.projectionFingerprint(base,inputs)),undefined,true);
 return {game,evidence:{forecast,native,nativeJson:JSON.stringify(native),quartet,trackingActivation}};
}
test('exact unrounded full-edge thresholds, including both signs and just below boundaries',()=>{
 for(const [market,b,a] of [['Spread',4,6],['Total',5,7]])for(const sign of [-1,1]){
 assert.equal(grades.nbaGradeTier(market,sign*(b-1e-12)),null);assert.equal(grades.nbaGradeTier(market,sign*b),'B');assert.equal(grades.nbaGradeTier(market,sign*(a-1e-12)),'B');assert.equal(grades.nbaGradeTier(market,sign*a),'A');}
 assert.equal(grades.nbaGradeTier('Spread',NaN),null);
});
test('native Pass and low probability do not gate; saved original adjustment is multiplied once and sides follow the full edge',()=>{
 for(const final of [true,false]){
 const {game,evidence:e}=fixture(final),card=grades.nbaGradeCard(game,e,active,quote);assert(card);const t=e.forecast.market_tracking;
 assert.equal(card.markets.find(m=>m.market==='Total').edge,t.baseline_total+2*t.original_total_shadow.adjustment-e.forecast.market.total);
 const spread=card.markets.find(m=>m.market==='Spread');if(spread)assert.equal(spread.edge,t.baseline_margin+2*t.original_spread_shadow.adjustment+e.forecast.market.home_spread);
 assert.equal(e.forecast.spread_grade,'Ungraded');assert.equal(e.native.selected.spread_grade,'Pass');
 }
});
test('an opposing adjustment may flip a weak native base edge and qualify the opposite side',()=>{
 const {game,evidence}=fixture(true,14,-15),card=grades.nbaGradeCard(game,evidence,active,quote);
 assert(card);const spread=card.markets.find(m=>m.market==='Spread');assert(spread);assert.equal(spread.grade,'A');
 assert.equal(evidence.forecast.market_tracking.baseline_margin+evidence.forecast.market.home_spread,-1);
 assert(spread.edge>0);assert.equal(spread.pick,'Boston Celtics -15');
});
test('missing, future, mismatched and fallback inputs hold publication; no post-tip or retrospective reads',()=>{
 for(const change of [x=>x.evidence.quartet.pop(),x=>x.evidence.quartet[0]['Current Bets %']='',x=>x.evidence.quartet[0]['Home Team ID']='9',x=>x.game.Completed='TRUE',x=>x.game.Status='STATUS_POSTPONED',x=>x.game['Game Time']=iso(tip+60000),x=>x.evidence.forecast.market_tracking.original_total_shadow.adjustment++,x=>x.evidence.native.inputs.availability_provenance.report.fetched_at=iso(quote+1),x=>x.evidence.native.selected.availability_mode='expected_rotation',x=>x.evidence.native.inputs.live_provenance.rosters.home.source.observed_at=iso(quote+1)]){
 const x=fixture();change(x);x.evidence.nativeJson=JSON.stringify(x.evidence.native);assert.equal(grades.nbaGradeCard(x.game,x.evidence,active,quote),null);
 }
 const {game,evidence}=fixture();assert.equal(grades.nbaGradeCard(game,evidence,iso(quote+1),quote),null);assert.equal(grades.nbaGradeCard(game,evidence,active,tip),null);
});
test('existing collector handoff uses real atomic SQLite: activation, seal, publish, idempotency, immutable history and rollback',async()=>{
 const sqlite=new DatabaseSync(':memory:');let clock=lock-60000;
 sqlite.exec('CREATE TABLE dataset_rows(sport TEXT,dataset TEXT,row_index INTEGER,date_key TEXT,game_key TEXT,game TEXT,market TEXT,selection TEXT,result TEXT,payload_json TEXT,source_hash TEXT,snapshot_time TEXT,imported_at TEXT,PRIMARY KEY(sport,dataset,row_index)); CREATE TABLE nba_research_predictions(record_id TEXT PRIMARY KEY,payload_json TEXT);');
 const old={read:db.readTursoDatasetByDateKeys,sql:db.runTursoSql,write:db.runTursoAtomicSql,now:Date.now,env:process.env.VERCEL_ENV,enabled:process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED};
 const sql=s=>s.replaceAll("strftime('%Y-%m-%dT%H:%M:%fZ','now')",`'${iso(clock)}'`);
 db.runTursoSql=async ss=>ss.map(s=>sqlite.prepare(sql(s)).all());
 db.runTursoAtomicSql=async ss=>{sqlite.exec('BEGIN IMMEDIATE');try{ss.forEach(s=>sqlite.exec(sql(s)));sqlite.exec('COMMIT');}catch(e){sqlite.exec('ROLLBACK');throw e;}};
 db.readTursoDatasetByDateKeys=async(s,d,dates)=>sqlite.prepare(`SELECT payload_json FROM dataset_rows WHERE sport=? AND dataset=? AND date_key IN (${dates.map(()=>'?').join(',')})`).all(s,d,...dates).map(r=>JSON.parse(r.payload_json));
 Date.now=()=>clock;process.env.VERCEL_ENV='production';process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED='1';
 const {game,evidence:e}=fixture(),put=(dataset,key,market,selection,payload,dateKey=date)=>sqlite.prepare('INSERT INTO dataset_rows VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('NBA',dataset,1,dateKey,key,'',market,selection,'',JSON.stringify(payload),'',e.forecast.lockedAt,iso(clock));
 try{
 put('schedule',game['Game Key'],'','',game);
 put(policy.MARKET_PROJECTION_ACTIVATION,'activation','','',{ 'Details JSON':JSON.stringify(e.trackingActivation)},'policy');
 const f=e.forecast;put(policy.MARKET_PROJECTION_UPDATES,core.projectionGameKey('NBA',date,f.away_team,f.home_team,f.tipoff),'Final Forecast',f.recordId,{'Details JSON':JSON.stringify(f)});
 for(let i=0;i<4;i++)sqlite.prepare('INSERT INTO dataset_rows VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('NBA','weekly_market_trends',i+1,date,game['Game Key'],'',e.quartet[i].Market,e.quartet[i].Selection,'',JSON.stringify(e.quartet[i]),'',iso(quote),iso(quote));
 sqlite.prepare('INSERT INTO nba_research_predictions VALUES(?,?)').run(e.native.record_id,e.nativeJson);
 assert.equal((await store.advanceNbaPublicGrades(date,[game])).enabled,true);
 clock=quote;await store.advanceNbaPublicGrades(date,[game]);await store.advanceNbaPublicGrades(date,[game]);
 const count=stage=>sqlite.prepare('SELECT COUNT(*) n FROM dataset_rows WHERE dataset=? AND market=?').get(grades.NBA_PUBLIC_GRADE_DATASET,stage).n;
 assert.equal(count('Sealed'),1);assert.equal(count('Published'),0);assert.equal((await store.readPublicNbaGrades(date,[game])).length,0);
 clock=tip-14*60000;await store.advanceNbaPublicGrades(date,[game]);await store.advanceNbaPublicGrades(date,[game]);assert.equal(count('Published'),1);
 const published=await store.readPublicNbaGrades(date,[game]);assert.equal(published.length,1);
 const before=JSON.stringify(published);process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED='0';clock=tip+60000;await store.advanceNbaPublicGrades(date,[game]);
 assert.equal(JSON.stringify(await store.readPublicNbaGrades(date,[{...game,Status:'STATUS_FINAL',Completed:'TRUE'}])),before);
 assert.equal((await store.readPublicNbaGrades(date,[{...game,'Game Time':iso(tip+60000)}])).length,0);
 assert.equal((await store.readPublicNbaGrades(date,[{...game,Status:'STATUS_POSTPONED'}])).length,0);
 assert.equal((await store.readPublicNbaGrades('2035-11-30',[game])).length,0);
 // Same prepared SQL arriving after its deadline cannot write, even if JS validation happened earlier.
 sqlite.exec(`DELETE FROM dataset_rows WHERE dataset='${grades.NBA_PUBLIC_GRADE_DATASET}' AND market='Published'`);
 const card=grades.nbaGradeCard(game,e,active,quote);await db.runTursoAtomicSql([store.nbaGradeInsert(card,'Published')]);assert.equal(count('Published'),0);
 // A publish without its predecision seal cannot mint a historical grade.
 sqlite.exec(`DELETE FROM dataset_rows WHERE dataset='${grades.NBA_PUBLIC_GRADE_DATASET}' AND market='Sealed'`);clock=tip-14*60000;
 await db.runTursoAtomicSql([store.nbaGradeInsert(card,'Published')]);assert.equal(count('Published'),0);
 process.env.VERCEL_ENV='preview';assert.equal(await store.activateNbaPublicGrades(),null);
 }finally{db.readTursoDatasetByDateKeys=old.read;db.runTursoSql=old.sql;db.runTursoAtomicSql=old.write;Date.now=old.now;for(const [k,v] of [['VERCEL_ENV',old.env],['EZPZ_NBA_PUBLIC_GRADES_ENABLED',old.enabled]])v===undefined?delete process.env[k]:process.env[k]=v;sqlite.close();}
});
module.exports={fixture};

test('NBA Pending follows each adjusted market, the corroborated quote, and the publication boundary',()=>{
 const {pendingBasketballGrades}=require('../lib/pendingBasketballGrades.ts');
 const run=(margin,spreadLine,opts={})=>{
  const {game,evidence:e}=fixture(false,margin,spreadLine);
  const q=e.quartet.map(r=>({...r,'Market Policy':'nba-scoresandodds-v1'}));
  const f=e.forecast,b=f.market_tracking.baseline.original;
  const before=JSON.stringify([f,q,b]);
  const rows=pendingBasketballGrades('NBA',date,[{...game,...opts.game}],opts.rows?opts.rows(q):q,
   opts.forecasts?opts.forecasts(f):[f],opts.bases?opts.bases(b):[b],opts.published||[],opts.now??quote);
  assert.equal(JSON.stringify([f,q,b]),before);return rows;
 };
 const spread=(rows)=>rows[0]?.markets.find(m=>m.market==='Spread');
 const e=spread(run(10,-5));
 assert.ok(e);
 const selectedMargin=10-e.edge;
 assert.equal(spread(run(selectedMargin+6.01,-5)).grade,'A');
 assert.equal(spread(run(selectedMargin+4.02,-5)).grade,'B');
 assert.equal(spread(run(selectedMargin+3.99,-5)),undefined);
 assert.match(spread(run(selectedMargin-6.01,-5)).pick,/Miami Heat \+5/);
 assert(run(selectedMargin+3.99,-5)[0].markets.some(m=>m.market==='Total'));
 assert.equal(run(10,-5,{published:[{gameId:'401001'}]}).length,0);
 assert.equal(run(10,-5,{now:tip-12*60000}).length,0);
 assert.equal(run(10,-5,{game:{Status:'STATUS_IN_PROGRESS'}}).length,0);
 for(const bad of [q=>q.slice(1),q=>q.map(r=>({...r,Source:'unknown'})),q=>q.map(r=>({...r,'Game ID':'other'})),
   q=>q.map((r,i)=>i?r:{...r,Line:String(+r.Line+0.5)}),q=>q.map(r=>({...r,'Updated At':iso(quote+1)}))])
   assert.equal(run(10,-5,{rows:bad}).length,0);
 assert.equal(run(10,-5,{bases:()=>[]}).length,0);
 assert.equal(run(10,-5,{forecasts:f=>[f,{...f,lockedAt:iso(quote+1),market_tracking:null}],now:quote+1}).length,0);
 assert(run(10,-5,{now:quote+60000,rows:q=>q.map(r=>({...r,'Updated At':iso(quote+60000)}))}).length);
});

test('a conditional rotation can qualify while fresh and cannot freeze or persist into the near-tip window',()=>{
 const {NBA_CONDITIONAL_RETURN_VERSION:v,workloadExpiry,workloadLineupValid}=require('../lib/nbaConditionalWorkload.ts');
 const {pendingBasketballGrades}=require('../lib/pendingBasketballGrades.ts');
 const at=tip-50*60000;
 const {game,evidence:e}=fixture(false,18,-5,v,at),f=e.forecast,base=f.market_tracking.baseline.original;
 const q=e.quartet.map(r=>({...r,'Market Policy':'nba-scoresandodds-v1'}));
 const get=now=>pendingBasketballGrades('NBA',date,[game],q,[f],[base],[],now);
 assert.equal(get(at)[0].markets[0].grade,'A');
 assert.equal(get(at)[0].expiresAt,tip-45*60000);
 assert.equal(get(tip-45*60000).length,0);
 assert.equal(workloadExpiry(f),tip-45*60000);
 assert.throws(()=>fixture(true,18,-5,v),/new near-tip rotation/);
 assert.equal(tracking.mergeTrackedBasketballForecasts([base],[f],e.trackingActivation,tip-45*60000).length,0);
 assert.equal(grades.nbaGradeCard(game,e,active,tip-14*60000),null);
 const l={gameId:game['Game ID'],date,tipoff:iso(tip),observedAt:iso(at),source:'RotoWire',
  away:{team:'Away',starters:Array.from({length:5},(_,i)=>({id:'a'+i,name:'Away '+i,status:'UNKNOWN'})),injuries:[]},
  home:{team:'Home',starters:Array.from({length:5},(_,i)=>({id:'h'+i,name:'Home '+i,status:'UNKNOWN'})),injuries:[]}};
 const n={...base,lineup:l}, changed=structuredClone(l); changed.observedAt=iso(at+100);
 assert.equal(workloadLineupValid(n,[changed]),true);
 changed.away.injuries=[{id:'a0',status:'OUT'}];assert.equal(workloadLineupValid(n,[changed]),false);
});
