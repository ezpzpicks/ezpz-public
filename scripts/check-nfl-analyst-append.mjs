import fs from "node:fs";
import {validateAppend} from "../lib/nflAnalystLedger.ts";
import {validateFindingAppend} from "../lib/nflEditorialFindings.ts";
import {validateReplayAppend} from "../lib/nflPracticeReplay.ts";
const [previous,candidate,kind]=process.argv.slice(2);
if(!previous || !candidate) throw Error("Pass the deployed ledger and the proposed ledger paths.");
const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));
(kind==="practice"?validateReplayAppend:kind==="finding"?validateFindingAppend:validateAppend)(read(previous),read(candidate));
console.log("Analyst ledger append validated.");
