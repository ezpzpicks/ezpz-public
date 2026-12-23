import {publishingEnabled} from "./publishingJournal";
import events from "../data/official-work-props.json";
import nba from "../data/nba-prop-editorial.json";
import nbaOut from "../data/nba-prop-withdrawals.json";
import nfl from "../data/nfl-editorial-findings.json";
import nflOut from "../data/nfl-prop-withdrawals.json";
import observations from "../data/nfl-prop-observations.json";
import analyst from "../data/nfl-analyst-ledger.json";
import finals from "../data/editorial-prop-finals.json";
import { readBoard } from "./nbaPropEditorial";
import { readFindings, focusRows } from "./nflEditorialFindings";
import { readObservations } from "./nflPropObservations";
import { readLedger } from "./nflAnalystLedger";
import { editorialRecords, type Final } from "./editorialPropRecords";
import { officialWorkProps, type Event } from "./officialWorkProps";

export function readOfficialWorkProps(sport:string,date?:string,now=Date.now()) {
  if (!events.length || (sport!=="NFL" && sport!=="NBA")) return [];
  const scoped=(events as Event[]).filter(e=>e.kind==="production-readback"?e.id.startsWith("work-prop/"+sport+"/"):e.sport===sport);
  if (!scoped.length) return [];
  const findings=sport==="NFL"?readFindings(nfl):[];
  const board=sport==="NBA"?readBoard(nba):undefined;
  const records=board
    ? editorialRecords(sport,board.findings.map(f=>({...f,start:f.tip})),board.quotes,nbaOut,finals as Final[])
    : editorialRecords(sport,findings.map(f=>({...f,start:f.kickoff})),readObservations(observations,focusRows(findings,readLedger(analyst))).filter(q=>q.kind==="market"),nflOut,finals as Final[]);
  return officialWorkProps(scoped,records,now).filter(p=>!date || p.date===date);
}

// Production reader overlays only committed publication entries on immutable history.
export async function readPublishedOfficialWorkProps(sport:string,date?:string,now=Date.now()) {
  if(sport!=="NBA"&&sport!=="NFL") return [];
  if(!publishingEnabled()) return readOfficialWorkProps(sport,date,now);
  const {readPropState,propRecords}=await import("./propPublishingState");
  const state=await readPropState(sport);
  const scoped=state.events.filter(e=>e.kind==="production-readback"?e.id.startsWith("work-prop/"+sport+"/"):e.sport===sport);
  return officialWorkProps(scoped,propRecords(sport,state,now),now).filter(p=>!date||p.date===date);
}
