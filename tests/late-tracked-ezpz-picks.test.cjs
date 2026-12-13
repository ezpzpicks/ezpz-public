const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const ts=require('typescript');
const inMemory=globalThis.LATE_TRACKED_TEST_FILES||{};
const root=path.resolve(__dirname,'..');
function loader(overrides={}) {
  const cache=new Map();
  function load(file) {
    const full=path.resolve(root,file), logical=path.relative(root,full);
    if(cache.has(full))return cache.get(full);
    if(full.endsWith('.json'))return JSON.parse(fs.readFileSync(full,'utf8'));
    const exports={};cache.set(full,exports);
    const source=ts.transpileModule(inMemory[logical]??fs.readFileSync(full,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
    vm.runInNewContext(source,{exports,Date,Intl,console,require:name=>overrides[name]||(name.startsWith('.')?load(path.relative(root,path.resolve(path.dirname(full),/\.(?:json|tsx?)$/.test(name)?name:name+'.ts'))):require(name))},{filename:full});
    return exports;
  }
  return load;
}
const at=Date.parse('2026-12-14T02:00:00Z');
const { buildLateTrackedEzpzPicks:build, settleLateTrackedEzpzPick:settle }=loader()('lib/lateTrackedEzpzPicks.ts');
const asPlain=val=>JSON.parse(JSON.stringify(val));
test('only the five exact Work contracts appear, in the right sport and ET slate',()=>{
  const nfl=build('NFL','2026-12-13',at), ncaam=build('NCAAM',undefined,at);
  assert.deepEqual(asPlain(nfl.map(p=>[p.gameId,p.selection,p.side])),[
    ['401873111','Miami +16.5','home'],['401873113','Washington +3','home'],
    ['401873110','Atlanta +3.5','away'],['401873114','Indianapolis +3','away']]);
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
