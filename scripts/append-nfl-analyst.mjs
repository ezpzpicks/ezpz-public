/** Local Git-review intake. Input contains only reviewed events authorized for the public site. */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validateAppend} from "../lib/nflAnalystLedger.ts";
import {validateFindingAppend} from "../lib/nflEditorialFindings.ts";
import {validateReplayAppend} from "../lib/nflPracticeReplay.ts";
const [input]=process.argv.slice(2);
if(!input) throw Error("Supply one reviewed selection or result JSON file.");
const submitted=JSON.parse(fs.readFileSync(input,"utf8"));
const event=Array.isArray(submitted) && submitted.length===1 && submitted[0]?.mode==="retrospective-practice-replay"?submitted[0]:submitted;
const finding=event.kind==="finding";
const replay=event.mode==="retrospective-practice-replay";
const ledger=fileURLToPath(new URL(replay?"../data/nfl-practice-replays.json":finding?"../data/nfl-editorial-findings.json":"../data/nfl-analyst-ledger.json",import.meta.url));
const lock=fs.mkdtempSync(path.join(path.dirname(ledger),".analyst-stage-"));
const guard=ledger+".lock";
let fd;
try {
  fd=fs.openSync(guard,"wx");
  const previous=JSON.parse(fs.readFileSync(ledger,"utf8"));
  const next=[...previous,event];
  if(replay) validateReplayAppend(previous,next); else if(finding) validateFindingAppend(previous,next); else validateAppend(previous,next);
  const stage=path.join(lock,"ledger.json");
  fs.writeFileSync(stage,JSON.stringify(next,null,2)+"\n");
  fs.renameSync(stage,ledger);
  console.log("Reviewed event appended locally:",event.id??event.date);
} finally {
  if(fd!==undefined){fs.closeSync(fd);fs.unlinkSync(guard);}
  fs.rmSync(lock,{recursive:true});
}
