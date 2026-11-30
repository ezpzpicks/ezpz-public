import {parseHTML} from "linkedom";
import {readFileSync, writeFileSync, renameSync, mkdtempSync, rmSync} from "node:fs";
import {fileURLToPath,pathToFileURL} from "node:url";
import {join} from "node:path";
import {readFindings,instant} from "../lib/nflEditorialFindings.ts";
import {injuryReportUrl,withdrawnSubjects} from "../lib/nflScoutingAvailability.ts";

const need=(ok,msg)=>{if(!ok)throw Error(msg)};
const text=node=>node?.textContent.trim().replace(/\s+/g," ");
const exact=(nodes,msg)=>{need(nodes.length===1,msg);return nodes[0]};
const eastern=(date,options)=>new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",...options}).format(date);

export function officialOut(html,f) {
  const {document}=parseHTML(html);
  need(exact([...document.querySelectorAll('link[rel=canonical]')],"ambiguous canonical").getAttribute("href")===injuryReportUrl(f.eventId),"wrong NFL report");
  const teams=f.eventId.split("_").slice(2);
  const unit=exact([...document.querySelectorAll("section.nfl-o-injury-report__unit")].filter(u=>
    [...u.querySelectorAll(".nfl-c-matchup-strip__team-abbreviation")].map(text).join("|")===teams.join("|")),"missing or ambiguous ordered matchup");
  let heading=unit.previousElementSibling;
  while(heading && heading.tagName!=="H2") heading=heading.previousElementSibling;
  const kick=new Date(f.kickoff);
  need(text(heading)?.replace(/(\d)(ST|ND|RD|TH)\b/g,"$1")===eastern(kick,{weekday:"long",month:"long",day:"numeric"}).toUpperCase(),"wrong game day");
  const time=[text(exact([...unit.querySelectorAll(".nfl-c-matchup-strip__date-time")],"missing kickoff")),text(exact([...unit.querySelectorAll(".nfl-c-matchup-strip__date-timezone")],"missing timezone"))].join(" ");
  need(time===eastern(kick,{hour:"numeric",minute:"2-digit",timeZoneName:"short"}),"wrong kickoff");
  const names=[...unit.querySelectorAll(".nfl-c-matchup-strip__team-fullname")].map(text);
  need(names.length===2 && names[0]!==names[1],"ambiguous teams");
  const title=exact([...unit.querySelectorAll(".nfl-t-stats__title")].filter(t=>text(t)===names[teams.indexOf(f.team)]),"missing injury team");
  const table=exact([...(title.nextElementSibling?.querySelectorAll("table")??[])],"missing team table");
  need([...table.querySelectorAll("thead th")].map(text).join("|")==="Player|Position|Injuries|Practice Status|Game Status","unexpected table");
  const row=exact([...table.querySelectorAll("tbody tr")].filter(tr=>text(tr.querySelector("td:first-child a"))===f.player),"missing or ambiguous exact full name");
  const cells=[...row.querySelectorAll("td")];
  need(cells.length===5 && text(cells[4])==="Out","player lacks official game status Out");
  const profile=exact([...cells[0].querySelectorAll("a")],"ambiguous player link").getAttribute("href");
  need(/^\/players\/[a-z0-9-]+\/$/.test(profile),"missing NFL player profile");
  return profile;
}

async function review(f) {
  need(Date.now()<instant(f.kickoff),"kickoff passed");
  const source=injuryReportUrl(f.eventId);
  const res=await fetch(source,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(30000)});
  need(res.ok && res.url===source,"official report unavailable");
  const playerProfile=officialOut(await res.text(),f);
  need(Date.now()<instant(f.kickoff),"kickoff passed during review");
  const {date,eventId,playerId,player,team,kickoff}=f;
  return {sport:"NFL",status:"Out",date,eventId,playerId,player,team,kickoff,source,playerProfile,reviewedAt:new Date().toISOString()};
}

async function run([mode,arg,id]) {
  const dir=fileURLToPath(new URL("../data/",import.meta.url));
  const file=join(dir,"nfl-prop-withdrawals.json");
  const read=p=>JSON.parse(readFileSync(p,"utf8"));
  const findings=readFindings(read(join(dir,"nfl-editorial-findings.json")));
  const rows=read(file);
  withdrawnSubjects(rows,findings);
  if(mode==="check-prefix"){
    const old=read(arg);
    need(Array.isArray(old) && rows.length>=old.length && old.every((r,i)=>JSON.stringify(r)===JSON.stringify(rows[i])),"historical withdrawal changed");
    for(const r of rows.slice(old.length)){
      const f=findings.find(f=>f.eventId===r.eventId && f.playerId===r.playerId);
      need((await review(f)).playerProfile===r.playerProfile,"NFL identity changed");
    }
    return;
  }
  need(["append","check"].includes(mode),"use append/check EVENT_ID GSIS_ID or check-prefix PREVIOUS_JSON");
  const f=findings.find(f=>f.eventId===arg && f.playerId===id);
  need(f,"unknown scouting subject");
  const receipt=await review(f);
  if(mode==="check"){
    need(rows.some(r=>r.eventId===arg && r.playerId===id && r.playerProfile===receipt.playerProfile),"no matching withdrawal");
  } else {
    const next=[...rows,receipt];
    withdrawnSubjects(next,findings);
    const tmp=mkdtempSync(join(dir,".nfl-out-"));
    try {writeFileSync(join(tmp,"ledger"),JSON.stringify(next,null,2)+"\n");renameSync(join(tmp,"ledger"),file);}
    finally {rmSync(tmp,{recursive:true,force:true});}
  }
  console.log(f.eventId,f.playerId,receipt.playerProfile,receipt.source);
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await run(process.argv.slice(2));
