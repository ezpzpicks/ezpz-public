const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),ts=require("typescript"),{createHash}=require("node:crypto");
require.extensions[".ts"]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f);
const {makeContext,seedHistory,checkEvent,priorMarket}=require("../lib/nflAstraHistory.ts");
const {checkpointInsert}=require("../lib/nflAstraCheckpoints.ts");
const {DatabaseSync}=require("node:sqlite");
const pilot=require("../data/nfl-astra-week14.json");
const game=(g,week,day)=>({...g,day,season:2026,week,type:"REG",key:[2026,week,g.away,g.home].join("_"),hs:null,as:null,
  homeRest:g.home_rest,awayRest:g.away_rest});
function event(g,final=false){return {id:g.id,date:g.tip,week:{number:g.week},season:{year:2026,type:2},competitions:[
  {id:g.id,date:g.tip,timeValid:true,neutralSite:!!g.neutral,status:{period:final?4:0,type:{name:final?"STATUS_FINAL":"STATUS_SCHEDULED",completed:final}},
   competitors:[["home",g.home,g.hs],["away",g.away,g.as]].map(([homeAway,abbreviation,s])=>({homeAway,team:{abbreviation},score:String(s??0)}))}]};}
const past=seedHistory.map(r=>({...r,type:"REG",week:Number(r.key.split("_")[1])}));
test("season seed reconstructs every original Sunday feature and holds incomplete history",()=>{
  const today=pilot.games.map(g=>game(g,14,pilot.date)), schedule=[...past,...today], events=today.map(g=>event(g));
  const day=makeContext(pilot.date,schedule,seedHistory,events,Date.parse(pilot.date));
  for(const [i,g] of day.games.entries()) for(const [k,v] of Object.entries(g.lag))assert.ok(Math.abs(v-pilot.games[i].lag[k])<1e-12,k);
  assert.throws(()=>makeContext(pilot.date,schedule,seedHistory.slice(1),events,Date.parse(pilot.date)),/Missing verified/);
  assert.equal(makeContext("2026-12-16",schedule,seedHistory,[],0),null);
});
test("Thursday rollover uses completed prior week and rejects playoff or started event",()=>{
  const today=game({id:"401873124",home:"LAC",away:"SF",tip:"2026-12-18T01:15:00Z",neutral:0,div:0,home_rest:4,away_rest:4},15,"2026-12-17");
  const previous=["LAC","SF"].map((home,i)=>({key:"test"+i,home,away:i?"NYJ":"NYG",hs:24,as:17,mm:2,day:"2026-12-13",week:14,type:"REG"}));
  const schedule=[...past,...previous,today], history=[...seedHistory,...previous], events=[event(today)];
  assert.equal(makeContext(today.day,schedule,history,events,Date.parse(today.day)).week,15);
  assert.throws(()=>makeContext(today.day,schedule,history,events,Date.parse(today.tip)),/started/);
  assert.throws(()=>checkEvent({...today,type:"WC"},events,false),/identity/);
  assert.throws(()=>makeContext(today.day,schedule,history.slice(0,-1),events,0),/Missing verified/);
});
test("nonqualifier archive requires exact original four sides and pre-cutoff receipt",()=>{
  const g=game(pilot.games[0],14,pilot.date), tip=Date.parse(g.tip);
  function batch(min){const at=new Date(tip-min*60000).toISOString();return [g.home,g.away,"Over","Under"].map((side,i)=>{
    const market=i<2?"Spread":"Total";
    return {row_index:i,date_key:g.day,game_key:g.key,market,imported_at:at,payload_json:JSON.stringify({Date:g.day,Source:"ScoresAndOdds",
      "Home Team":g.home,"Away Team":g.away,"Game Key":g.key,"Game Time":g.tip,"Snapshot Time ET":at,Market:market,
      Selection:side,Side:side,Line:["-2","2","40","40"][i],"Bets %":"50","Handle %":"50",Odds:"-110"})};});}
  const raw=[...batch(40),...batch(20)];
  assert.equal(priorMarket(g,raw).mm,2);
  assert.throws(()=>priorMarket(g,raw.slice(0,-1)));
  assert.throws(()=>priorMarket(g,raw.map(r=>({...r,imported_at:g.tip}))));
  const other={...raw[0],payload_json:raw[0].payload_json.replace('"-2"','"-3"')};
  assert.throws(()=>priorMarket(g,[...raw,other]),/Conflicting/);
});
test("atomic first valid receipt wins across competing connections; clock guard rejects late candidate",()=>{
 const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),dir=fs.mkdtempSync(path.join(os.tmpdir(),"astra-db-"));
 const db=new DatabaseSync(path.join(dir,"a")),second=new DatabaseSync(path.join(dir,"a"));
 try{db.exec("create table dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at)");
 db.exec(checkpointInsert("Context","2099-01-01","a",{test:1},0));second.exec(checkpointInsert("Context","2099-01-01","a",{test:2},0));
 db.exec(checkpointInsert("Context","2099-01-01","b",{test:3},0,1));
 assert.deepEqual(db.prepare("select payload_json from dataset_rows").all().map(r=>JSON.parse(r.payload_json)),[{test:1}]);
 }finally{second.close();db.close();fs.rmSync(dir,{recursive:true});}
});
