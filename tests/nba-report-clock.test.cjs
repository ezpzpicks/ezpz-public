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
