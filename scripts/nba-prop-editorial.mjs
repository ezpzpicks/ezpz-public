import {verifyPretip} from "./nba-pretip.mjs";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {appendCheck} from "../lib/nbaPropEditorial.ts";
const ledger=fileURLToPath(new URL("../data/nba-prop-editorial.json",import.meta.url));
const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));
const [mode,path]=process.argv.slice(2);
if(mode==="preflight" && path){
  console.log(await verifyPretip(read(path)));
  process.exit(0);
}
if(!["append","check"].includes(mode)||!path) throw Error("Use append EVENT.json or check PRODUCTION_LEDGER.json");
const lock=ledger+".lock";
const fd=fs.openSync(lock,"wx");
try{
  const local=read(ledger),previous=mode==="append"?local:read(path),next=mode==="append"?[...local,read(path)]:local;
  const {findings}=appendCheck(previous,next);
  for(const e of next.slice(previous.length)){
    const f=findings.find(f=>f.eventId===e.eventId&&f.playerId===e.playerId&&f.market===e.market);
    console.log(await verifyPretip(f));
  }
  appendCheck(previous,next);
  if(mode==="append"){
    fs.writeFileSync(lock+".stage",JSON.stringify(next,null,2)+"\n");fs.renameSync(lock+".stage",ledger);
  }
}finally{fs.closeSync(fd);if(fs.existsSync(lock+".stage")) fs.unlinkSync(lock+".stage");fs.unlinkSync(lock);}
