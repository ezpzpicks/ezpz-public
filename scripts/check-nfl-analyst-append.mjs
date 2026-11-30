import fs from "node:fs";
import {validateAppend} from "../lib/nflAnalystLedger.ts";
const [previous,candidate]=process.argv.slice(2);
if(!previous || !candidate) throw Error("Pass the deployed ledger and the proposed ledger paths.");
const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));
validateAppend(read(previous),read(candidate));
console.log("Analyst ledger append validated.");
