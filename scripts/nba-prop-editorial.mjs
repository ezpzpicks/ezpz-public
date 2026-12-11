import {verifyPretip} from "./nba-pretip.mjs";
import {verifyEspn} from "./nba-espn-pretip.mjs";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {appendCheck,easternDate,readBoard} from "../lib/nbaPropEditorial.ts";
import {contractKey} from "../lib/editorialLineReview.ts";
const ledger=fileURLToPath(new URL("../data/nba-prop-editorial.json",import.meta.url));
const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));
const [mode,path]=process.argv.slice(2);
if(mode==="coverage" && path){
  const day=Date.parse(path+"T12:00:00Z");
  if(!/^\d{4}-\d{2}-\d{2}$/.test(path)||!Number.isFinite(day)||easternDate(day)!==path) throw Error("Use coverage YYYY-MM-DD");
  const now=Date.now(),{findings,quotes}=readBoard(read(ledger),now);
  const observed=new Set(quotes.map(contractKey));
  const unobserved=findings.filter(f=>f.date===path&&Date.parse(f.tip)>now&&!observed.has(contractKey(f)))
    .map(({eventId,playerId,player,market,tip})=>({eventId,playerId,player,market,tip}));
  console.log(JSON.stringify({date:path,unobserved},null,2));
  process.exit(0);
}
if(mode==="preflight" && path){
  console.log(await verifyPretip(read(path)));
  process.exit(0);
}
if(!["append","check","check-espn"].includes(mode)||!path) throw Error("Use append EVENT.json, check PRODUCTION_LEDGER.json, or coverage YYYY-MM-DD");
const lock=ledger+".lock";
const fd=fs.openSync(lock,"wx");
try{
  const local=read(ledger),previous=mode==="append"?local:read(path),next=mode==="append"?[...local,read(path)]:local;
  const {findings}=appendCheck(previous,next);
  const checked=new Set();
  for(const e of next.slice(previous.length)){
    const f=findings.find(f=>f.eventId===e.eventId&&f.playerId===e.playerId&&f.market===e.market);
    if(checked.has(f))continue;
    console.log(await (mode==="check-espn"?verifyEspn:verifyPretip)(f));
    checked.add(f);
  }
  appendCheck(previous,next);
  if(mode==="append"){
    fs.writeFileSync(lock+".stage",JSON.stringify(next,null,2)+"\n");fs.renameSync(lock+".stage",ledger);
  }
}finally{fs.closeSync(fd);if(fs.existsSync(lock+".stage")) fs.unlinkSync(lock+".stage");fs.unlinkSync(lock);}
