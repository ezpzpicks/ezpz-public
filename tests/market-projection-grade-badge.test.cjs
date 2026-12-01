const test=require("node:test"), assert=require("node:assert/strict"),path=require("node:path");
const {projectionGradeDecision:decision,projectionMarketBadge:badge}=require("./load-typescript.cjs")(path.resolve(__dirname,"../lib/projectionGradeBadge.ts"));
const date="2031-12-04",tip=Date.parse(date+"T22:00:00Z"),now=tip-7200000;
const game={sport:"NBA",id:"12345",away:"Visitors",home:"Hosts",date,tip,recordId:"capture",lockedAt:new Date(now-60000).toISOString(),scheduled:true};
const card={gameId:game.id,away:game.away,home:game.home,tipoff:new Date(tip).toISOString(),lockedAt:game.lockedAt,
 markets:[{market:"Spread",grade:"A",pick:"Hosts -2.5",line:-2.5},{market:"Total",grade:"B",pick:"Under 211",line:211}]};
const pending={...card,expiresAt:now+60000}, final={...card,date,recordId:game.recordId};
const read=(finals=[],ps=[pending],g=game)=>decision(g,{finals,pending:ps},now);
test("published and pending A/B decisions decorate their own precise displayed market",()=>{
 for(const [sport,result] of [["NBA",read()],["NCAAM",read([final])]]) {
  assert.equal(badge(result,"Spread","Hosts -2.5",-2.5,sport)?.grade,"A");
  assert.equal(badge(result,"Total","Under 211",211,sport)?.grade,"B");
  assert.equal(badge(result,"Total","Under 211",211,sport)?.pending,sport==="NBA");
  assert.equal(badge(result,"Spread","Visitors +2.5",2.5,sport),undefined);
  assert.equal(badge(result,"Total","Over 211",211,sport),undefined);
  assert.equal(badge(result,"Total","Under 211.5",211.5,sport),undefined);
  assert.equal(badge(result,"Total","Under 212",211,sport),undefined);
  assert.equal(badge({...result,markets:[...card.markets,card.markets[0]]},"Spread","Hosts -2.5",-2.5,sport),undefined);
 }
 assert.equal(badge(read([{...final,markets:[]}]),"Total","Under 211",211,"NBA"),undefined);
});
test("dropped, expired, ambiguous and mismatched receipts disappear",()=>{
 for(const p of [{expiresAt:now},{tipoff:new Date(tip+1).toISOString()},{gameId:"54321"},{date:"2031-12-03"},{home:"Visitors"},{lockedAt:new Date(now).toISOString()}])
   assert.equal(read([],[{...pending,...p}]),undefined);
 assert.equal(read([],[]),undefined);assert.equal(read([],[pending,pending]),undefined);
 assert.equal(read([{...final,recordId:"another"}]),undefined);assert.equal(read([final,final]),undefined);
 assert.equal(read([],[pending],{...game,scheduled:false}),undefined);
 assert.ok(read([final],[],{...game,scheduled:false}));
});
test("NFL uses the published side orientation with exact market and line",()=>{
 const nfl={...game,sport:"NFL",away:"Kansas City Chiefs",home:"Los Angeles Rams"};
 const r=read([{...final,away:"KC",home:"LA",markets:[{market:"Spread",side:"KC",line:2.5,grade:"B"}]}],[],nfl);
 assert.equal(badge(r,"Spread","Kansas City Chiefs +2.5",2.5,"NFL")?.grade,"B");
 assert.equal(badge(r,"Spread","Los Angeles Rams +2.5",2.5,"NFL"),undefined);
 assert.equal(badge(r,"Total","Over 2.5",2.5,"NFL"),undefined);
});
