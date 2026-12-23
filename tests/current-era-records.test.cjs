const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);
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
 assert.equal(isCurrentOfficialRecord('NCAAM',{...row,date:'2026-12-13'}),true);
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
