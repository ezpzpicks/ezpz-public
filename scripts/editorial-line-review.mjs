import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {heldContracts} from "../lib/editorialLineReview.ts";
import {readBoard} from "../lib/nbaPropEditorial.ts";
import {readFindings,focusRows} from "../lib/nflEditorialFindings.ts";
import {readObservations} from "../lib/nflPropObservations.ts";
import {readLedger} from "../lib/nflAnalystLedger.ts";
const [mode,sport,file]=process.argv.slice(2);
if (!["append","check"].includes(mode)||!["nba","nfl"].includes(sport)||!file) throw Error("Use append SPORT REVIEW.json or check SPORT DEPLOYED_PREFIX.json");
const path=name=>fileURLToPath(new URL("../data/"+name+".json",import.meta.url));
const read=file=>JSON.parse(fs.readFileSync(file,"utf8"));
const ledger=path(sport+"-editorial-line-reviews"), lock=ledger+".lock";
const fd=fs.openSync(lock,"wx");
try {
  const stored=read(ledger),prior=mode==="check"?read(file):stored,next=mode==="append"?[...stored,read(file)]:stored;
  if (!Array.isArray(prior)||next.length<prior.length||prior.some((r,i)=>JSON.stringify(r)!==JSON.stringify(next[i]))) throw Error("Changed production prefix");
  let findings,quotes;
  if(sport==="nba") ({findings,quotes}=readBoard(read(path("nba-prop-editorial"))));
  else {
    findings=readFindings(read(path("nfl-editorial-findings")));
    quotes=readObservations(read(path("nfl-prop-observations")),focusRows(findings,readLedger(read(path("nfl-analyst-ledger"))))).filter(q=>q.kind==="market");
  }
  const withdrawals=read(path(sport+"-prop-withdrawals"));
  for (const row of next.slice(prior.length)) {
    if (row.action==="reactivate" && withdrawals.some(w=>w.eventId===row.eventId && w.playerId===row.playerId)) throw Error("Official withdrawal still applies");
  }
  heldContracts(next,findings,quotes,prior.length);
  if(mode==="append"){
    fs.writeFileSync(lock+".stage",JSON.stringify(next,null,2)+"\n");
    fs.renameSync(lock+".stage",ledger);
  }
} finally {fs.closeSync(fd);fs.rmSync(lock+".stage",{force:true});fs.unlinkSync(lock);}
