const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,f);
const registry=require('../data/collegeSourceIdentity.json');
const {collegeSourceId,collegeAliasesForId,matchesCollegeSourceId}=require('../lib/collegeSourceIdentity.ts');
const {bindNcaamSplits}=require('../lib/ncaamMarketCore.ts');

test('all 365 D1 and 138 FBS schools have unique complete source crosswalks',()=>{
 for(const [sport,count] of [['NCAAM',365],['NCAAF',138]]){
  const entries=Object.entries(registry[sport]);assert.equal(entries.length,count);
  for(const [id,row] of entries){
   assert(row.scoresAndOdds.length&&row.covers.length,schoolMsg(sport,id));
   for(const name of [row.name,...row.aliases,...row.scoresAndOdds,...row.covers]){
    assert.equal(collegeSourceId(sport,name),id,schoolMsg(sport,id)+': '+name);
   }
   assert.deepEqual(collegeAliasesForId(sport,id),row.aliases);
  }
 }
});
const schoolMsg=(sport,id)=>sport+' school '+id;
const day='2026-12-31',tip='2026-12-31T19:00:00Z',now=Date.parse(tip)-20*60000;
function game(id='401911963',awayId='2433',homeId='295',away='UL Monroe Warhawks',home='Old Dominion Monarchs'){
 return {gameId:id,date:day,tipoff:tip,away,home,awayId,homeId,status:'STATUS_SCHEDULED',completed:false,season:2027,neutralSite:false,aliases:{away:[away],home:[home]}};
}
function quotes(away='Louisiana-Monroe',home='Old Dominion',eventTime='14:00',date=day){
 return [['Spread',away,13.5,45,33],['Spread',home,-13.5,55,67],['Total','Over',139.5,91,78],['Total','Under',139.5,9,22]].map(([market,selection,line,betsPct,moneyPct])=>({date,eventTime,awayTeam:away,homeTeam:home,market,selection,selectionTeam:selection,side:market==='Total'?selection:'',line,betsPct,moneyPct,sourceUrl:'https://www.scoresandodds.com/ncaab/consensus-picks'}));
}
test('UL Monroe and Appalachian State map exactly to current ESPN IDs and produce matching paired rows',()=>{
 const ulm=game(),troy={...game('401911957','2653','2026','Troy Trojans','App State Mountaineers'),tipoff:'2026-12-31T18:00:00Z'};
 assert.equal(collegeSourceId('NCAAM','Old Dominion'),'295');
 const u=bindNcaamSplits(quotes(),[ulm],now);
 assert.equal(u.rows.length,4);assert(u.rows.every(x=>x['Away Team ID']==='2433'&&x['Home Team ID']==='295'));
 const t=bindNcaamSplits(quotes('Troy','Appalachian State','13:00'),[troy],Date.parse(troy.tipoff)-20*60000);
 assert.equal(t.rows.length,4);assert(t.rows.every(x=>x['Home Team ID']==='2026'));
 assert.equal(bindNcaamSplits(quotes('Troy','Appalachian State','13:00'),[troy],Date.parse(troy.tipoff)+1).rows.length,0);
});
test('wrong ID, wrong date/start, duplicate fixture, and similar-school names never receive a quote',()=>{
 const g=game();
 assert.equal(bindNcaamSplits(quotes(),[{...g,awayId:'309'}],now).rows.length,0);
 assert.equal(bindNcaamSplits(quotes('Louisiana-Monroe','Old Dominion','13:30'),[g],now).rows.length,0);
 assert.equal(bindNcaamSplits(quotes('Louisiana-Monroe','Old Dominion','14:00','2026-12-30'),[g],now).rows.length,0);
 assert.equal(bindNcaamSplits(quotes(),[g,{...g,gameId:'401999999'}],now).rows.length,0);
 assert.equal(bindNcaamSplits(quotes('Louisiana','Old Dominion'),[g],now).rows.length,0);
 for(const [a,b] of [['Virginia','West Virginia'],['Utah','Utah State'],['Miami (OH)','Miami (FL)'],['South Carolina','South Carolina State'],['Troy','Troy Trojans']]){
  const left=collegeSourceId('NCAAM',a),right=collegeSourceId('NCAAM',b);
  assert(left&&right);
  if(a==='Troy')assert.equal(left,right);else assert.notEqual(left,right);
 }
 assert(!matchesCollegeSourceId('NCAAF','Louisiana-Monroe','309',['Louisiana-Monroe']));
});

test('verified current RotoWire source labels match correct ESPN school IDs',()=>{
 assert.equal(collegeSourceId('NCAAM','UNC-Charlotte'),'2429');
 assert.equal(collegeSourceId('NCAAM','Illinois-Chicago'),'82');
 const {ncaamSosForTeam}=require('../lib/ncaamSos.ts');
 const snapshot={fetchedAt:new Date(now).toISOString(),teams:[{team:'Appalachian State',key:'appalachian st',elo:1500},{team:'North Carolina',key:'north carolina',elo:1400},{team:'North Carolina State',key:'north carolina st',elo:1600}]};
 assert.equal(ncaamSosForTeam(snapshot,'App State Mountaineers',now).elo,1500);
 assert.equal(ncaamSosForTeam(snapshot,'NC State Wolfpack',now).elo,1600);
});
