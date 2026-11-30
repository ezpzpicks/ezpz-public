import {readFileSync} from "node:fs";
import {readFindings,focusRows} from "../lib/nflEditorialFindings.ts";
import {readLedger} from "../lib/nflAnalystLedger.ts";
import {readObservations} from "../lib/nflPropObservations.ts";
import {readBoard} from "../lib/nbaPropEditorial.ts";
import {editorialRecords} from "../lib/editorialPropRecords.ts";
const read=n=>JSON.parse(readFileSync(new URL("../data/"+n+".json",import.meta.url)));
export function loadRecords(sport,finals=read("editorial-prop-finals")){
  if(sport==="NBA"){
    const raw=read("nba-prop-editorial"),board=readBoard(raw);
    return editorialRecords(sport,board.findings.map(f=>({...f,start:f.tip})),raw.filter(x=>x.kind==="market"),read("nba-prop-withdrawals"),finals);
  }
  if(sport!=="NFL")throw Error("Unknown sport");
  const fs=readFindings(read("nfl-editorial-findings"));
  const obs=readObservations(read("nfl-prop-observations"),focusRows(fs,readLedger(read("nfl-analyst-ledger"))));
  return editorialRecords(sport,fs.map(f=>({...f,start:f.kickoff})),obs.filter(o=>o.kind==="market"),read("nfl-prop-withdrawals"),finals);
}
