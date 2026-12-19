const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), ts=require('typescript');
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,f);
const {scoreNcaamProgressive,progressiveNcaamGrade,ncaamVenueAdjustment,NCAAM_BREAK_EVEN}=require('../lib/ncaamProgressive.ts');
test('progressive grade uses raw Model 1 and money strictly greater than tickets',()=>{
  for (const [p,g] of [[NCAAM_BREAK_EVEN,null],[.524,'B−'],[.53,'B'],[.54,'B+'],[.55,'A−'],[.57,'A'],[.6,'A+']])
    assert.equal(progressiveNcaamGrade(p,60,50),g);
  for(const [money,bets] of [[50,50],[41,44],[NaN,30],[51,NaN]]) assert.equal(progressiveNcaamGrade(.60,money,bets),null);
  assert.equal(progressiveNcaamGrade(.58,47,46),'A');
});
test('venue history uses strictly known finals, role-specific signs, clipping, decay, and neutral exclusion',()=>{
  const at=Date.parse('2026-12-19T22:00:00Z'),tip=at-28*86400_000;
  const finals=[
    {id:'1',tip,available:at-1,homeId:'H',awayId:'A',spread:22,total:35},
    {id:'2',tip,available:at,homeId:'H',awayId:'A',spread:20,total:30},
    {id:'3',tip,available:at-1,homeId:'A',awayId:'H',spread:20,total:30},
  ];
  assert.deepEqual(ncaamVenueAdjustment(finals,at,'H','A',false),{spread:10/10.5,total:15/10.5});
  assert.deepEqual(ncaamVenueAdjustment(finals,at,'H','A',true),{spread:0,total:0});
});
if (process.env.NCAAM_WORK_PARITY) test('same-input parity with every Work-frozen two-model replay game',()=>{
 const weights=JSON.parse(fs.readFileSync(process.env.NCAAM_WORK_WEIGHTS,'utf8'));
 const {games,finals}=JSON.parse(fs.readFileSync(process.env.NCAAM_WORK_PARITY,'utf8'));
 const close=(x,y,key)=>assert.ok(Math.abs(x-y)<2e-10,`${key}: ${x} != ${y}`);
 assert.equal(games.length,560);
 let n=0,favorites=0;
 for(const g of games) {
   const venue=ncaamVenueAdjustment(finals,Date.parse(g.input.quoteAt),g.homeId,g.awayId,g.input.neutral);
   close(venue.spread,g.input.venue.spread,g.id);
   close(venue.total,g.input.venue.total,g.id);
   const score=scoreNcaamProgressive({...g.input,venue,weights});
   close(score.marketHome,g.expected.S.p1,g.id);
   close(score.combinedHome,g.expected.S.p2,g.id);
   close(score.homeCover,g.expected.S.p,g.id);
   close(score.homePoints,g.expected.home_points,g.id);
   close(score.awayPoints,g.expected.away_points,g.id);
   const raw=progressiveNcaamGrade(Math.max(g.expected.S.p1,1-g.expected.S.p1),score.money,score.tickets);
   assert.equal(score.letter,raw);
   if(raw) { n++; if(score.line<0) favorites++; }
   if(g.input.neutral) {
     const flipped=structuredClone(g.input);
     [flipped.team.home,flipped.team.away]=[flipped.team.away,flipped.team.home];
     flipped.team.baseMargin*=-1;flipped.team.player*=-1;
     flipped.spread.raw*=-1;
     for(const p of flipped.spread.history) {p.line*=-1;p.moneyPct=100-p.moneyPct;p.betsPct=100-p.betsPct;}
     const flippedScore=scoreNcaamProgressive({...flipped,weights});
     close(flippedScore.marketHome,1-score.marketHome,g.id);
     close(flippedScore.homePoints,score.awayPoints,g.id);
     assert.equal(flippedScore.letter,score.letter);
   }
 }
 assert.equal(n,24);
 assert.ok(favorites>0 && favorites<n);
});
