import { createHash } from "node:crypto";
import { readTursoDatasetByDateKeys, runTursoAtomicSql, runTursoSql, invalidateTursoDatasetReadCache, type TursoRow as Row } from "./tursoStore";
import { FIXTURE_REVISION, REVISION_AT, SCHEDULE_OBSERVED, VENUE_ID, scheduleIdentityFields, sameNcaamFixtureIdentity, ncaamFixtureChanged } from "./ncaamFixtureIdentity";
import { totalsResearchSchema } from "./ncaamTotalsResearchStore";
import { ncaamDate } from "./ncaamMarketCore";

const revisions="ncaam_fixture_revisions_v1", superseded="ncaam_fixture_superseded_rows_v1";
const totals="ncaam_totals_forward_decisions", settlements="ncaam_totals_forward_settlements";
const activeDatasets=["weekly_market_trends","public_split_snapshots","ncaam_primary_spreads_v1","ncaam_market_projection_updates","ncaam_scoreboard_lines","ncaam_public_flip_grades_v2"];
const q=(v:unknown)=>"'"+String(v??"").replaceAll("'","''")+"'";
const clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const iso=(t:number)=>new Date(t).toISOString();
export const fixtureRecoverySchema=[
  ...totalsResearchSchema,
  `CREATE TABLE IF NOT EXISTS ${revisions}(revision TEXT PRIMARY KEY,date_key TEXT NOT NULL,game_key TEXT NOT NULL,
    old_schedule TEXT NOT NULL,new_schedule TEXT NOT NULL,observed_at TEXT NOT NULL,committed_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_ncaam_fixture_revisions_event ON ${revisions}(date_key,game_key,observed_at)`,
  `CREATE TABLE IF NOT EXISTS ${superseded}(revision TEXT NOT NULL,dataset TEXT NOT NULL,original_key TEXT NOT NULL,
    original_json TEXT NOT NULL,PRIMARY KEY(revision,dataset,original_key))`
];
const rowColumns=["sport","dataset","row_index","payload_json","source_hash","date_key","game_key","game","market","selection","result","snapshot_time","imported_at"] as const;
const jsonRow=(alias:string)=>"json_object("+rowColumns.flatMap(c=>[q(c),alias+"."+c]).join(",")+")";
const totalColumns=["version","game_id","slate_date","game_key","tip","sealed_at","state","payload_json"] as const;
const totalJson=(alias:string)=>"json_object("+totalColumns.flatMap(c=>[q(c),alias+"."+c]).join(",")+")";
const datasetScope=(g:Row)=>`sport='NCAAM' AND date_key=${q(g.Date)} AND game_key=${q(g["Game Key"])}`;
const canonical=(r:Row)=>JSON.stringify(Object.fromEntries(Object.entries(r).sort(([a],[b])=>a.localeCompare(b))));

/** Only same-date, exact ordered teams, validated ESPN future fixtures may
 * supersede current receipts. Nothing that has started or settled is reopened. */
export function revisedFixture(old:Row,next:Row,observedAt:number) {
  const oldTip=Date.parse(old["Game Time"]), newTip=Date.parse(next["Game Time"]);
  return sameNcaamFixtureIdentity(old,next) && ncaamFixtureChanged(old,next) &&
    old.Status==="STATUS_SCHEDULED" && old.Completed==="FALSE" &&
    next.Status==="STATUS_SCHEDULED" && next.Completed==="FALSE" &&
    next.Source==="ESPN NCAAM schedule; ScoresAndOdds market lines" &&
    Number.isFinite(oldTip) && Number.isFinite(newTip) && Number.isFinite(observedAt) &&
    newTip>observedAt && next.Date===ncaamDate(observedAt) && next.Date===ncaamDate(newTip) &&
    ["true","false"].includes(next["Neutral Site"]) && Boolean(next[VENUE_ID]) &&
    (!old[SCHEDULE_OBSERVED] || Date.parse(old[SCHEDULE_OBSERVED])<observedAt);
}

/** Recheck the exact event independently when a frozen fixture changes. ESPN
 * scoreboard supplies timeValid; summary supplies explicit current pregame
 * status, ordered team IDs and venue. Disagreement is an isolated blocker. */
export function validFixtureWitness(g:Row,payload:any,now:number) {
  const c=payload?.header?.competitions, event=Array.isArray(c)&&c.length===1?c[0]:null;
  const teams=event?.competitors;
  return Boolean(event && String(payload?.header?.id)===g["Game ID"] && String(event.id)===g["Game ID"] &&
    Date.parse(event.date)===Date.parse(g["Game Time"]) && Date.parse(event.date)>now &&
    event.status?.type?.name==="STATUS_SCHEDULED" && event.status.type.state==="pre" &&
    event.status.type.completed===false &&
    String(event.neutralSite)===g["Neutral Site"] && String(payload?.gameInfo?.venue?.id||"")===g[VENUE_ID] &&
    Array.isArray(teams) && teams.length===2 && ["away","home"].every(side=>{
      const found=teams.filter((x:any)=>x.homeAway===side);
      return found.length===1 && String(found[0].team?.id||found[0].id)===g[side==="away"?"Away Team ID":"Home Team ID"];
    }));
}
async function witness(g:Row) {
  const res=await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/summary?event=${g["Game ID"]}`,
    {cache:"no-store",signal:AbortSignal.timeout(5000)});
  return res.ok && validFixtureWitness(g,await res.json(),Date.now());
}

/** Atomic active-generation rotation. Every superseded byte is copied into
 * an append-only audit table before removal from the active namespace.
 * All deletes are guarded by exact copied-row equality and revision CAS.
 * Never move official journal, settlement, or historical odds snapshots. */
export function fixtureRevisionSql(old:Row,next:Row,observedAt:number) {
  if (!revisedFixture(old,next,observedAt)) throw Error("Invalid fixture revision");
  const revision=createHash("sha256").update(JSON.stringify([old[FIXTURE_REVISION]||"",next["Game Key"],next["Game Time"],next[VENUE_ID],next["Neutral Site"],iso(observedAt)])).digest("hex");
  const revised={...next,[FIXTURE_REVISION]:revision,[REVISION_AT]:iso(observedAt),[SCHEDULE_OBSERVED]:iso(observedAt)};
  const event=datasetScope(next), schedule=`${event} AND dataset='schedule'`;
  const savedOld=`json_extract(payload_json,'$."Game Time"')=${q(old["Game Time"])} AND json_extract(payload_json,'$.Status')='STATUS_SCHEDULED' AND json_extract(payload_json,'$.Completed')='FALSE'
    AND COALESCE(json_extract(payload_json,'$."Fixture Revision"'),'')=${q(old[FIXTURE_REVISION])}
    AND COALESCE(json_extract(payload_json,'$."Schedule Observed At"'),'')=${q(old[SCHEDULE_OBSERVED])}
    AND ${scheduleIdentityFields.map(k=>`json_extract(payload_json,'$."${k}"')=${q(old[k])}`).join(" AND ")}`;
  // An already-settled totals decision never gets reopened by a revision.
  // Superseded market/model receipts remain exact immutable audit payloads.
  const active=`${event} AND dataset IN (${activeDatasets.map(q).join(",")})`;
  const owns=`EXISTS(SELECT 1 FROM ${revisions} WHERE revision=${q(revision)}) AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${schedule} AND ${savedOld})`;
  const allCopied=`NOT EXISTS(SELECT 1 FROM dataset_rows d WHERE ${active} AND NOT EXISTS(
    SELECT 1 FROM ${superseded} a WHERE a.revision=${q(revision)} AND a.dataset=d.dataset AND a.original_key=CAST(d.row_index AS TEXT) AND a.original_json=${jsonRow("d")}))
    AND NOT EXISTS(SELECT 1 FROM ${totals} d WHERE d.slate_date=${q(next.Date)} AND d.game_key=${q(next["Game Key"])} AND NOT EXISTS(
    SELECT 1 FROM ${superseded} a WHERE a.revision=${q(revision)} AND a.dataset='${totals}' AND a.original_key=d.version||'|'||d.game_id AND a.original_json=${totalJson("d")}))`;
  const statements=[
    ...fixtureRecoverySchema,
    `INSERT OR IGNORE INTO ${revisions}(revision,date_key,game_key,old_schedule,new_schedule,observed_at,committed_at)
      SELECT ${q(revision)},${q(next.Date)},${q(next["Game Key"])},payload_json,${q(canonical(revised))},${q(iso(observedAt))},${clock}
      FROM dataset_rows WHERE ${schedule} AND ${savedOld}
      AND (SELECT COUNT(*) FROM dataset_rows WHERE ${schedule})=1
      AND julianday(${clock})<julianday(${q(next["Game Time"])})
      AND NOT EXISTS(SELECT 1 FROM ${settlements} WHERE game_id=${q(next["Game ID"])})`,
    `INSERT OR IGNORE INTO ${superseded}(revision,dataset,original_key,original_json)
      SELECT ${q(revision)},d.dataset,CAST(d.row_index AS TEXT),${jsonRow("d")} FROM dataset_rows d WHERE ${active} AND ${owns}`,
    `INSERT OR IGNORE INTO ${superseded}(revision,dataset,original_key,original_json)
      SELECT ${q(revision)},'${totals}',d.version||'|'||d.game_id,${totalJson("d")}
      FROM ${totals} d WHERE d.slate_date=${q(next.Date)} AND d.game_key=${q(next["Game Key"])} AND ${owns}`,
    `DELETE FROM dataset_rows AS d WHERE ${active} AND ${owns} AND ${allCopied} AND EXISTS(
      SELECT 1 FROM ${superseded} a WHERE a.revision=${q(revision)} AND a.dataset=d.dataset AND a.original_key=CAST(d.row_index AS TEXT) AND a.original_json=${jsonRow("d")})`,
    `DELETE FROM ${totals} AS d WHERE d.slate_date=${q(next.Date)} AND d.game_key=${q(next["Game Key"])} AND ${owns} AND ${allCopied} AND EXISTS(
      SELECT 1 FROM ${superseded} a WHERE a.revision=${q(revision)} AND a.dataset='${totals}' AND a.original_key=d.version||'|'||d.game_id AND a.original_json=${totalJson("d")})`,
    `UPDATE dataset_rows SET payload_json=${q(canonical(revised))},imported_at=${clock},source_hash='' WHERE ${schedule} AND ${savedOld}
      AND EXISTS(SELECT 1 FROM ${revisions} WHERE revision=${q(revision)})
      AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${active})
      AND NOT EXISTS(SELECT 1 FROM ${totals} WHERE slate_date=${q(next.Date)} AND game_key=${q(next["Game Key"])})`,
  ];
  return {revision,revised,statements};
}

/** Adjacent Eastern-date move of the same scheduled event. Both schedule
 * keys remain auditable; old active grades are archived without touching any
 * official selection, raw market history, settlement or baseline archive. */
const stableIdentity=scheduleIdentityFields.filter(k=>k!=="Date"&&k!=="Game Key");
const adjacentDay=(a:string,b:string)=>Math.abs(Date.parse(a+"T12:00:00Z")-Date.parse(b+"T12:00:00Z"))===86400000;
const exactOnOwnDate=(g:Row)=>Number.isFinite(Date.parse(g["Game Time"]))&&g["Game Key"]===g.Date+"|ncaam|"+g["Game ID"]&&g.Date===ncaamDate(Date.parse(g["Game Time"]));
const pendingStatus=(g:Row)=>["STATUS_SCHEDULED","STATUS_POSTPONED"].includes(g.Status)&&g.Completed==="FALSE"&&
  !g["Away Score"]&&!g["Home Score"]&&!g["Rescheduled To"];
export function revisedDateFixture(old:Row,next:Row,observed:number){
  return adjacentDay(old.Date,next.Date)&&stableIdentity.every(k=>Boolean(old[k])&&old[k]===next[k])&&
    exactOnOwnDate(old)&&exactOnOwnDate(next)&&pendingStatus(old)&&next.Status==="STATUS_SCHEDULED"&&next.Completed==="FALSE"&&
    !next["Away Score"]&&!next["Home Score"]&&next.Source==="ESPN NCAAM schedule; ScoresAndOdds market lines"&&
    next.Date===ncaamDate(observed)&&Date.parse(next["Game Time"])>observed&&
    [ "true","false" ].includes(next["Neutral Site"])&&Boolean(next[VENUE_ID])&&
    (!old[SCHEDULE_OBSERVED]||Date.parse(old[SCHEDULE_OBSERVED])<observed);
}
export function fixtureDateRevisionSql(old:Row,next:Row,observed:number,destination?:Row){
  if(!revisedDateFixture(old,next,observed))throw Error("Invalid adjacent-day fixture revision");
  const revision=createHash("sha256").update(JSON.stringify([old[FIXTURE_REVISION]||"",old["Game Key"],next["Game Key"],next["Game Time"],iso(observed)])).digest("hex");
  const revised:Row={...next,[FIXTURE_REVISION]:revision,[REVISION_AT]:iso(observed),[SCHEDULE_OBSERVED]:iso(observed)};
  delete revised["Rescheduled To"];delete revised["Rescheduled Tip"];
  const tombstone={...old,Status:"STATUS_POSTPONED",[FIXTURE_REVISION]:revision,[REVISION_AT]:iso(observed),[SCHEDULE_OBSERVED]:iso(observed),"Rescheduled To":next.Date,"Rescheduled Tip":next["Game Time"]};
  const oldScope=datasetScope(old),newScope=datasetScope(next),oldSchedule=oldScope+" AND dataset='schedule'",newSchedule=newScope+" AND dataset='schedule'";
  const scheduleMatch=(g:Row)=>[...scheduleIdentityFields,"Status","Completed","Game Time","Away Score","Home Score",FIXTURE_REVISION,SCHEDULE_OBSERVED,"Rescheduled To"].map(k=>`COALESCE(json_extract(payload_json,${q('$."'+k+'"')}),'')=${q(g[k])}`).join(" AND ");
  const savedOld=scheduleMatch(old)+" AND COALESCE(json_extract(payload_json,'$.\"Away Score\"'),'')='' AND COALESCE(json_extract(payload_json,'$.\"Home Score\"'),'')=''";
  const newRows=destination? `(SELECT COUNT(*) FROM dataset_rows WHERE ${newSchedule})=1 AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${newSchedule} AND ${scheduleMatch(destination)})`:
    `NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${newSchedule})`;
  if(destination&&(!sameNcaamFixtureIdentity(destination,next)||destination.Completed!=="FALSE"||destination["Away Score"]||destination["Home Score"]||
     (destination["Rescheduled To"]?destination.Status!=="STATUS_POSTPONED":destination.Status!=="STATUS_SCHEDULED"||Date.parse(destination["Game Time"])!==Date.parse(next["Game Time"]))))throw Error("Conflicting destination schedule");
  const active=`${oldScope} AND dataset IN (${[...activeDatasets,"posted_games"].map(q).join(",")})`;
  const oldSettled=`NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${active} AND (UPPER(result) IN ('W','L','P','WIN','LOSS','PUSH') OR UPPER(COALESCE(json_extract(payload_json,'$.Result'),'')) IN ('W','L','P','WIN','LOSS','PUSH')))`;
  const newActive=`${newScope} AND dataset IN (${activeDatasets.map(q).join(",")})`;
  const oldTotal=`slate_date=${q(old.Date)} AND game_key=${q(old["Game Key"])}`;
  const newTotal=`slate_date=${q(next.Date)} AND game_key=${q(next["Game Key"])}`;
  const owns=`EXISTS(SELECT 1 FROM ${revisions} WHERE revision=${q(revision)}) AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${oldSchedule} AND ${savedOld})`;
  const copied=`NOT EXISTS(SELECT 1 FROM dataset_rows d WHERE ${active} AND NOT EXISTS(SELECT 1 FROM ${superseded} a WHERE a.revision=${q(revision)} AND a.dataset=d.dataset AND a.original_key=CAST(d.row_index AS TEXT) AND a.original_json=${jsonRow("d")}))
    AND NOT EXISTS(SELECT 1 FROM ${totals} d WHERE ${oldTotal} AND NOT EXISTS(SELECT 1 FROM ${superseded} a WHERE a.revision=${q(revision)} AND a.dataset='${totals}' AND a.original_key=d.version||'|'||d.game_id AND a.original_json=${totalJson("d")}))`;
  const ready=`${owns} AND ${copied} AND ${newRows} AND ${oldSettled} AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${newActive}) AND NOT EXISTS(SELECT 1 FROM ${totals} WHERE ${newTotal}) AND NOT EXISTS(SELECT 1 FROM ${settlements} WHERE game_id=${q(next["Game ID"])}) AND julianday(${clock})<julianday(${q(next["Game Time"])})`;
  const destinationWrite=destination?
    `UPDATE dataset_rows SET payload_json=${q(canonical(revised))},result='STATUS_SCHEDULED',source_hash='',imported_at=${clock} WHERE ${newSchedule} AND ${scheduleMatch(destination)} AND ${ready}`:
    `INSERT INTO dataset_rows (sport,dataset,row_index,payload_json,source_hash,date_key,game_key,game,market,selection,result,snapshot_time,imported_at) SELECT 'NCAAM','schedule',(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE sport='NCAAM' AND dataset='schedule'),${q(canonical(revised))},'',${q(next.Date)},${q(next["Game Key"])},${q(next.Game)},'','','STATUS_SCHEDULED','',${clock} WHERE ${ready}`;
  const statements=[...fixtureRecoverySchema,
    `INSERT OR IGNORE INTO ${revisions} SELECT ${q(revision)},${q(next.Date)},${q(next["Game Key"])},payload_json,${q(canonical(revised))},${q(iso(observed))},${clock} FROM dataset_rows WHERE ${oldSchedule} AND ${savedOld} AND (SELECT COUNT(*) FROM dataset_rows WHERE ${oldSchedule})=1 AND ${newRows} AND ${oldSettled} AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${newActive}) AND NOT EXISTS(SELECT 1 FROM ${totals} WHERE ${newTotal}) AND NOT EXISTS(SELECT 1 FROM ${settlements} WHERE game_id=${q(next["Game ID"])}) AND julianday(${clock})<julianday(${q(next["Game Time"])})`,
    `INSERT OR IGNORE INTO ${superseded} SELECT ${q(revision)},d.dataset,CAST(d.row_index AS TEXT),${jsonRow("d")} FROM dataset_rows d WHERE ${active} AND ${owns}`,
    `INSERT OR IGNORE INTO ${superseded} SELECT ${q(revision)},'${totals}',d.version||'|'||d.game_id,${totalJson("d")} FROM ${totals} d WHERE ${oldTotal} AND ${owns}`,
    destinationWrite,
    `DELETE FROM dataset_rows AS d WHERE ${active} AND ${owns} AND ${copied} AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${newSchedule} AND json_extract(payload_json,'$."Fixture Revision"')=${q(revision)}) AND EXISTS(SELECT 1 FROM ${superseded} a WHERE a.revision=${q(revision)} AND a.dataset=d.dataset AND a.original_key=CAST(d.row_index AS TEXT) AND a.original_json=${jsonRow("d")})`,
    `DELETE FROM ${totals} AS d WHERE ${oldTotal} AND ${owns} AND ${copied} AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${newSchedule} AND json_extract(payload_json,'$."Fixture Revision"')=${q(revision)}) AND EXISTS(SELECT 1 FROM ${superseded} a WHERE a.revision=${q(revision)} AND a.dataset='${totals}' AND a.original_key=d.version||'|'||d.game_id AND a.original_json=${totalJson("d")})`,
    `UPDATE dataset_rows SET payload_json=${q(canonical(tombstone))},result='STATUS_POSTPONED',source_hash='',imported_at=${clock} WHERE ${oldSchedule} AND ${savedOld} AND ${owns} AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${active}) AND NOT EXISTS(SELECT 1 FROM ${totals} WHERE ${oldTotal}) AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${newSchedule} AND json_extract(payload_json,'$."Fixture Revision"')=${q(revision)})`];
  return {revision,revised,tombstone,statements};
}

/** Called by the collector before the ordinary schedule upsert. No public
 * reader can trigger a revision. A failed or ambiguous event is quarantined
 * without dropping its neighbors. */
export async function recoverNcaamFixtures(schedule:Row[],observedAt:number,verify=witness) {
  const dates=[...new Set(schedule.flatMap(g=>[-1,0,1].map(d=>new Date(Date.parse(g.Date+"T12:00:00Z")+d*86400000).toISOString().slice(0,10))))];
  const oldRows=await readTursoDatasetByDateKeys("NCAAM","schedule",dates);
  const accepted:Row[]=[], rejected=new Set<string>(), errors:string[]=[];
  for (const g of schedule) {
    const old=oldRows.filter(x=>x["Game Key"]===g["Game Key"]);
    if (old.length>1) {rejected.add(g["Game ID"]); errors.push(`Fixture ${g["Game ID"]}: ambiguous prior schedule`);continue;}
    const prior=old[0];
    const duplicates=oldRows.filter(x=>x.Date!==g.Date&&x["Game ID"]===g["Game ID"]&&adjacentDay(x.Date,g.Date)&&pendingStatus(x));
    if(duplicates.length||prior?.["Rescheduled To"]){
      try{
        if(duplicates.length!==1||!revisedDateFixture(duplicates[0],g,observedAt)||!await verify(g))throw Error("Unverified adjacent-date fixture revision");
        const tx=fixtureDateRevisionSql(duplicates[0],g,observedAt,prior);
        await runTursoAtomicSql(tx.statements);
        for(const d of ["schedule",...activeDatasets,"posted_games"])invalidateTursoDatasetReadCache("NCAAM",d);
        const [current,previous]=await runTursoSql([`SELECT payload_json FROM dataset_rows WHERE ${datasetScope(g)} AND dataset='schedule'`,
          `SELECT payload_json FROM dataset_rows WHERE ${datasetScope(duplicates[0])} AND dataset='schedule'`]);
        if(current.length!==1||previous.length!==1||JSON.parse(current[0].payload_json)[FIXTURE_REVISION]!==tx.revision||
          JSON.parse(previous[0].payload_json)["Rescheduled To"]!==g.Date)throw Error("Adjacent-date revision not committed");
        accepted.push(tx.revised);
      }catch(e){rejected.add(g["Game ID"]);errors.push(`Fixture ${g["Game ID"]}: ${e instanceof Error?e.message:String(e)}`);}
      continue;
    }
    if (prior && (!["Away Team ID","Home Team ID"].every(k=>prior[k]===g[k]) || prior["Game ID"]!==g["Game ID"])) {
      rejected.add(g["Game ID"]);errors.push(`Fixture ${g["Game ID"]}: conflicting ordered identity`);continue;
    }
    if (!prior || !ncaamFixtureChanged(prior,g) || g.Status!=="STATUS_SCHEDULED" || g.Completed!=="FALSE") {
      // Keep the original observation for materially unchanged pregame
      // fixtures rather than rewriting the entire schedule every tick.
      const same=prior && !ncaamFixtureChanged(prior,g);
      const current=same && prior.Status===g.Status && prior[SCHEDULE_OBSERVED]
        ? {...g,[SCHEDULE_OBSERVED]:prior[SCHEDULE_OBSERVED]}:g;
      accepted.push(prior?.[FIXTURE_REVISION] ? {...current,[FIXTURE_REVISION]:prior[FIXTURE_REVISION],[REVISION_AT]:prior[REVISION_AT],
        ...(same?{[VENUE_ID]:current[VENUE_ID]||prior[VENUE_ID],"Venue Name":current["Venue Name"]||prior["Venue Name"],
          "Neutral Site":current["Neutral Site"]||prior["Neutral Site"]}:{})} : current);
      continue;
    }
    try {
      if (!revisedFixture(prior,g,observedAt) || !await verify(g)) throw Error("Unverified revised pregame fixture");
      const tx=fixtureRevisionSql(prior,g,observedAt);
      await runTursoAtomicSql(tx.statements);
      for (const d of ["schedule",...activeDatasets]) invalidateTursoDatasetReadCache("NCAAM",d);
      const [saved]=await runTursoSql([`SELECT payload_json FROM dataset_rows WHERE ${datasetScope(g)} AND dataset='schedule'`]);
      if (saved.length!==1 || JSON.parse(saved[0].payload_json)[FIXTURE_REVISION]!==tx.revision) throw Error("Fixture revision compare-and-swap rejected");
      console.info("[ncaam-fixture-recovery]",JSON.stringify({gameId:g["Game ID"],oldTip:prior["Game Time"],tip:g["Game Time"],venue:g[VENUE_ID],revision:tx.revision}));
      accepted.push(tx.revised);
    } catch (e) {rejected.add(g["Game ID"]);errors.push(`Fixture ${g["Game ID"]}: ${e instanceof Error?e.message:String(e)}`);}
  }
  return {schedule:accepted,rejected,errors};
}

/** Old market observations may seed the same event's actual opening tape,
 * but only after an audited rotation. They are never returned as a current
 * quote or restamped. The next source read must supply a fresh quartet. */
export async function readRevisionMarketSeed(games:Row[]) {
  const revised=games.filter(g=>g[FIXTURE_REVISION]); if (!revised.length) return [] as Row[];
  const [rows]=await runTursoSql([`SELECT revision,original_json FROM ${superseded} WHERE dataset='weekly_market_trends' AND revision IN (${revised.map(g=>q(g[FIXTURE_REVISION])).join(",")})`]);
  return rows.flatMap(r=>{
    try {const raw=JSON.parse(r.original_json), row=JSON.parse(raw.payload_json);
      const g=revised.find(x=>x[FIXTURE_REVISION]===r.revision);
      if (!g || row["Game Key"]!==g["Game Key"] || row["Away Team ID"]!==g["Away Team ID"] || row["Home Team ID"]!==g["Home Team ID"] || row.Source!=="ScoresAndOdds") return [];
      return [row as Row];
    } catch {return [];}
  });
}
