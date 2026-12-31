import { createHash } from "node:crypto";
import { readTursoDatasetByDateKeys, runTursoAtomicSql, runTursoSql, invalidateTursoDatasetReadCache, type TursoRow as Row } from "./tursoStore";
import { nbaDate } from "./nbaMarketCore";

const revisions="nba_fixture_revisions_v1", archive="nba_fixture_superseded_rows_v1";
const groups=["weekly_market_trends","public_split_snapshots","nba_selective_paper_grades_v1"];
const source="ESPN NBA schedule; ScoresAndOdds market lines";
const columns=["sport","dataset","row_index","payload_json","source_hash","date_key","game_key","game","market","selection","result","snapshot_time","imported_at"];
const q=(v:unknown)=>"'"+String(v??"").replaceAll("'","''")+"'";
const clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const canonical=(r:Row)=>JSON.stringify(Object.fromEntries(Object.entries(r).sort(([a],[b])=>a.localeCompare(b))));
const jsonRow=(alias:string)=>"json_object("+columns.flatMap(c=>[q(c),alias+"."+c]).join(",")+")";
const exact=["Game ID","Game Key","Date","Away Team ID","Home Team ID","Away Team","Home Team"];
const matches=(a:Row,b:Row)=>exact.every(k=>a[k]&&a[k]===b[k]);
const iso=(v:number)=>new Date(v).toISOString();
const changed=(a:Row,b:Row)=>Date.parse(a["Game Time"])!==Date.parse(b["Game Time"]);
export const nbaFixtureSchema=[
  `CREATE TABLE IF NOT EXISTS ${revisions}(revision TEXT PRIMARY KEY,date_key TEXT NOT NULL,game_key TEXT NOT NULL,old_schedule TEXT NOT NULL,new_schedule TEXT NOT NULL,observed_at TEXT NOT NULL,committed_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ${archive}(revision TEXT NOT NULL,dataset TEXT NOT NULL,original_key TEXT NOT NULL,original_json TEXT NOT NULL,PRIMARY KEY(revision,dataset,original_key))`,
];
export function nbaRevisedFixture(old:Row,next:Row,observed:number){
  return matches(old,next)&&changed(old,next)&&old.Source===source&&next.Source===source&&
    old.Status==="STATUS_SCHEDULED"&&old.Completed==="FALSE"&&next.Status==="STATUS_SCHEDULED"&&next.Completed==="FALSE"&&
    Number.isFinite(Date.parse(old["Game Time"]))&&Date.parse(next["Game Time"])>observed&&
    next.Date===nbaDate(observed)&&next.Date===nbaDate(Date.parse(next["Game Time"]))&&
    (!old["Schedule Observed At"]||Date.parse(old["Schedule Observed At"])<observed);
}
export function nbaRevisionWitness(g:Row,payload:any,now:number){
  const c=payload?.header?.competitions, x=Array.isArray(c)&&c.length===1?c[0]:null;
  return Boolean(x&&String(payload.header.id)===g["Game ID"]&&String(x.id)===g["Game ID"]&&
    Date.parse(x.date)===Date.parse(g["Game Time"])&&Date.parse(x.date)>now&&
    x.status?.type?.name==="STATUS_SCHEDULED"&&x.status.type.state==="pre"&&x.status.type.completed===false&&
    Array.isArray(x.competitors)&&x.competitors.length===2&&["home","away"].every(side=>{
      const t=x.competitors.filter((p:any)=>p.homeAway===side);
      return t.length===1&&String(t[0].team?.id||t[0].id)===g[side==="home"?"Home Team ID":"Away Team ID"]&&Number(t[0].score||0)===0;
    }));
}
async function witness(g:Row){
  const r=await fetch(`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${g["Game ID"]}`,{cache:"no-store",signal:AbortSignal.timeout(5000)});
  return r.ok&&nbaRevisionWitness(g,await r.json(),Date.now());
}
// Atomic generation rotation: preserve originals, never mutate official picks, results or rolling forecast archives.
export function nbaFixtureRevisionSql(old:Row,next:Row,at:number){
  if(!nbaRevisedFixture(old,next,at))throw Error("Unverified NBA revised fixture");
  const revision=createHash("sha256").update(JSON.stringify([old["Fixture Revision"]||"",next["Game Key"],next["Game Time"],iso(at)])).digest("hex");
  const revised={...next,"Fixture Revision":revision,"Fixture Revision At":iso(at),"Schedule Observed At":iso(at)};
  const scope=`sport='NBA' AND date_key=${q(next.Date)} AND game_key=${q(next["Game Key"])}`, sched=`${scope} AND dataset='schedule'`;
  const saved=`json_extract(payload_json,'$."Game Time"')=${q(old["Game Time"])} AND json_extract(payload_json,'$.Status')='STATUS_SCHEDULED' AND json_extract(payload_json,'$.Completed')='FALSE' AND COALESCE(json_extract(payload_json,'$."Fixture Revision"'),'')=${q(old["Fixture Revision"])} AND COALESCE(json_extract(payload_json,'$."Schedule Observed At"'),'')=${q(old["Schedule Observed At"])} AND ${exact.map(k=>`json_extract(payload_json,'$."${k}"')=${q(old[k])}`).join(" AND ")}`;
  const active=`${scope} AND dataset IN (${groups.map(q).join(",")})`;
  const owns=`EXISTS(SELECT 1 FROM ${revisions} WHERE revision=${q(revision)}) AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${sched} AND ${saved})`;
  const copied=`NOT EXISTS(SELECT 1 FROM dataset_rows d WHERE ${active} AND NOT EXISTS(SELECT 1 FROM ${archive} a WHERE a.revision=${q(revision)} AND a.dataset=d.dataset AND a.original_key=CAST(d.row_index AS TEXT) AND a.original_json=${jsonRow("d")}))`;
  return {revision,revised,statements:[...nbaFixtureSchema,
    `INSERT OR IGNORE INTO ${revisions} SELECT ${q(revision)},${q(next.Date)},${q(next["Game Key"])},payload_json,${q(canonical(revised))},${q(iso(at))},${clock} FROM dataset_rows WHERE ${sched} AND ${saved} AND (SELECT COUNT(*) FROM dataset_rows WHERE ${sched})=1 AND julianday(${clock})<julianday(${q(next["Game Time"])})`,
    `INSERT OR IGNORE INTO ${archive} SELECT ${q(revision)},d.dataset,CAST(d.row_index AS TEXT),${jsonRow("d")} FROM dataset_rows d WHERE ${active} AND ${owns}`,
    `DELETE FROM dataset_rows AS d WHERE ${active} AND ${owns} AND ${copied} AND EXISTS(SELECT 1 FROM ${archive} a WHERE a.revision=${q(revision)} AND a.dataset=d.dataset AND a.original_key=CAST(d.row_index AS TEXT) AND a.original_json=${jsonRow("d")})`,
    `UPDATE dataset_rows SET payload_json=${q(canonical(revised))},source_hash='',imported_at=${clock} WHERE ${sched} AND ${saved} AND ${owns} AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${active})`]};
}
// The same independent fixture witness can confirm an adjacent Eastern-day
// move. Keep the previous schedule tombstone to defeat stale clock writers.
const stableIdentity=exact.filter(k=>k!=="Date"&&k!=="Game Key");
const adjacentDay=(a:string,b:string)=>Math.abs(Date.parse(a+"T12:00:00Z")-Date.parse(b+"T12:00:00Z"))===86400000;
const ownDate=(g:Row)=>Number.isFinite(Date.parse(g["Game Time"]))&&g["Game Key"]===g.Date+"|nba|"+g["Game ID"]&&g.Date===nbaDate(Date.parse(g["Game Time"]));
const pending=(g:Row)=>["STATUS_SCHEDULED","STATUS_POSTPONED"].includes(g.Status)&&g.Completed==="FALSE"&&!g["Away Score"]&&!g["Home Score"]&&!g["Rescheduled To"];
export function nbaRevisedDateFixture(old:Row,next:Row,at:number){
 return adjacentDay(old.Date,next.Date)&&stableIdentity.every(k=>Boolean(old[k])&&old[k]===next[k])&&ownDate(old)&&ownDate(next)&&pending(old)&&
   old.Source===source&&next.Source===source&&next.Status==="STATUS_SCHEDULED"&&next.Completed==="FALSE"&&!next["Away Score"]&&!next["Home Score"]&&
   next.Date===nbaDate(at)&&Date.parse(next["Game Time"])>at&&(!old["Schedule Observed At"]||Date.parse(old["Schedule Observed At"])<at);
}
export function nbaFixtureDateRevisionSql(old:Row,next:Row,at:number,destination?:Row){
 if(!nbaRevisedDateFixture(old,next,at))throw Error("Unverified adjacent-day NBA fixture");
 if(destination&&(!matches(destination,next)||destination.Completed!=="FALSE"||destination["Away Score"]||destination["Home Score"]||
   (destination["Rescheduled To"]?destination.Status!=="STATUS_POSTPONED":destination.Status!=="STATUS_SCHEDULED"||Date.parse(destination["Game Time"])!==Date.parse(next["Game Time"]))))throw Error("Conflicting destination schedule");
 const revision=createHash("sha256").update(JSON.stringify([old["Fixture Revision"]||"",old["Game Key"],next["Game Key"],next["Game Time"],iso(at)])).digest("hex");
 const revised:Row={...next,"Fixture Revision":revision,"Fixture Revision At":iso(at),"Schedule Observed At":iso(at)};
 delete revised["Rescheduled To"];delete revised["Rescheduled Tip"];
 const retired={...old,Status:"STATUS_POSTPONED","Fixture Revision":revision,"Fixture Revision At":iso(at),"Schedule Observed At":iso(at),"Rescheduled To":next.Date,"Rescheduled Tip":next["Game Time"]};
 const scope=(g:Row)=>`sport='NBA' AND date_key=${q(g.Date)} AND game_key=${q(g["Game Key"])}`;
 const prior=scope(old),current=scope(next),oldSchedule=prior+" AND dataset='schedule'",newSchedule=current+" AND dataset='schedule'";
 const saved=(g:Row)=>[...exact,"Source","Status","Completed","Game Time","Away Score","Home Score","Fixture Revision","Schedule Observed At","Rescheduled To"].map(k=>`COALESCE(json_extract(payload_json,${q('$."'+k+'"')}),'')=${q(g[k])}`).join(" AND ");
 const oldActive=`${prior} AND dataset IN (${[...groups,"posted_games"].map(q).join(",")})`;
 const newActive=`${current} AND dataset IN (${groups.map(q).join(",")})`;
 const settled=`NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${oldActive} AND (UPPER(result) IN ('W','L','P','WIN','LOSS','PUSH') OR UPPER(COALESCE(json_extract(payload_json,'$.Result'),'')) IN ('W','L','P','WIN','LOSS','PUSH')))`;
 const newRows=destination?`(SELECT COUNT(*) FROM dataset_rows WHERE ${newSchedule})=1 AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${newSchedule} AND ${saved(destination)})`:`NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${newSchedule})`;
 const owns=`EXISTS(SELECT 1 FROM ${revisions} WHERE revision=${q(revision)}) AND EXISTS(SELECT 1 FROM dataset_rows WHERE ${oldSchedule} AND ${saved(old)})`;
 const copied=`NOT EXISTS(SELECT 1 FROM dataset_rows d WHERE ${oldActive} AND NOT EXISTS(SELECT 1 FROM ${archive} a WHERE a.revision=${q(revision)} AND a.dataset=d.dataset AND a.original_key=CAST(d.row_index AS TEXT) AND a.original_json=${jsonRow("d")}))`;
 const eligible=`${newRows} AND ${settled} AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${newActive}) AND julianday(${clock})<julianday(${q(next["Game Time"])})`;
 const commit=`${owns} AND ${copied} AND ${eligible}`;
 const newConfirmed=`EXISTS(SELECT 1 FROM dataset_rows WHERE ${newSchedule} AND json_extract(payload_json,'$."Fixture Revision"')=${q(revision)})`;
 const newWrite=destination?`UPDATE dataset_rows SET payload_json=${q(canonical(revised))},source_hash='',result='STATUS_SCHEDULED',imported_at=${clock} WHERE ${newSchedule} AND ${saved(destination)} AND ${commit}`:
 `INSERT INTO dataset_rows (sport,dataset,row_index,payload_json,source_hash,date_key,game_key,game,market,selection,result,snapshot_time,imported_at) SELECT 'NBA','schedule',(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE sport='NBA' AND dataset='schedule'),${q(canonical(revised))},'',${q(next.Date)},${q(next["Game Key"])},${q(next.Game)},'','','STATUS_SCHEDULED','',${clock} WHERE ${commit}`;
 return {revision,revised,retired,statements:[...nbaFixtureSchema,
   `INSERT OR IGNORE INTO ${revisions} SELECT ${q(revision)},${q(next.Date)},${q(next["Game Key"])},payload_json,${q(canonical(revised))},${q(iso(at))},${clock} FROM dataset_rows WHERE ${oldSchedule} AND ${saved(old)} AND (SELECT COUNT(*) FROM dataset_rows WHERE ${oldSchedule})=1 AND ${eligible}`,
   `INSERT OR IGNORE INTO ${archive} SELECT ${q(revision)},d.dataset,CAST(d.row_index AS TEXT),${jsonRow("d")} FROM dataset_rows d WHERE ${oldActive} AND ${owns}`,
   newWrite,
   `DELETE FROM dataset_rows AS d WHERE ${oldActive} AND ${owns} AND ${copied} AND ${newConfirmed} AND EXISTS(SELECT 1 FROM ${archive} a WHERE a.revision=${q(revision)} AND a.dataset=d.dataset AND a.original_key=CAST(d.row_index AS TEXT) AND a.original_json=${jsonRow("d")})`,
   `UPDATE dataset_rows SET payload_json=${q(canonical(retired))},result='STATUS_POSTPONED',source_hash='',imported_at=${clock} WHERE ${oldSchedule} AND ${saved(old)} AND ${owns} AND ${newConfirmed} AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE ${oldActive})`]};
}
export async function recoverNbaFixtures(schedule:Row[],observed:number,verify=witness){
  const dates=[...new Set(schedule.flatMap(g=>[0,-1,1].map(d=>new Date(Date.parse(g.Date+"T12:00:00Z")+d*86400000).toISOString().slice(0,10))))];
  const old=await readTursoDatasetByDateKeys("NBA","schedule",dates);
  const accepted:Row[]=[], rejected=new Set<string>(), errors:string[]=[];
  for(const game of schedule){
    const existing=old.filter(r=>r["Game Key"]===game["Game Key"]);
    const prior=existing[0];
    try {
      if(existing.length>1||prior&&!matches(prior,game))throw Error("Ambiguous NBA fixture identity");
      const cross=old.filter(g=>g.Date!==game.Date&&g["Game ID"]===game["Game ID"]&&adjacentDay(g.Date,game.Date)&&pending(g));
      if(cross.length||prior?.["Rescheduled To"]){
        if(cross.length!==1||!nbaRevisedDateFixture(cross[0],game,observed)||!await verify(game))throw Error("Unverified adjacent NBA date revision");
        const tx=nbaFixtureDateRevisionSql(cross[0],game,observed,prior);
        await runTursoAtomicSql(tx.statements);
        for(const d of ["schedule",...groups,"posted_games"])invalidateTursoDatasetReadCache("NBA",d);
        const [fresh,retired]=await runTursoSql([...[game,cross[0]].map(g=>`SELECT payload_json FROM dataset_rows WHERE sport='NBA' AND dataset='schedule' AND date_key=${q(g.Date)} AND game_key=${q(g["Game Key"])}`)]);
        if(fresh.length!==1||retired.length!==1||JSON.parse(fresh[0].payload_json)["Fixture Revision"]!==tx.revision||JSON.parse(retired[0].payload_json)["Rescheduled To"]!==game.Date)throw Error("NBA date rotation not committed");
        accepted.push(tx.revised);continue;
      }
      if(!prior||!changed(prior,game)){
        if(prior?.Completed==="TRUE"&&game.Completed!=="TRUE"){accepted.push(prior);continue;}
        accepted.push({...game,"Schedule Observed At":prior?.["Schedule Observed At"]||iso(observed),...(prior?.["Fixture Revision"]?{"Fixture Revision":prior["Fixture Revision"],"Fixture Revision At":prior["Fixture Revision At"]}:{})});continue;
      }
      if(!nbaRevisedFixture(prior,game,observed)||!await verify(game))throw Error("Unverified NBA revised pregame fixture");
      const tx=nbaFixtureRevisionSql(prior,game,observed);
      await runTursoAtomicSql(tx.statements);
      for(const d of ["schedule",...groups])invalidateTursoDatasetReadCache("NBA",d);
      const [saved]=await runTursoSql([`SELECT payload_json FROM dataset_rows WHERE sport='NBA' AND dataset='schedule' AND date_key=${q(game.Date)} AND game_key=${q(game["Game Key"])}`]);
      if(saved.length!==1||JSON.parse(saved[0].payload_json)["Fixture Revision"]!==tx.revision)throw Error("NBA fixture rotation not confirmed");
      accepted.push(tx.revised);
    }catch(e){rejected.add(game["Game ID"]);errors.push(`Fixture ${game["Game ID"]}: ${e instanceof Error?e.message:String(e)}`);}
  }
  return {schedule:accepted,rejected,errors};
}
export async function readNbaRevisionMarketSeeds(games:Row[]){
  const revised=games.filter(g=>g["Fixture Revision"]);if(!revised.length)return [] as Row[];
  const [rows]=await runTursoSql([`SELECT a.revision,a.original_json,r.game_key,r.observed_at FROM ${archive} a JOIN ${revisions} r ON r.revision=a.revision WHERE a.dataset='weekly_market_trends' AND r.game_key IN (${revised.map(g=>q(g["Game Key"])).join(",")}) ORDER BY r.observed_at DESC`]);
  const groupsByRevision=new Map<string,Row[]>();
  for(const r of rows){
    try{const raw=JSON.parse(r.original_json),row=JSON.parse(raw.payload_json),g=revised.find(x=>x["Game Key"]===r.game_key);
      if(g&&matches(g,row)&&row.Source==="ScoresAndOdds"&&Date.parse(r.observed_at)<=Date.parse(g["Fixture Revision At"])){
        groupsByRevision.set(r.revision,[...(groupsByRevision.get(r.revision)||[]),row as Row]);
      }
    }catch{/* corrupt archive evidence never becomes a current quote */}
  }
  const included=new Set<string>(), seeds:Row[]=[];
  for(const group of groupsByRevision.values()){
    const key=group[0]["Game Key"];
    if(included.has(key)||group.length!==4||new Set(group.map(r=>r.Market+"|"+r.Selection)).size!==4)continue;
    included.add(key);seeds.push(...group);
  }
  return seeds;
}
