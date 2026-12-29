import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
const readSource=path=>readFileSync(new URL(path,import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,"").replace(/^export /gm,"");
const stripTypeScriptTypes=source=>ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;

{


const core=new Function(stripTypeScriptTypes(readSource('../lib/pregameFinalWindow.ts')+'\n'+readSource('../lib/nbaMarketCore.ts'))+"\nreturn {normalizeNbaSlateIsolated,normalizeNbaSlate,advanceNbaMarkets,nbaTeamKey};")();
const day='2026-12-29',now=Date.parse('2026-12-29T23:45Z'),tip='2026-12-30T00:00Z';
function sched(id,away,home){return {id,season:{type:2},competitions:[{date:tip,timeValid:true,competitors:[{homeAway:'away',team:{id:away,displayName:'Away'}},{homeAway:'home',team:{id:home,displayName:'Home'}}],status:{type:{name:'STATUS_SCHEDULED',state:'pre'}}}]}}
let a=sched('1','2','3'),b=sched('2','4','5'),c=sched('3','6','7');c.competitions=[];
assert.throws(()=>core.normalizeNbaSlate({events:[a,c]},day));
let n=core.normalizeNbaSlateIsolated({events:[c,a,b]},day);assert.deepEqual(n.games.map(g=>g.gameId),['1','2']);assert.equal(n.rejected[0].gameId,'3');
n=core.normalizeNbaSlateIsolated({events:[a,{...a,competitions:[]},b]},day);assert.deepEqual(n.games.map(g=>g.gameId),['2']);assert.equal(n.rejected.length,2);
assert.throws(()=>core.normalizeNbaSlateIsolated({},day));
function rows(id){return ['a','h','o','u'].map((side,i)=>({Date:day,"Game ID":id,"Game Key":day+"|nba|"+id,"Game Time":tip,Market:i<2?"Spread":"Total",Selection:side,Line:["3","-3","220","220"][i],"Current Bets %":"50","Current Handle %":"50"}))}
const first=rows('1'),second=rows('2'),bad={...first[2],"Details JSON":"{malformed"};
let x=core.advanceNbaMarkets([...first,...second],[bad],now);assert.equal(x.errors.length,1);assert.equal(x.latest.length,4);assert.equal(x.history.length,4);assert.equal(x.finals.length,4);assert.ok(x.finals.every(row=>row["Game ID"]==="2"));
x=core.advanceNbaMarkets([...first,...second],[{...first[0],"Snapshot Status":"FINAL_PREGAME"}],now);assert.equal(x.errors.length,1);assert.equal(x.finals.length,4);assert.ok(x.finals.every(row=>row["Game ID"]==="2"));
x=core.advanceNbaMarkets([...first,...second],first.map(r=>({...r,"Snapshot Status":"FINAL_PREGAME"})),now);assert.equal(x.errors.length,0);assert.equal(x.finals.length,4);
x=core.advanceNbaMarkets([...first,...second],[],Date.parse('2026-12-29T23:55Z'));assert.equal(x.finals.length,0);
function page(rows,title='Injury Report: 12/29/26 06:30 PM',footer='Page 1 of 1'){
 const xs=[0.03,.14,.23,.32,.50,.69,.80];let items=[{str:title,transform:[0,0,0,0,5,1000]}];
 rows.forEach((r,i)=>{r.forEach((v,j)=>{if(v)items.push({str:v,transform:[0,0,0,0,1000*xs[j],980-i*20]})})});items.push({str:footer,transform:[0,0,0,0,5,10]});return {view:[0,0,1000,1100],getTextContent:async()=>({items})}}
let pages=[];const getDocumentProxy=async()=>({numPages:pages.length,getPage:async i=>pages[i-1],cleanup:async()=>{}});
const parse=new Function('getDocumentProxy','nbaTeamKey',stripTypeScriptTypes(readSource('../lib/nbaSpreadReportPdf.ts'))+"\nreturn parseOfficialNbaSpreadReport;")(getDocumentProxy,core.nbaTeamKey);
const dateStamp=Date.parse('2026-12-29T23:30Z');
const g=(gameId,away,home,tipoff=tip)=>({gameId,away,home,tipoff,status:'STATUS_SCHEDULED'});
const games=[g('1','Chicago Bulls','Atlanta Hawks'),g('2','LA Clippers','Indiana Pacers'),g('3','Orlando Magic','Charlotte Hornets')];
const mk=(d,t,p,team,player,status)=>[d,t,p,team,player,status,"Reason"];
const rowset=[mk('12/29/2026','07:00 (ET)','CHI@ATL','Chicago Bulls','One, Test','Out'),mk('','','','Atlanta Hawks','Two, Test','Out'),mk('','','LAC@IND','Wrong Team','Three, Test','Out'),mk('','','','Indiana Pacers','Four, Test','Out'),mk('','','ORL@CHA','Orlando Magic','Five, Test','Out'),mk('','','','Charlotte Hornets','Six, Test','Out')];
let rejected=[];pages=[page(rowset)];let m=await parse(new Uint8Array(),dateStamp,games,(id,reason)=>rejected.push([id,reason]));assert.deepEqual(rejected,[['2','NBA PDF row team is unbound']]);
assert.deepEqual([...m.keys()],['1','3']);assert.deepEqual(m.get('3')['Orlando Magic'],Object.assign(Object.create(null),{'testfive':'Out'}));
pages=[page(rowset)];m=await parse(new Uint8Array(),dateStamp,[games[0],games[2]]);assert.deepEqual([...m.keys()],['1','3']);
pages=[page(rowset)];m=await parse(new Uint8Array(),dateStamp,[games[0],games[1],{...games[1],gameId:'77'},games[2]]);assert.deepEqual([...m.keys()],['1','3']);
const invalidTip=[...rowset];invalidTip[2]=mk('','07:30 (ET)','LAC@IND','LA Clippers','Three, Test','Out');invalidTip[4]=mk('','07:00 (ET)','ORL@CHA','Orlando Magic','Five, Test','Out');pages=[page(invalidTip)];m=await parse(new Uint8Array(),dateStamp,games);assert.deepEqual([...m.keys()],['1','3']);
const duplicateTeam=[...rowset];duplicateTeam[2]=mk('','','LAC@IND','LA Clippers','Three, Test','Out');duplicateTeam.splice(4,0,mk('','','','LA Clippers','Other, Test','Out'));rejected=[];pages=[page(duplicateTeam)];m=await parse(new Uint8Array(),dateStamp,games,(id,reason)=>rejected.push([id,reason]));assert.deepEqual([...m.keys()],['1','3']);assert.deepEqual(rejected,[['2','NBA PDF duplicate team group']]);
const notYet=[...rowset];notYet[2]=mk('','','LAC@IND','LA Clippers','NOT YET SUBMITTED','');rejected=[];pages=[page(notYet)];m=await parse(new Uint8Array(),dateStamp,games,(id,reason)=>rejected.push([id,reason]));assert.deepEqual([...m.keys()],['1','3']);assert.equal(rejected.length,0);
pages=[page(rowset,'Injury Report: 12/29/26 06:45 PM')];await assert.rejects(()=>parse(new Uint8Array(),dateStamp,games),/header/);
pages=[page(rowset,undefined,'Page 2 of 2')];await assert.rejects(()=>parse(new Uint8Array(),dateStamp,games),/page sequence/);
console.log('NBA isolation tests passed: schedule invalid/duplicate, corrupted movement or partial lock, exact quartet preservation, late cutoff, PDF unknown/duplicate/bad team/tip isolation, document clock/page integrity.');
}
{
const source=readSource('../lib/nbaCombinedAvailability.ts')+"\n"+readSource('../lib/nbaCombinedSpreadInputs.ts');
const code=stripTypeScriptTypes(source);
const api=new Function(code+"\nreturn {verifiedNbaCombinedInputs, exactReportPlayer,pdfUrl};")();
for (const [alias, canonical, id, team] of [['christophercenacjr','chriscenacjr','1643416','2'],['hansenyang','yanghansen','1642905','22']]) {
 assert.equal(api.exactReportPlayer(new Map([[canonical,id]]),alias,team),id);
 assert.equal(api.exactReportPlayer(new Map([[alias,id]]),alias,team),id);
 assert.equal(api.exactReportPlayer(new Map([[canonical,'0001']]),alias,team),undefined);
 assert.equal(api.exactReportPlayer(new Map([[canonical,id],[alias,'0001']]),alias,team),undefined);
 assert.equal(api.exactReportPlayer(new Map([[canonical,'0001'],[alias,id]]),alias,team),undefined);
 assert.equal(api.exactReportPlayer(new Map(),alias,team),undefined);
 assert.equal(api.exactReportPlayer(new Map([[canonical,id]]),alias,'wrong'),undefined);
 assert.equal(api.exactReportPlayer(new Map([[canonical,id]]),'misspelled'+alias,team),undefined);
}
assert.equal(api.exactReportPlayer(new Map([['someplayer','123']]),'someplayer','2'),'123');
const clock='2026-12-29T00:40:19.810Z', tipoff='2026-12-29T01:00:00Z', date='2026-12-28', gameId='401910208', homeId='2',awayId='5';
const f={date,gameId,tipoff,homeId,awayId,home:'Boston Celtics',away:'Cleveland Cavaliers'};
const h={...f,schema:'nba-combined-history-v1',observedAt:'2026-12-28T14:00:00Z',through:'2026-12-27',season:2027,venue:'home',rating:{margin:12,homeGames:20,awayGames:20},history:[{gameId:'bos',teamId:'2',season:2027,date:'2026-12-27',box:['1643416','1','2','3','4'].map(playerId=>({playerId,minutes:10,pie:0.1})),rotations:null},{gameId:'cle',teamId:'5',season:2027,date:'2026-12-27',box:['5','6','7','8','9'].map(playerId=>({playerId,minutes:10,pie:0.1})),rotations:null}],roster:{date:'2026-12-27',teams:{'2':['1643416','1','2','3','4'],'5':['5','6','7','8','9']}},players:{'2':[{nameKey:'chriscenacjr',playerId:'1643416'}],'5':[{nameKey:'jaylontyson',playerId:'5'}]}};
const receipt=(time,seen)=>({...f,schema:'nba-spread-report-receipt-v1',publishedAt:time,observedAt:seen,url:api.pdfUrl(Date.parse(time)),sha256:'a'.repeat(64),teams:{'Boston Celtics':{christophercenacjr:'Available'},'Cleveland Cavaliers':{jaylontyson:'Out'}}});
const reports=[receipt('2026-12-29T00:00:00Z','2026-12-29T00:01:00Z'),receipt('2026-12-29T00:30:00Z','2026-12-29T00:31:00Z')];
const q={at:clock};
assert.ok(api.verifiedNbaCombinedInputs(f,q,{history:h,reports}).availability);
const bad=structuredClone(reports);bad[1].teams['Boston Celtics']={christophercenacjr:'Available',chriscenacjr:'Out'};
assert.equal(api.verifiedNbaCombinedInputs(f,q,{history:h,reports:bad}).availability,null);
assert.equal(api.verifiedNbaCombinedInputs(f,q,{history:{...h,players:{...h.players,'2':[{nameKey:'chriscenacjr',playerId:'111'}]}},reports}).availability,null);
assert.equal(api.verifiedNbaCombinedInputs(f,q,{history:h,reports:[]}).reportsPaired,false);
console.log('21 assertions passed (exact aliases, wrong/missing/ambiguous IDs, paired availability, conflict rejection, frozen no-report behavior).');
const evaluate=(rs,strict=true)=>api.verifiedNbaCombinedInputs(f,q,{history:h,reports:rs,strictReportIdentity:strict});
assert.equal(evaluate([]).reportsPaired,false);
assert.equal(evaluate([reports[0]]).reportsPaired,false);
assert.ok(evaluate(reports).availability);
const contradiction={...reports[1],sha256:'b'.repeat(64)};
assert.equal(evaluate([...reports,contradiction]).reportsPaired,true);
assert.equal(evaluate([...reports,contradiction]).availability,null);
assert.equal(evaluate([...reports,contradiction],false).reportsPaired,false);
const wrongTeam={...reports[1],homeId:'99'};
assert.equal(evaluate([reports[0],wrongTeam]).reportsPaired,true);
assert.equal(evaluate([reports[0],wrongTeam]).availability,null);
const explicitMarker={...reports[1],schema:'nba-spread-report-rejection-v1',reason:'NBA PDF duplicate team group'};delete explicitMarker.teams;
assert.equal(evaluate([reports[0],explicitMarker]).reportsPaired,true);
assert.equal(evaluate([reports[0],explicitMarker]).availability,null);
assert.equal(evaluate([reports[0],explicitMarker],false).reportsPaired,false);
assert.ok(evaluate([...reports,{...contradiction,observedAt:'2026-12-29T00:41Z'}]).availability);
assert.equal(evaluate([{...reports[0],observedAt:'2026-12-29T00:16Z'},reports[1]]).reportsPaired,false);
console.log('13 strict receipt assertions passed; missing reports legacy fallback; contradiction blocked; legacy snapshot replay unchanged; later observation cannot poison earlier quote.');
}
{


const source=readSource('../lib/nbaPaperGradeStore.ts');
const date='2026-12-29',now=Date.now(),tipoff=new Date(now+720000).toISOString(),at=new Date(now-60000).toISOString();
process.env.VERCEL_ENV='production';delete process.env.EZPZ_NBA_PUBLIC_GRADES_ENABLED;delete process.env.EZPZ_NBA_LINE_FROM;
const games=['bad-input','bad-write','good'].map(id=>({Date:date,Status:'STATUS_SCHEDULED',Completed:'FALSE','Game ID':id,'Game Time':tipoff,'Game Key':date+'|nba|'+id,'Away Team':'Away','Home Team':'Home','Away Team ID':'5','Home Team ID':'2'}));
const saved=games.map(g=>({payload_json:JSON.stringify({id:g['Game ID']}),saved_at:at}));
const finals=games.flatMap(g=>['a','h','o','u'].map(side=>({'Game ID':g['Game ID'],side})));
const written=[],attempted=[];let globalError=false;
const nbaEarlyWindow=new Function(stripTypeScriptTypes(readSource('../lib/pregameFinalWindow.ts')+'\n'+readSource('../lib/nbaMarketCore.ts'))+'\nreturn nbaEarlyWindow;')();
const deps={
 nbaEarlyWindow,
 NBA_COMBINED_SPREAD_POLICY:'combined', NBA_LINE_POLICY:'line', NBA_PAPER_POLICY:'paper',
 nbaPaperWindow:()=>({target:now-300000,deadline:now+300000}),
 runTursoSql:async queries=>{if(globalError)throw new Error('db outage');return [queries[0].includes('nba_rolling_forecasts')?saved:[]]},
 readTursoDatasetByDateKeys:async()=>finals,
 nbaPaperQuote:(game,rows)=>{if(game['Game ID']==='bad-input')throw new Error('bad exact quartet');return {at,final:true}},
 validRollingForecast:(f,g)=>f.forecast.id===g['Game ID'],
 nbaPaperDecision:f=>({recordId:f.id,date,gameId:f.id,tipoff,away:'Away',home:'Home',awayId:'5',homeId:'2',quoteAt:at,policy:'paper',markets:[{}]}),
 nbaLineDecision:()=>{throw new Error('unexpected line decision')},
 runTursoAtomicSql:async(sql)=>{assert.equal(sql.length,1);attempted.push(sql[0]);if(sql[0].includes('bad-write'))throw new Error('exact game write');written.push(sql[0]);},
 projectRollingNba:f=>({gameId:f.id}),pendingGradeExpiry:()=>now+60000,
 rollingGameMatches:(f,g)=>f.id===g['Game ID'],
 combinedMarginPreview:()=>undefined,
 verifiedNbaCombinedInputs:()=>undefined
};
const api=new Function(...Object.keys(deps),stripTypeScriptTypes(source)+"\nreturn {advanceNbaPaperGrades,readNbaPaperSlate};")(...Object.values(deps));
let result=await api.advanceNbaPaperGrades(date,games);assert.deepEqual(result,{attempted:2,deferredGameIds:['bad-input','bad-write']});assert.equal(written.length,1);assert.ok(written[0].includes('good'));
let slate=await api.readNbaPaperSlate(date,games,finals,now);assert.deepEqual(slate.forecasts.map(f=>f.gameId),['bad-write','good']);assert.equal(slate.pending.length,2);
globalError=true;await assert.rejects(()=>api.advanceNbaPaperGrades(date,games),/db outage/);
console.log('Grade store isolation tests passed: one exact input failure and one transaction failure preserve other game publication/read, global DB outage fails closed.');
}

