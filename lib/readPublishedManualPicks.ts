import { getApprovedManualPicks } from "./manualEzpzPicks";
import { readJournal, type PublicationSport } from "./publishingJournal";
import type { McpSport } from "./ezpzMcpPicks";
const SPORTS:PublicationSport[]=["NBA","NFL","NCAAM","NCAAF"];
export async function readPublishedManualPicks(sport?:McpSport,date?:string,now=Date.now()){
  const leagues=SPORTS.filter(s=>!sport||s===sport);
  const journal=(await Promise.all(leagues.map(readJournal))).flat();
  return getApprovedManualPicks(sport,date,now,journal.filter(r=>r.payload.kind==="manual-publish").map(r=>r.payload.pick));
}
