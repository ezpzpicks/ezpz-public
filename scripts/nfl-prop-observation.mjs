import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {focusRows,readFindings} from "../lib/nflEditorialFindings.ts";
import {readLedger} from "../lib/nflAnalystLedger.ts";
import {validateObservationAppend} from "../lib/nflPropObservations.ts";
const [mode,file,candidate]=process.argv.slice(2);
const data=fileURLToPath(new URL("../data/",import.meta.url));
const ledger=path.join(data,"nfl-prop-observations.json");
const read=f=>JSON.parse(fs.readFileSync(f,"utf8"));
const focus=focusRows(readFindings(read(path.join(data,"nfl-editorial-findings.json"))),readLedger(read(path.join(data,"nfl-analyst-ledger.json"))));
if(mode==="check" && file && candidate){
  validateObservationAppend(read(file),read(candidate),focus);
} else if(mode==="append" && file && !candidate){
  const lock=ledger+".lock", fd=fs.openSync(lock,"wx");
  let temp;
  try {
    const previous=read(ledger),next=[...previous,read(file)];
    validateObservationAppend(previous,next,focus);
    temp=fs.mkdtempSync(path.join(data,".obs-"));
    const stage=path.join(temp,"ledger.json");
    fs.writeFileSync(stage,JSON.stringify(next,null,2)+"\n");
    fs.renameSync(stage,ledger);
  } finally {
    if(temp) fs.rmSync(temp,{recursive:true});
    fs.closeSync(fd);fs.unlinkSync(lock);
  }
} else throw Error("Use append EVENT.json or check DEPLOYED.json CANDIDATE.json");
console.log("Observation validation passed.");
