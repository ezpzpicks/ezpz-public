const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const ts=require('typescript');
const inMemory=globalThis.LATE_TRACKED_TEST_FILES||{};
const root=path.resolve(__dirname,'..');
function loader(overrides={}, runtime={}) {
  const cache=new Map();
  function load(file) {
    const full=path.resolve(root,file), logical=path.relative(root,full);
    if(cache.has(full))return cache.get(full);
    if(full.endsWith('.json'))return JSON.parse(fs.readFileSync(full,'utf8'));
    const exports={};cache.set(full,exports);
    const source=ts.transpileModule(inMemory[logical]??fs.readFileSync(full,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
    vm.runInNewContext(source,{exports,process:{env:{}},Date,Intl,console,...runtime,require:name=>overrides[name]||(name.startsWith('.')?load(path.relative(root,path.resolve(path.dirname(full),/\.(?:json|tsx?)$/.test(name)?name:name+'.ts'))):require(name))},{filename:full});
    return exports;
  }
  return load;
}
const at=Date.parse('2026-12-14T02:00:00Z');
const { buildLateTrackedEzpzPicks:build, settleLateTrackedEzpzPick:settle }=loader()('lib/lateTrackedEzpzPicks.ts');
const asPlain=val=>JSON.parse(JSON.stringify(val));
test('only the six exact Work contracts appear, in the right sport and ET slate',()=>{
  const nfl=build('NFL','2026-12-13',at), ncaam=build('NCAAM',undefined,at);
  assert.deepEqual(asPlain(nfl.map(p=>[p.gameId,p.selection,p.side])),[
    ['401873111','Miami +16.5','home'],['401873113','Washington +3','home'],
    ['401873110','Atlanta +3.5','away'],['401873114','Indianapolis +3','away'],['401873121','Seattle −9.5','home']]);
  assert.deepEqual(asPlain(ncaam.map(p=>[p.gameId,p.selection,p.side])),[['401920386','Radford +19.5','away']]);
  for(const p of [...nfl,...ncaam]){
    assert.equal(p.recordGroup,'late-tracked');assert.equal(p.eligibleForPosting,false);
    assert.ok(Date.parse(p.recommendedAt)<Date.parse(p.gameTime));
    assert.ok(Date.parse(p.gameTime)<Date.parse(p.authorizedAt));
    assert.equal(p.result,'PENDING');
  }
  for (const args of [['NBA','2026-12-13',at],['NFL','2026-12-14',at],['NFL',undefined,Date.parse('2026-12-13T18:38:58Z')]])
    assert.equal(build(...args).length,0);
});
const fixture=(p,a,h)=>({sport:p.sport,date:p.date,gameTime:p.gameTime,gameId:p.gameId,completed:true,status:'STATUS_FINAL',
  source:'ESPN official scoreboard',observedAt:'2026-12-13T21:50:00.000Z',away:{name:p.away,score:a},home:{name:p.home,score:h}});
test('exact official finals settle the published home and away sides at their original lines',()=>{
  const [mia,was,atl,ind]=build('NFL',undefined,at);
  const [rad]=build('NCAAM',undefined,at);
  assert.equal(settle(mia,[fixture(mia,33,17)],at).result,'W');
  assert.equal(settle(mia,[fixture(mia,34,17)],at).result,'L');
  assert.equal(settle(was,[fixture(was,20,17)],at).result,'P');
  assert.equal(settle(atl,[fixture(atl,14,17)],at).result,'W');
  assert.equal(settle(ind,[fixture(ind,14,17)],at).result,'P');
  assert.equal(settle(rad,[fixture(rad,55,75)],at).result,'L');
  const proved=settle(rad,[fixture(rad,56,75)],at);
  assert.equal(proved.result,'W');assert.deepEqual(asPlain(proved.finalScore),{away:56,home:75});assert.equal(proved.selection,'Radford +19.5');
});
test('misdated, wrong or reversed identities, partial and conflicting finals never settle',()=>{
  const [p]=build('NFL',undefined,at), f=fixture(p,22,10);
  for(const changed of [{date:'2026-12-12'},{gameId:'401873110'},{sport:'NBA'},{completed:false},
    {status:'STATUS_IN_PROGRESS'},{source:'No sportsbook score'},{observedAt:'2026-12-14T05:00:00Z'},
    {away:f.home,home:f.away},{away:{name:'Unknown',score:20}},{gameTime:'2026-12-13T19:00:00Z'}])
    assert.equal(settle(p,[{...f,...changed}],at).result,'PENDING');
  assert.equal(settle(p,[f,fixture(p,23,10)],at).result,'PENDING');
  assert.equal(settle(p,[],at).result,'PENDING');
});
test('tracking shares the saved-score reader but does not change official selections, totals or publication metadata',async()=>{
  const feeds=[];
  const [p]=build('NFL',undefined,at);
  const f=fixture(p,23,17);
  const load=loader({'./manualEzpzPicks':{getApprovedManualPicks:()=>[]},'./tursoStore':{
    readTursoDatasetByDateKeys:async(sport,type,keys)=>{feeds.push([sport,type,keys]);return [
      {Date:p.date,'Game ID':f.gameId,'Game Time':f.gameTime,Completed:'TRUE',Status:f.status,
        'Away Team':f.away.name,'Home Team':f.home.name,'Away Score':String(f.away.score),'Home Score':String(f.home.score),'Result Updated':f.observedAt,Source:f.source}];}
  }});
  const results=load('lib/manualEzpzResults.ts');
  assert.equal((await results.readApprovedManualPickResults('NFL',undefined,at)).length,0);
  assert.equal(feeds.length,0);
  assert.equal((await results.readLateTrackedEzpzPickResults('NFL',undefined,at))[0].result,'W');
  assert.equal(feeds.length,1);
  assert.equal(feeds[0][1],'schedule');
  assert.equal((await results.readApprovedManualPickResults('NFL',undefined,at)).length,0);
  assert.equal(feeds.length,1);
});

const rawFinal = (p, ids, a, h)=>{
  const type={completed:true,state:'post',name:'STATUS_FINAL'};
  return {id:p.gameId,date:p.gameTime,status:{type},competitions:[{
    id:p.gameId,date:p.gameTime,status:{type},competitors:[
      {homeAway:'home',team:{id:ids[1],displayName:p.home},score:String(h)},
      {homeAway:'away',team:{id:ids[0],displayName:p.away},score:String(a)}
    ]}]};
};
const espnPayload=(events)=>({leagues:[{id:'28',slug:'nfl'}],events});
test('ESPN fallback binds only the exact ordered teams, exact kickoff and confirmed finals',()=>{
  const {readLateWorkNflScoreboard:read}=loader()('lib/lateTrackedEzpzPicks.ts');
  const picks=build('NFL',undefined,at);
  const raw=picks.map((p,i)=>rawFinal(p,[['3','15'],['34','28'],['1','5'],['11','21'],['19','26']][i],23,20));
  assert.deepEqual(asPlain(read(espnPayload(raw),at).map(x=>x.gameId)),asPlain(picks.map(p=>p.gameId)));
  const f=raw[0], c=f.competitions[0];
  for(const changed of [
    {date:'2026-12-13T18:01:00Z'},{id:'401873119'},{status:{type:{completed:false,state:'in',name:'STATUS_IN_PROGRESS'}}},
    {competitions:[{...c,date:'2026-12-13T18:01:00Z'}]},
    {competitions:[{...c,status:{type:{completed:true,state:'post',name:'STATUS_CANCELED'}}}]},
    {competitions:[{...c,competitors:[{...c.competitors[0],team:{...c.competitors[0].team,id:'3'}},c.competitors[1]]}]},
    {competitions:[{...c,competitors:[{...c.competitors[0],team:{...c.competitors[0].team,displayName:'Miami (OH)'}},c.competitors[1]]}]},
    {competitions:[{...c,competitors:[{...c.competitors[0],score:''},c.competitors[1]]}]},
    {competitions:[{...c,competitors:[{...c.competitors[0],homeAway:'away'},c.competitors[1]]}]}
  ])assert.equal(read(espnPayload([{...f,...changed}]),at).length,0);
  assert.equal(read(espnPayload([f,f]),at).length,0);
  assert.equal(read({leagues:[{id:'46',slug:'nba'}],events:[f]},at).length,0);
});
test('native IDs or a saved-reader outage use the fixed ESPN fallback without changing ordinary records', async()=>{
  const picks=build('NFL',undefined,at), p=picks[0], raw=rawFinal(p,['3','15'],23,20);
  const calls=[];
  class Clock extends Date { static now(){ return at; } }
  const load=loader({'./manualEzpzPicks':{getApprovedManualPicks:()=>[]},'./tursoStore':{
    readTursoDatasetByDateKeys:async()=>[{Date:p.date,'Game ID':'2026_14_CHI_MIA','Game Time':p.gameTime,'Away Team':'CHI','Home Team':'MIA'}]
  }},{Date:Clock,AbortSignal,fetch:async(url)=>{calls.push(url);return {ok:true,json:async()=>espnPayload([raw])};}});
  const r=load('lib/manualEzpzResults.ts');
  assert.equal((await r.readApprovedManualPickResults('NFL',undefined,at)).length,0);
  const pending=await r.readLateTrackedEzpzPickResults('NFL',undefined,Date.parse('2026-12-13T19:59:00Z'));
  assert.equal(pending[0].result,'PENDING');assert.equal(calls.length,0);
  const done=await r.readLateTrackedEzpzPickResults('NFL',undefined,at);
  assert.equal(done[0].result,'W');
  assert.equal(done[1].result,'PENDING');
  assert.equal(calls.length,1);
  assert.equal(calls[0], 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=20261213&limit=100');
  await r.readLateTrackedEzpzPickResults('NFL',undefined,at);
  assert.equal(calls.length,1);
});

test('Seattle appears only after its own authorization and grades the signed home spread',()=>{
  const t=Date.parse('2026-12-13T21:42:51.496Z');
  assert.equal(build('NFL','2026-12-13',t-1).some(p=>p.gameId==='401873121'),false);
  const p=build('NFL','2026-12-13',t).find(p=>p.gameId==='401873121');
  assert.deepEqual([p.gameTime,p.recommendedAt,p.eligibleForPosting,p.selection],
    ['2026-12-13T21:25:00.000Z','2026-12-13T21:12:35.000Z',false,'Seattle −9.5']);
  assert.equal(settle(p,[fixture(p,17,27)],at).result,'W');
  assert.equal(settle(p,[fixture(p,17,26)],at).result,'L');
});
