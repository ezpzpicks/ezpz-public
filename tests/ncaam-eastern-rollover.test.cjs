const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const ts = require('typescript');
const load = require('./load-typescript.cjs');
const root = path.join(__dirname, '..');
const readModule = (file, imports = {}, Clock = Date) => {
  const exports = {};
  const output = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(output, {exports, Date:Clock, Intl, URL, AbortSignal, console: {warn(){}, error(){}},
    require: id => ['./gameRecoveryDiagnostics','./pregameFinalWindow'].includes(id)?load(path.join(root,'lib',id.slice(2)+'.ts')):imports[id] || {}});
  return exports;
};
const core = load(path.join(root,'lib/ncaamMarketCore.ts'));
const {bucketNcaamEspnSchedule,createNcaamEspnScheduleReader} =
  readModule('lib/ncaamEspnSchedule.ts', {'./ncaamMarketCore': core, './ncaamConferenceHybrid':load(path.join(root,'lib/ncaamConferenceHybrid.ts'))});
const first = '2026-11-24', second = '2026-11-25';
const now = Date.parse('2026-11-24T12:00:00Z');
const game = (id, date, completed = false) => {
  const status = {type: {state: completed ? 'post' : 'pre', name: completed ? 'STATUS_FINAL' : 'STATUS_SCHEDULED', completed}};
  return {id, season: {year: 2027, type: 2}, timeValid: true, competitions: [{date, status, neutralSite: true, competitors:[
    {homeAway:'away', team:{id:'2250', displayName:'Gonzaga Bulldogs'}, score:completed ? '96' : undefined},
    {homeAway:'home', team:{id:'2306', displayName:'Kansas State Wildcats'}, score:completed ? '90' : undefined},
  ]}]};
};
const normal = game('401927398','2026-11-24T15:00:00Z'), rollover = game('401909800','2026-11-25T05:30:00Z');
const wrap = events => ({events});
const parseDate = url => new URL(url).searchParams.get('dates').replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3');
const makeReader = (boards, calls = []) => createNcaamEspnScheduleReader(async url => {
  const date = parseDate(url); calls.push(date);
  return boards[date] == null ? {ok:false,status:503} : {ok:true,json:async()=>wrap(boards[date])};
});
test('provider slate buckets a midnight Eastern game without rejecting the valid current day', () => {
  assert.throws(() => core.normalizeNcaamSlate(wrap([normal, rollover]), first), /Eastern date/);
  const days = bucketNcaamEspnSchedule(wrap([normal, rollover]), first);
  assert.equal(days.get(first)[0].gameId, normal.id);
  assert.equal(days.get(second)[0].gameId, rollover.id);
  assert.equal(days.get(second)[0].date, second);
  assert.throws(() => bucketNcaamEspnSchedule(wrap([normal, {...rollover,id:'not-an-id'}]),first), /identity/);
  assert.throws(() => bucketNcaamEspnSchedule(wrap([normal,normal]),first), /Duplicate/);
  assert.throws(() => bucketNcaamEspnSchedule(wrap([game('1','2026-11-26T14:00:00Z')]),first), /outside/);
});
test('next Eastern slate recovers omitted game, dedupes agreement, protects finals, rejects conflicts', async () => {
  const calls=[];
  const boards = {[first]:[normal,rollover],[second]:[],'2026-11-23':[]};
  const read = makeReader(boards,calls);
  assert.equal((await read(first)).following[0].gameId, rollover.id);
  assert.equal((await read(second)).games[0].gameId, rollover.id);
  assert.equal(calls.filter(d=>d===first).length,1);
  const previousFinal = game(rollover.id,'2026-11-25T05:30:00Z',true);
  const duplicated = await makeReader({[first]:[previousFinal],[second]:[rollover]})(second);
  assert.equal(duplicated.games.length,1);
  assert.equal(duplicated.games[0].status,'STATUS_FINAL');
  const conflict = await makeReader({[first]:[rollover],[second]:[game(rollover.id,'2026-11-25T06:30:00Z'),game('401927399','2026-11-25T18:00:00Z')]})(second);
  assert.match(conflict.warning,/Conflicting/);
  assert.equal(conflict.games.map(g=>g.gameId).join(),'401927399');
  const wrongDay = await makeReader({[first]:[rollover],[second]:[game(rollover.id,'2026-11-24T20:30:00Z')]})(second);
  assert.match(wrongDay.warning,/Conflicting/);
  assert.equal(wrongDay.games.length,0);
  const unrelatedEarlier = game(normal.id,'2026-11-24T14:00:00Z');
  const unrelatedLater = game(normal.id,'2026-11-24T15:30:00Z');
  const unaffected = await makeReader({[first]:[unrelatedEarlier,rollover],[second]:[unrelatedLater]})(second);
  assert.equal(unaffected.games[0].gameId,rollover.id);
});
test('persisted entry point recovers prior pending schedule even if current provider is down', async () => {
  const final = game('401920721','2026-11-24T03:00:00Z',true);
  const reader = makeReader({'2026-11-23':[final],'2026-11-22':[]});
  const writes=[];
  const stores = {saveNcaamMarketRows:async(dataset,rows)=>{writes.push({dataset,rows});}};
  const pendingState = {version:'v',season:'2026',teamHistory:[],leaderboard:[],pendingDates:['2026-11-23'],archiveDates:[],tests:{}};
  const turso = {readTursoDatasetByDateKeys:async(_sport,dataset)=>dataset==='analysis'?[{'Details JSON':JSON.stringify(pendingState)}]:[]};
  const analysis = readModule('lib/ncaamAnalysis.ts',{
    './ncaamAnalysisCore':{ncaamSeason:()=> '2026',NCAAM_ANALYSIS_VERSION:'v'},
    './ncaamTrendLeaderboard':{NCAAM_ANALYSIS_TAB:'analysis'},
    './ncaamMarketStore': stores, './tursoStore':turso,
  });
  const market = readModule('lib/ncaamMarket.ts',{
    './ncaamMarketCore':core,'./ncaamAnalysis':analysis,
    './scoresAndOddsBettingSplits':{loadScoresAndOddsConsensus:async()=>({splits:[]})},
    './ncaamEspnSchedule':{createNcaamEspnScheduleReader:()=>reader},
  });
  await assert.rejects(()=>market.collectNcaamMarket({persist:false,now}), /2026-11-24: 503/);
  assert.equal(writes.length,0);
  await assert.rejects(()=>market.collectNcaamMarket({persist:true,now}), /2026-11-24: 503/);
  assert.equal(writes.length,1);
  assert.equal(writes[0].dataset,'schedule');
  assert.equal(writes[0].rows[0].Date,'2026-11-23');
  assert.equal(writes[0].rows[0].Status,'STATUS_FINAL');
  assert.equal(writes[0].rows[0]['Away Score'],'96');
});

test('schedule and posted-game storage never let stale status regress a saved final', async () => {
  const final = {Date:'2026-11-23','Game Key':'2026-11-23|ncaam|123','Game ID':'123',Status:'STATUS_FINAL',Completed:'TRUE',
    'Away Score':'96','Home Score':'90'};
  const stale = {...final,Status:'STATUS_SCHEDULED',Completed:'FALSE','Away Score':'','Home Score':''};
  const commits=[];
  let existing=[final];
  const store=readModule('lib/ncaamMarketStore.ts',{
    './ncaamMarketCore':core,
    './tursoStore':{readTursoDatasetByDateKeys:async()=>existing,runTursoAtomicSql:async sql=>commits.push(sql),
      invalidateTursoDatasetReadCache(){}},
  });
  for (const dataset of ['schedule','posted_games']) await store.saveNcaamMarketRows(dataset,[stale]);
  assert.equal(commits.length,0);
  existing=[];
  await store.saveNcaamMarketRows('schedule',[stale]);
  assert.match(commits[0][1], /AND NOT .*STATUS_FINAL.*TRUE/);
  existing=[stale];
  await store.saveNcaamMarketRows('schedule',[final]);
  assert.doesNotMatch(commits[1][1], /AND NOT \(COALESCE.*STATUS_FINAL/);
});

test('scoreboard conference evidence stays bound to the event and rejects contradictory adjacent copies', async () => {
  const matchup = structuredClone(rollover);
  matchup.competitions[0].competitors[0].team.conferenceId=29;
  matchup.competitions[0].competitors[1].team.conferenceId="8";
  const event = (await makeReader({[first]:[matchup],[second]:[]})(second)).games[0];
  assert.equal(event.conferenceEvidence.providerDate,first);
  assert.equal(event.conferenceEvidence.season,2027);
  assert.equal(event.conferenceEvidence.gameId,matchup.id);
  assert.equal(event.conferenceEvidence.awayTeamId,"2250");
  assert.equal(event.conferenceEvidence.homeTeamId,"2306");
  assert.equal(event.conferenceEvidence.awayConferenceId,"29");
  assert.equal(event.conferenceEvidence.homeConferenceId,"8");
  const conflicting=structuredClone(matchup);
  conflicting.competitions[0].competitors[0].team.conferenceId="7";
  const unverified=(await makeReader({[first]:[matchup],[second]:[conflicting]})(second)).games[0];
  assert.equal(unverified.conferenceEvidence.awayConferenceId,null);
  assert.equal(unverified.conferenceEvidence.homeConferenceId,null);
});

 test('malformed and duplicate ESPN events quarantine only affected IDs in the real reader', async()=>{
 const bad = game('401927400','bad');
 const result=await makeReader({[first]:[normal,rollover,bad,rollover],'2026-11-23':[]})(first);
 assert.equal(result.games.map(g=>g.gameId).join(),normal.id);
 assert.equal(result.following.length,0);
 assert.match(result.warning,/401927400.*identity/);
 assert.match(result.warning,/401909800.*Duplicate/);
});

test('collector persists valid paired receipts and skips corrupt history and malformed markets without deleting old rows', async()=>{
  const date=first, quote=Date.parse('2026-11-24T14:45:00Z');
  const valid=normal, corrupt=game('401927401','2026-11-24T15:00:00Z'), missing=game('401927402','2026-11-24T15:00:00Z');
  corrupt.competitions[0].competitors[0].team={id:'87',displayName:'Notre Dame Fighting Irish'};
  corrupt.competitions[0].competitors[1].team={id:'222',displayName:'Villanova Wildcats'};
  missing.competitions[0].competitors[0].team={id:'150',displayName:'Duke Blue Devils'};
  missing.competitions[0].competitors[1].team={id:'153',displayName:'North Carolina Tar Heels'};
  const all=await makeReader({[date]:[valid,corrupt,missing],'2026-11-23':[]})(date);
  const splits=(event)=> {
    const [a,h]=event.competitions[0].competitors.map(c=>c.team.displayName);
    return [['Spread',a,3,40,60],['Spread',h,-3,60,40],['Total','Over',145,60,45],['Total','Under',145,40,55]].map(([market,selection,line,betsPct,moneyPct])=>({
      date,awayTeam:a,homeTeam:h,selectionTeam:selection,side:market==='Total'?selection:'',market,line,betsPct,moneyPct,sourceUrl:'https://example.test'
    }));
  };
  const old=core.bindNcaamSplits(splits(corrupt),all.games,quote-120000).rows;
  old[0]['Details JSON']='{ broken';
  const writes=[], archived=[], graded=[];
  const scheduleRows=games=>games.map(g=>({Date:g.date,'Game ID':g.gameId,'Game Key':date+'|ncaam|'+g.gameId,'Game Time':g.tipoff}));
  const market=readModule('lib/ncaamMarket.ts',{
    './ncaamFixtureRecovery':{recoverNcaamFixtures:async schedule=>({schedule,rejected:new Set(),errors:[]}),readRevisionMarketSeed:async()=>[]},
    './ncaamMarketCore':core,
    './ncaamEspnSchedule':{createNcaamEspnScheduleReader:()=>async()=>all},
    './scoresAndOddsBettingSplits':{loadScoresAndOddsConsensus:async()=>({splits:[...splits(valid),...splits(corrupt),...splits(missing).slice(0,3)]})},
    './tursoStore':{readTursoDatasetByDateKeys:async()=>old},
    './ncaamMarketStore':{saveNcaamMarketRows:async(dataset,rows)=>writes.push({dataset,rows}),
      archiveNcaamFinalMarkets:async(_date,rows)=>archived.push(...rows)},
    './ncaamMarketTrackingStore':{refreshNcaamMarketTracking:async(_date,rows)=>{graded.push(...rows);return {errors:[]};}},
    './ncaamAnalysis':{ncaamScheduleRows:scheduleRows,refreshNcaamAnalysis:async()=>{}},
    './ncaamScoreboardLines':{fetchNcaamScoreboardLines:async()=>[]},
    './ncaamLineups':{refreshNcaamLineups:async()=>{}},
  }, class extends Date { static now(){return quote;} });
  const result=await market.collectNcaamMarket({now:quote});
  assert.equal(writes.find(w=>w.dataset==='schedule').rows.length,3);
  assert.equal(writes.find(w=>w.dataset==='weekly_market_trends').rows.length,4);
  assert(writes.find(w=>w.dataset==='weekly_market_trends').rows.every(r=>r['Game ID']===valid.id && r['Snapshot Status']==='FINAL_PREGAME'));
  assert(!archived.some(r=>r['Game ID']===corrupt.id));
  assert(!graded.some(r=>r['Game ID']===corrupt.id));
  assert(graded.some(r=>r['Game ID']===valid.id));
  assert.equal(old[0]['Details JSON'],'{ broken');
  assert.equal(result.partial,true);
  assert.equal(result.refreshCompleted,false);
  assert.match(result.errors.join(' '),/401927401/);
  assert.match(result.missingMarkets.join(' '),/Duke/);
});

test('adjacent ESPN clock conflicts recover an exact independent future summary, not stale or unrelated games',async()=>{
 const old=game('401909800','2026-11-25T05:30:00Z'), revised=game(old.id,'2026-11-25T06:30:00Z');
 for(const g of [old,revised]){g.competitions[0].id=g.id;g.competitions[0].venue={id:'11945'};}
 const peer=game('401927399','2026-11-25T18:00:00Z');
 const readAt=Date.parse('2026-11-25T04:00:00Z');
 const reader=(witness,earlier=old,later=revised)=>createNcaamEspnScheduleReader(async url=>{
  if(url.includes('/summary?'))return {ok:true,json:async()=>witness};
  const date=parseDate(url);return {ok:true,json:async()=>wrap(date===first?[earlier]:[later,peer])};
 },()=>readAt);
 const witness=g=>({header:{id:g.id,competitions:[structuredClone(g.competitions[0])]},gameInfo:{venue:{id:'11945'}}});
 for(const candidate of [revised,old]){
  const result=await reader(witness(candidate))(second);
  assert.equal(result.games.find(g=>g.gameId===old.id)?.tipoff,candidate.competitions[0].date);
  assert.equal(result.games.length,2);assert.equal(result.rejectedGameIds.length,0);
 }
 const invalid=witness(revised);invalid.header.competitions[0].competitors[0].team.id='150';
 const rejected=await reader(invalid)(second);assert.equal(rejected.games.map(g=>g.gameId).join(),peer.id);assert(rejected.rejectedGameIds.includes(old.id));
 const started=witness(revised);started.header.competitions[0].status.type={name:'STATUS_IN_PROGRESS',state:'in',completed:false};
 assert.equal((await reader(started)(second)).games.map(g=>g.gameId).join(),peer.id);
 // A genuine clock crossing midnight is accepted on the revised Eastern day;
 // no provider's stale event is presented on the other day.
 const previous=game(old.id,'2026-11-25T04:30:00Z');previous.competitions[0].id=old.id;previous.competitions[0].venue={id:'11945'};
 const moved=await reader(witness(revised),previous,revised)(second);
 assert.equal(moved.games.find(g=>g.gameId===old.id)?.date,second);
});
