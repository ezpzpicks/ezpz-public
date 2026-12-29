const test=require("node:test"),assert=require("node:assert/strict"),path=require("node:path");
const load=require("./load-typescript.cjs");
const {verifiedNbaCombinedInputs,pdfUrl}=load(path.resolve(__dirname,"../lib/nbaCombinedSpreadInputs.ts"));
const f={date:"2026-12-21",gameId:"401910160",tipoff:"2026-12-22T00:00:00.000Z",away:"New York Knicks",home:"Cleveland Cavaliers",homeId:"5",awayId:"18"};
const h={schema:"nba-combined-history-v1",date:f.date,gameId:f.gameId,tipoff:f.tipoff,homeId:f.homeId,awayId:f.awayId,
  venue:"home",season:2027,rating:{margin:7,homeGames:28,awayGames:28},observedAt:"2026-12-21T19:00:00Z",through:"2026-12-20",
  history:[],players:{},roster:null};
const quote={at:"2026-12-21T23:40:00Z"};
const witness=(time,observed,hash="a")=>({schema:"nba-spread-report-receipt-v1",date:f.date,gameId:f.gameId,tipoff:f.tipoff,homeId:f.homeId,
  awayId:f.awayId,publishedAt:time,observedAt:observed,sha256:hash.repeat(64),url:pdfUrl(Date.parse(time)),
  teams:{"New York Knicks":{name:"Out"},"Cleveland Cavaliers":{player:"Available"}}});
const early=witness("2026-12-21T23:00:00Z","2026-12-21T23:01:10Z");
const late=witness("2026-12-21T23:30:00Z","2026-12-21T23:31:10Z","b");
test("exact T-60 and floor of the quote clock require actual same-edition body receipts",()=>{
 assert.match(pdfUrl(Date.parse(late.publishedAt)), /2026-12-21_06_30PM\.pdf$/);
 assert.equal(verifiedNbaCombinedInputs(f,quote,{history:h,reports:[early,late]}).reportsPaired,true);
 assert.equal(verifiedNbaCombinedInputs(f,quote,{history:h,reports:[early,{...late,observedAt:"2026-12-21T23:40:01Z"}]}).reportsPaired,false);
 assert.equal(verifiedNbaCombinedInputs(f,{at:"2026-12-21T23:45:00Z"},{history:h,reports:[early,late]}).reportsPaired,false);
 assert.equal(verifiedNbaCombinedInputs(f,quote,{history:h,reports:[{...early,observedAt:"2026-12-21T23:15:00Z"},late]}).reportsPaired,false);
 assert.equal(verifiedNbaCombinedInputs(f,quote,{history:h,reports:[early,{...late,awayId:"9"}]}).reportsPaired,false);
 assert.equal(verifiedNbaCombinedInputs(f,quote,{history:h,reports:[early,late,{...late,sha256:"c".repeat(64)}]}).reportsPaired,false);
 assert.equal(verifiedNbaCombinedInputs(f,quote,{history:h,reports:[early,late],reportsUnavailable:true}),undefined);
 assert.equal(verifiedNbaCombinedInputs(f,quote,{history:{...h,observedAt:"2026-12-21T23:41:00Z"},reports:[early,late]}),undefined);
});

test("NBA report-name aliases require exact known player ID and team",()=>{
 const clock = '2026-12-29T00:40:19.810Z', tipoff = '2026-12-29T01:00:00Z', date = '2026-12-28';
 function fixture(teamId, home, canonical, alias, id) {
  const f = {date, gameId:'fixture', tipoff, homeId:teamId, awayId:'5', home, away:'Cleveland Cavaliers'};
  const h = {...f, schema:'nba-combined-history-v1', observedAt:'2026-12-28T14:00:00Z', through:'2026-12-27', season:2027, venue:'home', rating:{margin:12,homeGames:20,awayGames:20}, history:[[teamId,[id,'1','3','4','6']],['5',['7','8','9','10','11']]].map(([teamId, ids])=>({gameId:'past-'+teamId,teamId,season:2027,date:'2026-12-27',box:ids.map(playerId=>({playerId,minutes:10,pie:.1})),rotations:null})), roster:{date:'2026-12-27', teams:{[teamId]:[id,'1','3','4','6'],'5':['7','8','9','10','11']}}, players:{[teamId]:[{nameKey:canonical,playerId:id}],'5':[{nameKey:'jaylontyson',playerId:'7'}]}};
  const receipt = (time,seen)=>({...f,schema:'nba-spread-report-receipt-v1',publishedAt:time,observedAt:seen,url:pdfUrl(Date.parse(time)),sha256:'a'.repeat(64),teams:{[home]:{[alias]:'Available'},'Cleveland Cavaliers':{jaylontyson:'Out'}}});
  const reports=[receipt('2026-12-29T00:00:00Z','2026-12-29T00:01:00Z'),receipt('2026-12-29T00:30:00Z','2026-12-29T00:31:00Z')];
  return {f,h,reports,eval: (history=h, rs=reports)=>verifiedNbaCombinedInputs(f,{at:clock},{history,reports:rs})};
 }
 for (const [team,home,canonical,alias,id] of [['2','Boston Celtics','chriscenacjr','christophercenacjr','1643416'],['22','Portland Trail Blazers','yanghansen','hansenyang','1642905']]) {
  const t=fixture(team,home,canonical,alias,id);
  assert.ok(t.eval().availability);
  assert.equal(t.eval({...t.h,players:{...t.h.players,[team]:[{nameKey:canonical,playerId:'999'}]}}).availability,null);
  assert.equal(t.eval({...t.h,players:{...t.h.players,[team]:[{nameKey:canonical,playerId:id},{nameKey:alias,playerId:'999'}]}}).availability,null);
  assert.ok(t.eval({...t.h,players:{...t.h.players,[team]:[{nameKey:alias,playerId:id}]}}).availability);
  assert.equal(fixture('99',home,canonical,alias,id).eval().availability,null);
  let reports=structuredClone(t.reports); reports[1].teams[home]={[alias]:'Available',[canonical]:'Out'};
  assert.equal(t.eval(t.h,reports).availability,null);
  reports=structuredClone(t.reports);reports[1].teams[home]={['misspelt'+alias]:'Out'};
  assert.equal(t.eval(t.h,reports).availability,null);
  assert.equal(t.eval(t.h,[]).reportsPaired,false);
 }
});

test('per-game market, report and grade collection isolation',async()=>{
  await import('../scripts/test-nba-game-isolation.mjs');
});
