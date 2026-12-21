const test=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const { fitNbaCombinedRatings, selectNbaCombinedSpread: pick }=require("./load-typescript.cjs")(path.join(__dirname,"../lib/nbaCombinedSpread.ts"));
const quote={quoteValid:true,homeHandicap:-4,firstHomeHandicap:-4,
 reportsPaired:true,availability:{pending:10,cleared:10,ruledOut:19.999,adjustedPending:20,adjustedCleared:20},
 rating:{margin:-7,homeGames:8,awayGames:8}};
test("availability wins a conflict with the team margin",()=>{
 assert.equal(pick(quote).side,1); assert.equal(pick(quote).branch,"Availability");
});
test("strict out veto and unfavorable move fall through to team margin",()=>{
 assert.equal(pick({...quote,availability:{...quote.availability,ruledOut:20}}).side,-1);
 assert.equal(pick({...quote,homeHandicap:-3.5}).side,-1);
 assert.equal(pick({...quote,reportsPaired:false}).side,-1);
 assert.equal(pick({...quote,availability:null}).side,0);
});
test("margin score and exact-line gap are separate requirements; warnings do not veto",()=>{
 const x={...quote,reportsPaired:false,homeHandicap:-4,firstHomeHandicap:-5,
 rating:{...quote.rating,margin:9}};
 assert.equal(pick(x).score,6); assert.equal(pick(x).adverseHomeFavoriteMove,true);
 assert.equal(pick({...x,rating:{...x.rating,homeGames:4}}).side,0);
 assert.equal(pick({...x,rating:{...x.rating,margin:23},homeHandicap:-24}).side,0);
 assert.equal(pick({...x,homeHandicap:0}).side,0);
 assert.equal(pick({...x,quoteValid:false}).side,0);
});
test("no same-day or other-season leakage and neutral field disables court terms",()=>{
 const teams=Array.from({length:30},(_,i)=>String(i+1));
 const g={gameId:"1",season:2027,date:"2026-10-21",homeId:"1",awayId:"2",neutral:false,homePoints:115,awayPoints:105};
 const next={...g,date:"2026-10-22"};
 const clean=fitNbaCombinedRatings(next.date,next.season,teams,[g])(next);
 const extra=fitNbaCombinedRatings(next.date,next.season,teams,[g,{...g,date:next.date,homePoints:140},{...g,season:2026,homePoints:140}]);
 assert.equal(clean.homeGames,1);
 assert.equal(extra(next).margin,clean.margin);
 assert.ok(Math.abs(extra({...next,neutral:true}).margin)<clean.margin);
});

const { nbaCombinedAvailability }=require("./load-typescript.cjs")(path.join(__dirname,"../lib/nbaCombinedAvailability.ts"));
const snapshot=(publishedAt,observedAt,playerStatus)=>({eventId:"same",publishedAt,observedAt,
 statuses:new Map([["H",new Map([["star",playerStatus]])],["A",new Map([["away","Out"]])]])});
const availInput=()=>({
 eventId:"same",tipoff:"2026-12-21T23:00:00Z",quoteAt:"2026-12-21T22:45:20Z",
 game:{date:"2026-12-21",season:2027,homeId:"H",awayId:"A",neutral:false},
 early:snapshot("2026-12-21T22:00:00Z","2026-12-21T22:00:00Z","Questionable"),
 late:snapshot("2026-12-21T22:45:00Z","2026-12-21T22:45:12Z","Available"),
 roster:null,history:[{date:"2026-12-20",season:2027,gameId:"prior",teamId:"H",
 box:[{playerId:"star",minutes:35,pie:.16},{playerId:"backup",minutes:30,pie:.2},
      ...["c","d","e"].map(playerId=>({playerId,minutes:27,pie:.1}))],
 rotations:[{playerId:"star",entered:0,exited:400},{playerId:"backup",entered:400,exited:720}]}]
});
test("direct replacement PIE discounts explicit clearance, and a same-day box never leaks",()=>{
 const input=availInput();
 const out=nbaCombinedAvailability(input);
 assert.equal(out.pending,7); assert.equal(out.cleared,7); assert.ok(out.adjustedCleared<7);
 input.history.push({...input.history[0],date:"2026-12-21"});
 assert.deepEqual(nbaCombinedAvailability(input),out);
});
test("after-quote observation and absent opposing report block only the availability evidence",()=>{
 const input=availInput();
 assert.equal(nbaCombinedAvailability({...input,late:{...input.late,observedAt:"2026-12-21T22:45:21Z"}}),null);
 input.late.statuses.delete("A");
 assert.equal(nbaCombinedAvailability(input),null);
});
