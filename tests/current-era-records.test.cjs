const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{fileName:filename,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
const {isCurrentOfficialRecord,recordResult}=require('../lib/currentRecordEra.ts');
const {default:RecordsSurface,LeagueResults}=require('../app/RecordsSurface.tsx');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{NextRequest}=require('next/server');
const render=(C,p)=>renderToStaticMarkup(React.createElement(C,p));
test('five leagues use only the three Records sections in the same order',()=>{
 for(const sport of ['MLB','NFL','NCAAF','NBA','NCAAM']){
  const h=render(RecordsSurface,{sport,official:'Verified ledger only'});
  assert.match(h,new RegExp(sport+' Records'));
  assert.deepEqual([...h.matchAll(/<h3>([^<]+)<\/h3>/g)].map(m=>m[1]),['EZPZ Picks','Graded Plays','Player Props']);
  assert.doesNotMatch(h,/Signal history|Live flip|Scouting history|Betting Split/);
 }
});
test('official model cutovers exclude pre-upgrade and automatic entries; official Work props have their own start',()=>{
 const row={pickCategory:'manual'};
 assert.equal(isCurrentOfficialRecord('NFL',{...row,date:'2026-12-12'}),false);
 assert.equal(isCurrentOfficialRecord('NCAAM',{...row,date:'2026-12-13'}),false);
 assert.equal(isCurrentOfficialRecord('NCAAM',{...row,date:'2026-12-19'}),false);
 assert.equal(isCurrentOfficialRecord('NCAAM',{...row,date:'2026-12-20'}),true);
 assert.equal(isCurrentOfficialRecord('NBA',{...row,date:'2026-12-13'}),false);
 assert.equal(isCurrentOfficialRecord('NBA',{...row,date:'2026-12-13',pickType:'official-work-player-prop'}),true);
 assert.equal(isCurrentOfficialRecord('NBA',{...row,date:'2026-12-14',pickCategory:'model'}),false);
 assert.equal(isCurrentOfficialRecord('NBA',{...row,date:'2026-12-14',sport:'NFL'}),false);
});
test('records split settled W/L/P from pending and void',()=>{
 const row={date:'2026-12-16',selection:'Team +1.5',market:'Spread'};
 const h=render(LeagueResults,{rows:['Won','Loss','PUSH','Pending','Out'].map((result,id)=>({...row,id:String(id),result})),empty:'No plays'});
 assert.match(h,/1–1–1/);assert.match(h,/50\.0%/);assert.equal(recordResult('PENDING'),'Pending');
 assert.match(render(LeagueResults,{rows:[],empty:'No plays'}),/No plays/);
});
test('Records Work-only prop endpoint omits unsigned scouting without changing standard endpoint',async()=>{
 const {GET}=require('../app/api/editorial-prop-records/route.ts');
 for(const sport of ['NBA','NFL']){
  const read=async scope=>(await GET(new NextRequest('https://example.com/api/editorial-prop-records?sport='+sport+scope))).json();
  const full=await read(''),work=await read('&scope=work');
  assert(full.ok&&work.ok);assert(work.rows.length>0&&work.rows.length<full.rows.length);
  assert(work.rows.every(r=>r.date>='2026-12-13'&&/ (Over|Under) [0-9]/.test(r.selection)&&r.id));
  assert(!work.rows.some(r=>r.selection.includes('No eligible line')));
 }
});

test('NFL late-tracked props are shown separately without blending the signed record',()=>{
 const {lateWorkRecordRows,lateWorkDec13,workPropKey}=require('../lib/nflLateWorkProps.ts');
 for(const sport of ['MLB','NFL','NCAAF','NBA','NCAAM']){
  const h=render(RecordsSurface,{sport,official:null});
  assert.equal(h.includes('<h4>Late-tracked Work props</h4>'),sport==='NFL');
 }
 const entries=lateWorkDec13.flatMap(g=>g.picks.map(p=>[workPropKey(g,p),p]));
 const results=Object.fromEntries(entries.map(([id,p])=>[id,{status:p.player==='DeVonta Smith'?'Loss':'Win'}]));
 const rows=lateWorkRecordRows(results);
 assert.equal(new Set(rows.map(r=>r.id)).size,8);
 assert(rows.every(r=>r.id.startsWith('late:')));
 assert.match(render(LeagueResults,{rows,empty:'No results'}),/7–1–0/);
 assert.match(render(LeagueResults,{rows:lateWorkRecordRows({}),empty:'No results'}),/Pending<\/span><strong>8/);
});

test('current record panels show complete metrics and honest empty states',()=>{
 const row={date:'2026-12-22',selection:'Player over 5.5',market:'Rebounds'};
 const mixed=render(LeagueResults,{rows:[{...row,id:'1',result:'W',odds:125},{...row,id:'2',result:'L'},{...row,id:'3',result:'Pending'}],empty:'None'});
 assert.match(mixed,/\+0\.25u/);assert.match(mixed,/\+12\.5%/);
 const empty=render(LeagueResults,{rows:[],empty:'None'});
 assert.match(empty,/0–0–0/);assert.match(empty,/N\/A/);assert.match(empty,/\+0\.00u/);
 const {OfficialRecordView}=require('../app/ManualEzpzRecords.tsx');
 const official=render(OfficialRecordView,{sport:'NBA',picks:[{...row,id:'1',result:'W',odds:125},{...row,id:'2',result:'W',odds:null},{...row,id:'3',result:'L'}]});
 assert.match(official,/Est\. units/);assert.match(official,/Est\. ROI/);assert.match(official,/\+1\.16u/);assert.match(official,/1 winning pick/);
});

test('NCAAF current records use only validated final locks; missing or conflicting finals stay pending',()=>{
 const {ncaafCurrentRecords}=require('../lib/ncaafCurrentRecords.ts');
 const {NCAAF_PROGRESSIVE}=require('../lib/ncaafProgressive.ts');
 const date='2026-12-19',tipoff=date+'T20:30:00Z',now=Date.parse(date+'T23:45:00Z');
 const f={gameId:'123',tipoff,modelVersion:NCAAF_PROGRESSIVE,away_team:'Boise State',home_team:'Texas',
  spread_pick:'Boise State +18.5',market_tracking:{final_pregame:true,published_at:date+'T20:15:00Z',
  baseline:{date},progressive:{gameId:'123',status:'locked',side:'away',line:18.5,totalGrade:{status:'locked',side:'Over',line:51.5}}}};
 const row={Date:date,'Game ID':'123','Game Time':tipoff,'Away Team':'Boise State','Home Team':'Texas',
  Completed:'TRUE',Status:'STATUS_FINAL','Result Updated':date+'T23:30:00Z','Away Score':'20','Home Score':'35'};
 assert.deepEqual(ncaafCurrentRecords([f],[row],now).map(x=>[x.market,x.result]),[['Spread','Win'],['Total','Win']]);
 assert(ncaafCurrentRecords([f],[{...row,Status:'STATUS_IN_PROGRESS'}],now).every(x=>x.result==='Pending'));
 assert(ncaafCurrentRecords([f],[row,row],now).every(x=>x.result==='Pending'));
 assert.deepEqual(ncaafCurrentRecords([{...f,market_tracking:{...f.market_tracking,final_pregame:false}}],[row],now),[]);
});

test('NCAAF exact ESPN final fallback resolves absent native final without crossing event or clock',()=>{
 const {ncaafCurrentRecords,verifiedNcaafFinals}=require('../lib/ncaafCurrentRecords.ts');
 const {NCAAF_PROGRESSIVE}=require('../lib/ncaafProgressive.ts');
 const date='2026-12-19',tipoff=date+'T20:30:00Z',now=Date.parse(date+'T23:45:00Z');
 const f={gameId:'123',tipoff,modelVersion:NCAAF_PROGRESSIVE,away_team:'Boise State',home_team:'Texas',
  spread_pick:'Boise State +18.5',market_tracking:{final_pregame:true,published_at:date+'T20:15:00Z',
  baseline:{date},progressive:{gameId:'123',status:'locked',side:'away',line:18.5,totalGrade:{status:'locked',side:'Over',line:51.5}}}};
 const event={id:'123',competitions:[{id:'123',date:tipoff,status:{type:{name:'STATUS_FINAL',completed:true}},
  competitors:[{homeAway:'away',team:{displayName:'Boise State Broncos'},score:'18'},{homeAway:'home',team:{displayName:'Texas Longhorns'},score:'44'}]}]};
 const finals=verifiedNcaafFinals([f],{events:[event]},now);
 assert.equal(finals.length,1);
 assert.deepEqual(ncaafCurrentRecords([f],[],now,finals).map(x=>[x.market,x.result]),[['Spread','Loss'],['Total','Win']]);
 assert.equal(verifiedNcaafFinals([f],{events:[{...event,id:'456'}]},now).length,0);
 assert.equal(verifiedNcaafFinals([f],{events:[event,event]},now).length,0);
 assert.equal(verifiedNcaafFinals([f],{events:[{...event,competitions:[{...event.competitions[0],date:date+'T21:30:00Z'}]}]},now).length,0);
 const conflict={Date:date,'Game ID':'123','Game Time':tipoff,'Away Team':'Boise State','Home Team':'Texas',Completed:'TRUE',Status:'STATUS_FINAL','Away Score':'20','Home Score':'44'};
 assert(ncaafCurrentRecords([f],[conflict],now,finals).every(x=>x.result==='Pending'));
});

test('NCAAM confidence records are separate from existing graded record and show five named emoji tiers',()=>{
  const {ConfidenceTierRecords}=require('../app/RecordsSurface.tsx');
  const {confidenceTiers,compareConfidenceRank}=require('../lib/confidenceTiers.ts');
  const {withNcaamConfidenceRank}=require('../lib/ncaamConfidenceTiers.ts');
  const {dates}=require('./fixtures/ncaam-confidence-v1.json');
  const data=dates.flatMap(d=>d.rows).map(({receipt,fixture},i)=>{
    const ranked=withNcaamConfidenceRank(receipt,[fixture]);
    assert.ok(ranked.confidenceTier);
    assert.equal(withNcaamConfidenceRank(receipt,[fixture,fixture]).confidenceTier,undefined);
    assert.equal(withNcaamConfidenceRank(ranked,[{...fixture,'Game Time':'2026-12-12T14:00Z'}]).confidenceTier,undefined);
    return {id:String(i),date:receipt.date,selection:'Validated',market:ranked.confidenceTier.market,result:'Pending',confidenceTier:ranked.confidenceTier};
  });
  const diamond=data.filter(r=>r.confidenceTier.tier==='Diamond');
  assert.equal(diamond.length,4);
  Object.assign(diamond[0],{result:'W',odds:500,netUnits:99});
  Object.assign(diamond[1],{result:'L',odds:500});
  Object.assign(diamond[2],{result:'P'});
  const h=render(ConfidenceTierRecords,{rows:[...data,{id:'legacy',date:'2026-12-13',market:'Spread',selection:'Unranked',result:'W'}]});
  for(const {tier,emoji} of confidenceTiers)assert.match(h,new RegExp(emoji+' '+tier));
  const card=h.match(/aria-label="Diamond tier record">(.+?)<\/article>/)[1];
  assert.match(card,/1–1–1/);assert.match(card,/50\.0%/);assert.match(card,/-0\.09u/);assert.match(card,/-3\.0%/);assert.match(card,/Pending<\/dt><dd>1/);
  const sorted=data.map(r=>r.confidenceTier).sort(compareConfidenceRank);
  assert.equal(sorted[0].tier,'Diamond');
  assert.equal(sorted.at(-1).tier,'Bronze');
  assert(compareConfidenceRank(undefined,sorted[0])>0);
});

test('tiered NCAAM record displays tier instead of letter; untiered records retain letter',()=>{
 const rank={tier:'Silver',level:4,pointScore:.34,probability:.535,id:'1',market:'S',line:8.5,side:'Away',letter:'B'};
 const rows=[{id:'1',date:'2026-12-30',selection:'Richmond +8.5',market:'Spread',grade:'B',confidenceTier:rank,result:'W'},
  {id:'2',date:'2026-12-19',selection:'Historical play',market:'Spread',grade:'A',result:'W'}];
 const h=render(LeagueResults,{rows,empty:'No plays',standard:true});
 assert.match(h,/🥈 Silver/);assert.doesNotMatch(h,/Spread · B/);
 assert.match(h,/Spread · A/);assert.equal(rows[0].grade,'B');
});

test('NCAAM records feed includes only Dec. 20 onward exact current policy receipts',async t=>{
 const spreads=require('../lib/ncaamPrimaryStore.ts');
 const totals=require('../lib/ncaamTotalsResearchStore.ts');
 const route=require('../app/api/current-graded-records/route.ts');
 const tier={tier:'Silver',level:4,pointScore:.34,probability:.535,id:'current-spread',market:'S',line:8.5,side:'Away',letter:'B'};
 const spread={date:'2026-12-20',policy:'ncaam-progressive-v2',grade:'B',selection:'Current',line:8.5,result:'W',confidenceTier:tier};
 const total={date:'2026-12-20',policy:'ncaam-totals-1.0.0',away:'Away',home:'Home',grade:'B',side:'Over',line:150.5,result:'L'};
 t.mock.method(spreads,'primaryRecords',async()=>[
   {...spread,gameId:'old-era',date:'2026-12-19'},
   {...spread,gameId:'legacy-policy',policy:'ncaam-primary-spread-v1'},
   {...spread,gameId:'current-spread'},
   {...spread,gameId:'pending-spread',result:'Pending',confidenceTier:undefined},
 ]);
 t.mock.method(totals,'readPublicNcaamTotals',async()=>[
   {...total,gameId:'old-total',date:'2026-12-19'},
   {...total,gameId:'other-policy',policy:'ncaam-totals-shadow'},
   {...total,gameId:'current-total'},
 ]);
 const body=await (await route.GET(new NextRequest('https://example.com/api/current-graded-records?sport=NCAAM'))).json();
 assert.equal(body.ok,true);
 assert.deepEqual(body.rows.map(r=>r.id),['2026-12-20|current-spread|Spread','2026-12-20|pending-spread|Spread','2026-12-20|current-total|Total']);
 assert.deepEqual(body.rows.map(r=>r.result),['W','Pending','L']);
 assert.deepEqual(body.rows[0].confidenceTier,tier);
 assert.equal(body.rows[1].confidenceTier,undefined);
 const view=render(LeagueResults,{rows:body.rows,empty:'No grades',standard:true});
 assert.match(view,/1–1–0/);assert.match(view,/Pending<\/span><strong>1/);assert.doesNotMatch(view,/legacy-policy|old-total/);
});
