import fs from "node:fs";
import { loadRecords } from "./editorial-record-data.mjs";
import { officialWorkProps, officialPropId, publicationDeadline } from "../lib/officialWorkProps.ts";

import { witnessName, recoverWitness } from "./official-work-witness.mjs";

const file=new URL("../data/official-work-props.json",import.meta.url);
const read=path=>JSON.parse(fs.readFileSync(path,"utf8"));
const [mode,arg,runId,observedAt]=process.argv.slice(2);
const lock=new URL(file+".lock");
const fd=fs.openSync(lock,"wx");
try {
  const ledger=read(file), prior=mode==="check"?read(arg):ledger.slice();
  if (mode==="append") {
    const d=read(arg);
    if(d.kind!=="final-work-ezpz-prop") throw Error("Only final Work decisions may be appended");
    ledger.push(d);
  } else if(mode==="recover") {
    ledger.push({kind:"production-readback",id:arg,witnessRun:runId,observedAt});
  } else if(mode==="confirm" || mode==="witness") {
    ledger.push({kind:"production-readback",id:arg,observedAt:new Date().toISOString()});
  } else if(mode!=="check") throw Error("Use append DECISION.json, confirm PICK_ID, or check BASE.json");
  if(!Array.isArray(prior)||ledger.length<prior.length||prior.some((x,i)=>JSON.stringify(x)!==JSON.stringify(ledger[i]))) throw Error("Historical decision ledger changed");
  const records=[...loadRecords("NBA"),...loadRecords("NFL")];
  const checked=officialWorkProps(ledger,records);
  for(const e of ledger.slice(prior.length)) {
    const id=e.kind==="production-readback"?e.id:officialPropId(e);
    const pick=checked.find(p=>p.id===id);
    if(!pick) throw Error("No exact eligible official listing");
    if(e.kind==="production-readback" && e.witnessRun){
      await recoverWitness(e,pick);
      continue;
    }
    if(pick.result!=="PENDING" || Date.now()>publicationDeadline(pick.gameTime)) throw Error("New official publication requires a pending pregame contract");
    if(e.kind==="final-work-ezpz-prop"){
      const url=new URL("/api/"+pick.sport.toLowerCase()+"-analyst-picks","https://www.ezpzpicks.com");
      url.searchParams.set("date",pick.date);
      const response=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(20000)});
      if(!response.ok) throw Error("Pregame board unavailable");
      const board=await response.json();
      const same=q=>q.eventId===pick.eventId && q.playerId===pick.playerId && q.market===pick.market;
      const visible=board.rows?.filter(r=>same(r.finding??r.pick??r));
      const series=board.observations?.filter(q=>q.kind==="market" && same(q) && q.book===pick.book && q.designation==="main");
      const latest=series?.at(-1);
      if(!board.ok || board.date!==pick.date || visible?.length!==1 || !latest || latest.receipt!==pick.receipt ||
        latest.threshold!==pick.line || latest.thesis!==pick.side || latest.source!==pick.sourceUrl ||
        latest.status!==(pick.basis==="Verified"?"verified-main":"reported-main")) throw Error("Active board cannot confirm the exact pinned main quote");
    }
    if(e.kind==="production-readback"){
      const url=new URL("https://www.ezpzpicks.com/api/ezpz-picks");
      url.search=new URLSearchParams({sport:pick.sport,date:pick.date,readback:String(Date.now())}).toString();
      const res=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
      if(!res.ok) throw Error("Production unavailable");
      const data=await res.json(),stamp=Date.parse(data.generatedAt);
      const hits=data.picks?.filter(p=>p.id===id);
      const fields=["pickType","sport","date","gameTime","game","eventId","playerId","market","side","line","receipt","basis","book","sourceUrl","decisionSource","approvedAt","result"];
      if(!data.ok || data.sport!==pick.sport || data.date!==pick.date || hits?.length!==1 ||
        fields.some(k=>hits[0][k]!==pick[k]) || !Number.isFinite(stamp) || stamp<Date.parse(pick.approvedAt) ||
        stamp>Date.now()+1000 || Date.now()-stamp>30000 || stamp>publicationDeadline(pick.gameTime)) throw Error("Missing fresh exact public pregame listing");
      if(mode==="confirm" || mode==="witness") e.observedAt=data.generatedAt;
      if(mode==="witness"){
        fs.appendFileSync(process.env.GITHUB_OUTPUT,"name="+witnessName(e,pick)+"\nobservedAt="+e.observedAt+"\n");
      }
    }
    if(Date.now()>publicationDeadline(pick.gameTime)) throw Error("Publication cutoff passed");
  }
  if(mode!=="check" && mode!=="witness"){
    officialWorkProps(ledger,records);
    const stage=new URL(file+".stage");
    fs.writeFileSync(stage,JSON.stringify(ledger,null,2)+"\n");
    fs.renameSync(stage,file);
  }
} finally {fs.closeSync(fd);fs.unlinkSync(lock);}
