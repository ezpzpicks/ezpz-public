/** Local Git-review intake. Input contains only reviewed events authorized for the public site. */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validateAppend} from "../lib/nflAnalystLedger.ts";
const ledger=fileURLToPath(new URL("../data/nfl-analyst-ledger.json",import.meta.url));
const [input]=process.argv.slice(2);
if(!input) throw Error("Supply one reviewed selection or result JSON file.");
const event=JSON.parse(fs.readFileSync(input,"utf8"));
const lock=fs.mkdtempSync(path.join(path.dirname(ledger),".analyst-stage-"));
const guard=ledger+".lock";
let fd;
try {
  fd=fs.openSync(guard,"wx");
  const previous=JSON.parse(fs.readFileSync(ledger,"utf8"));
  const next=[...previous,event];
  validateAppend(previous,next);
  const stage=path.join(lock,"ledger.json");
  fs.writeFileSync(stage,JSON.stringify(next,null,2)+"\n");
  fs.renameSync(stage,ledger);
  console.log("Reviewed event appended locally:",event.id);
} finally {
  if(fd!==undefined){fs.closeSync(fd);fs.unlinkSync(guard);}
  fs.rmSync(lock,{recursive:true});
}
