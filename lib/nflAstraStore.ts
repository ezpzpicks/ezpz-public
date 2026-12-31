import { runTursoSql, runTursoAtomicSql, type TursoRow } from "./tursoStore";
import { projectionDigest as digest } from "./marketProjectionStore";
import { readNflBoardForPending } from "./publicBoardSnapshot";
import { restoreFootballPublicDisplay } from "./footballPublicDisplay";
import { loadFootballWeekSchedule } from "./footballScheduleSource";
import { pendingGradeExpiry } from "./pendingGradeExpiry";
import { etDate, astraGradeWindow as gradeWindow, type EvidenceRow as Row } from "./nflPublicGrades";
import { NFL_ASTRA, NFL_ASTRA_HASH, scoreNflAstra } from "./nflAstra";
import { assemble, assembleArchived, recoveryEventMatches, BUILDER, check, displayPreviewExpiry, eventMatches, one, same, contextForDate, week as pilot, nflTotalFlow, primaryMarkets, type Fixture, type Packet } from "./nflAstraEvidence";

import {readCheckpoint,type DatedCheckpoint} from "./nflAstraCheckpoints";
import { nflAstraContextHash } from "./nflAstraPolicy";

const recoveryDate="2026-12-31", recoveryClock=Date.parse("2026-12-31T19:08:29Z");
const active=()=>process.env.EZPZ_NFL_ASTRA_MODE==="live" && process.env.VERCEL_ENV==="production";
export const useAstraWriter=()=>active() && etDate(Date.now())>=pilot.date;
type Day = NonNullable<ReturnType<typeof contextForDate>>;
function datedStore(week:Day,checkpoint?:DatedCheckpoint) {
  const WEEK_HASH=checkpoint?.hash ?? nflAstraContextHash(week.date)!;

  const from=checkpoint ? Date.parse(checkpoint.frozenAt) : Date.parse(week.date+"T00:00:00-05:00");
  const iso=(ms:number)=>new Date(ms).toISOString();
  const sql=(s:string)=>"'"+s.replaceAll("'","''")+"'";
  const dbClock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
  const ledger="nfl_astra_full_game_v1";
  const scope="sport='NFL' AND dataset="+sql(ledger)+" AND date_key="+sql(week.date);
  const activationPayload=week.date===pilot.date ? "{}" : JSON.stringify({contextHash:WEEK_HASH});
  const activationRows=scope+" AND market='Activation'";
  const activation=activationRows+" AND payload_json="+sql(activationPayload)+" AND selection="+sql(NFL_ASTRA);
  const preview=()=>process.env.EZPZ_NFL_ASTRA_MODE==="preview" && process.env.VERCEL_ENV!=="production";
  const enabled=()=>process.env.EZPZ_NFL_GRADED_PLAYS_DISABLED!=="1";
  const writerCurrent=()=>active() && etDate(Date.now())===week.date;
  const key=(id:string)=>[week.date,"NFL",id].join("|");
  const fixtures=(now:number,seal:boolean)=>week.games.filter(g=>{
    const w=gradeWindow(g.tip);
    return now<=w.decision && (!seal || now>=w.earliest);
  });

  type Raw=TursoRow & {row:Row};
  type Proof={card:Packet;refs:{dataset:string;index:string;sha:string}[];hash:string};
  type Witness={rows:Raw[];run:TursoRow};
  function evidence(g:Fixture,source:Raw[],runs:TursoRow[]):Witness {
    const rows=source.filter(({row:r})=>same(g,r["Away Team"],r["Home Team"]));
    const n=one(rows.filter(r=>r.dataset==="daily_slate"),"Waiting for one native build");
    check(n.row["Build At"] && n.game_key===n.row["Game ID"],"Waiting for the NFL builder");
    const run=one(runs.filter(r=>r.game_id===n.game_key&&r.observed_at===n.row["Build At"]),"Builder receipt unavailable");
    return {rows,run};
  }
  async function loadSources(gs:Fixture[]) {
    const date=sql(week.date);
    const ids=gs.map(g=>sql([week.season,week.week,g.away,g.home].join("_")));
    // A single OR across datasets plus ORDER BY picked the row-position index
    // with only sport constrained. Bound both arms before reading large charts.
    // Keep the original row order and bytes for the seal and publication hashes.
    const dated="SELECT row_index,dataset,game_key,payload_json,imported_at FROM dataset_rows INDEXED BY idx_dataset_rows_date"+
      " WHERE sport='NFL' AND date_key="+date+" AND dataset=";
    const [rows,runs]=await runTursoSql([
      dated+"'daily_slate' UNION ALL "+dated+"'weekly_market_trends'"+
        " AND market IN ('Spread','Total') AND json_extract(payload_json,'$.Source')='ScoresAndOdds' ORDER BY dataset,row_index",
      "SELECT game_id,policy,date_key,phase,observed_at,input_hash,payload_json FROM nfl_auto_runs WHERE date_key="+date+
        " AND EXISTS(SELECT 1 FROM dataset_rows d WHERE d.sport='NFL' AND d.dataset='daily_slate'"+
        " AND d.date_key="+date+" AND d.game_key=nfl_auto_runs.game_id AND json_extract(d.payload_json,'$.\"Build At\"')=nfl_auto_runs.observed_at)"+
        " AND policy="+sql(BUILDER)+" AND phase IN ('early','early_models','pregame') AND game_id IN ("+ids.join(",")+")"
    ]);
    const sources=rows.map(r=>({...r,row:JSON.parse(r.payload_json)}));
    return (g:Fixture)=>evidence(g,sources,runs);
  }
  const refs=(w:Witness)=>w.rows.map(r=>({dataset:r.dataset,index:String(r.row_index),sha:digest(r.payload_json)}));
  const schedule=()=>loadFootballWeekSchedule("NFL",week.date,week.date,true);
  function exactEvent(g:Fixture,events:Row[]){
    const e=one(events.filter(r=>r["Game ID"]===g.id||same(g,r["Away Team"],r["Home Team"])),"Schedule unverified");
    check(eventMatches(g,e,week),"Schedule or kickoff conflict");
    return e;
  }
  type Evaluated={id:string;reason:string;proof?:undefined;displayProof?:Proof;savedProof?:Proof}|{id:string;proof:Proof;witness:Witness;reason?:undefined;displayProof?:undefined;savedProof?:undefined};
  async function evaluate(gs:Fixture[],now:number,board:Row|null,seal:boolean,allowDisplay=false):Promise<Evaluated[]> {
    if(!gs.length)return [];
    if(!board)return gs.map(g=>({id:g.id,reason:"Waiting for a fresh NFL board"}));
    const [source,events]=await Promise.all([loadSources(gs),schedule()]);
    return gs.map(g=>{
      let witness:Witness|undefined;
      const prove=(displayOnly:boolean,savedOnly=false)=>{
        const {rows,run}=witness!;
        const card=assemble(g,rows.find(r=>r.dataset==="daily_slate")!.row,run,
          rows.filter(r=>r.dataset==="weekly_market_trends").map(r=>r.row),board,exactEvent(g,events),now,seal,week,WEEK_HASH,displayOnly,savedOnly);
        const body={card,refs:refs(witness!)};
        return {...body,hash:digest(body)};
      };
      try{
        witness=source(g);
        return {id:g.id,proof:prove(false),witness};
      }catch(error){
        const reason=error instanceof Error && /^(Native|Builder|Market|Missing|Incomplete|Board|Waiting|Schedule|Stale|Quote|Insufficient|Unpaired|Latest|Conflicting|Slate|ESPN)/.test(error.message)
          ? error.message : "Unverified NFL inputs";
        // Only the reader can produce this separate display object. Do not
        // replace operational pending receipts or use it for a seal.
        if(allowDisplay && !seal && witness && now<Date.parse(g.tip)) {
          try {return {id:g.id,reason,displayProof:prove(true)};} catch { /* Try only the same verified pregame inputs, without the display freshness gate. */ }
          try {return {id:g.id,reason,savedProof:prove(true,true)};} catch { /* Preserve original failure. */ }
        }
        return {id:g.id,reason};
      }
    });
  }

  const append=(id:string,stage:string,selection:string,json:string,where:string)=>
    "INSERT INTO dataset_rows(sport,dataset,row_index,date_key,game_key,game,market,selection,result,payload_json,source_hash,snapshot_time,imported_at) "+
    "SELECT 'NFL',"+sql(ledger)+",(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE sport='NFL' AND dataset="+sql(ledger)+"),"+
    [week.date,key(id),id,stage,selection,"",json,selection].map(sql).join(",")+","+dbClock+","+dbClock+" WHERE "+where;
  async function activated(){
    const [r]=await runTursoSql(["SELECT imported_at,selection,payload_json FROM dataset_rows WHERE "+activationRows]);
    return r.length===1 && r[0].selection===NFL_ASTRA && r[0].payload_json===activationPayload && Date.parse(r[0].imported_at)>=from ? r[0].imported_at : null;
  }
  const byId=(id:string)=>scope+" AND game_key="+sql(key(id));
  function insert(p:Proof,witness:Witness,publication?:{at:string;event:Row}){
    const c=p.card,w=gradeWindow(c.tipoff),event=byId(c.gameId),seal=JSON.stringify(p);
    const {run,rows}=witness;
    const market=rows.filter(r=>r.dataset==="weekly_market_trends");
    check(rows.length===5 && market.length===4 && new Set(market.map(r=>r.game_key)).size===1
      && digest(run.payload_json)===c.evidence.builder.runDigest && digest(refs(witness))===digest(p.refs),
      "Changed source evidence");
    const guards=rows.map(r=>"EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NFL' AND date_key="+sql(c.date)+" AND dataset="+sql(r.dataset)
      +" AND row_index="+Number(r.row_index)+" AND game_key="+sql(r.game_key)+" AND payload_json="+sql(r.payload_json)+")");
    guards.push("EXISTS(SELECT 1 FROM nfl_auto_runs WHERE game_id="+sql(c.nativeId)+" AND date_key="+sql(c.date)+" AND policy="+sql(BUILDER)
      +" AND phase="+sql(run.phase)+" AND input_hash="+sql(run.input_hash)+" AND observed_at="+sql(run.observed_at)+" AND payload_json="+sql(run.payload_json)+")",
      "(SELECT COUNT(*) FROM dataset_rows WHERE sport='NFL' AND date_key="+sql(c.date)+" AND dataset='daily_slate' AND game_key="+sql(c.nativeId)+")=1",
      "(SELECT COUNT(*) FROM dataset_rows WHERE sport='NFL' AND date_key="+sql(c.date)+" AND dataset='weekly_market_trends' AND game_key="+sql(market[0].game_key)
        +" AND market IN ('Spread','Total') AND json_extract(payload_json,'$.Source')='ScoresAndOdds')=4",
      "EXISTS(SELECT 1 FROM dataset_rows WHERE "+activation+" AND imported_at<="+sql(c.confirmedAt)+")",
      "NOT EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NFL' AND dataset IN ('nfl_public_full_game_grades_v1',"+sql(ledger)+") AND date_key="+sql(c.date)
        +" AND game_key="+sql(key(c.gameId))+" AND market='Published')",
      dbClock+" BETWEEN "+sql(iso(publication?w.publishEarliest:w.earliest))+" AND "+sql(iso(publication?w.deadline:w.decision)),
      dbClock+">="+sql(c.confirmedAt));
    if(publication){
      guards.push(sql(publication.at)+" BETWEEN "+sql(iso(w.publishEarliest))+" AND "+dbClock,
        "EXISTS(SELECT 1 FROM dataset_rows WHERE "+event+" AND market='Sealed' AND source_hash="+sql(p.hash)+" AND payload_json="+sql(seal)
        +" AND imported_at BETWEEN "+sql(iso(w.earliest))+" AND "+sql(iso(w.decision))+" AND imported_at<="+sql(publication.at)+")");
    }else guards.push("NOT EXISTS(SELECT 1 FROM dataset_rows WHERE "+event+" AND market='Sealed' AND source_hash="+sql(p.hash)+")");
    return append(c.gameId,publication?"Published":"Sealed",p.hash,publication?JSON.stringify({...p,publication}):seal,guards.join(" AND "));
  }

  function verified(p:Proof,g:Fixture,sealedAt:string){
    const c=p.card,w=gradeWindow(g.tip),archived=(c.evidence as Row).archiveRecovered===true;
    if((c.evidence.builder.phase==="early" && (c.evidence.builder.availabilityUnconfirmed!==true || c.evidence.builder.inactiveAt!==null)) || c.gameId!==g.id || !same(g,c.away,c.home) || c.date!==week.date || Date.parse(c.tipoff)!==Date.parse(g.tip)
      || c.hash!==NFL_ASTRA_HASH || c.contextHash!==WEEK_HASH || c.policy!==NFL_ASTRA || !(archived?recoveryEventMatches(g,c.evidence.event,week):eventMatches(g,c.evidence.event,week))
      || !(archived ? canRecover(g,Date.parse(sealedAt)) && Date.parse(c.confirmedAt)<Date.parse(g.tip) && Date.parse(c.confirmedAt)<=Date.parse(sealedAt) : Date.parse(c.confirmedAt)>=w.earliest && Date.parse(c.confirmedAt)<=Date.parse(sealedAt) && Date.parse(sealedAt)<=w.decision)
      || p.hash!==digest({card:c,refs:p.refs}))return false;
    const {market,features}=c.evidence;
    const points=market.path.map(([at,line,bets,money])=>({at,line,bets,money,odds:""}));
    if(digest(market.path)!==market.historyHash || points.at(-1)?.at!==Date.parse(c.confirmedAt)
      || Object.entries(nflTotalFlow(points)).some(([name,value])=>features[name as keyof typeof features]!==value))return false;
    const scores=scoreNflAstra(features,c.away,c.home);
    return digest(scores)===digest(c.projections) && digest(primaryMarkets(scores))===digest(c.markets);
  }

  const canRecover=(g:Fixture,now:number)=>week.date>=recoveryDate && now>=recoveryClock && now>gradeWindow(g.tip).deadline;
  function recoveryEvent(g:Fixture,e:Row){
    // The current schedule may have a result now. Keep only fixture identity;
    // the grade itself comes entirely from the original immutable seal.
    const status=e.Status;
    const selected=Object.fromEntries(["Game ID","Date","Away Team","Home Team","Time Valid","Source Game Time","Neutral Site"].map(k=>[k,e[k]]));
    return /^(STATUS_SCHEDULED|STATUS_IN_PROGRESS|STATUS_HALFTIME|STATUS_END_PERIOD|STATUS_FINAL)$/.test(status)
      && recoveryEventMatches(g,{...selected,Status:status},week) ? {...selected,Status:status} : null;
  }
  function recoverSeal(g:Fixture,w:Witness,current:Row,now:number){
    const event=recoveryEvent(g,current),tip=Date.parse(g.tip);
    if(!event||!canRecover(g,now)||w.rows.length!==5||w.rows.some(r=>!(Date.parse(r.imported_at)<tip))) return null;
    const card=assembleArchived(g,w.rows.find(r=>r.dataset==="daily_slate")!.row,w.run,
      w.rows.filter(r=>r.dataset==="weekly_market_trends").map(r=>r.row),event,now,week,WEEK_HASH);
    const body={card,refs:refs(w)},p={...body,hash:digest(body)};
    const guards=w.rows.map(r=>"EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NFL' AND date_key="+sql(week.date)+
      " AND dataset="+sql(r.dataset)+" AND row_index="+Number(r.row_index)+" AND game_key="+sql(r.game_key)+
      " AND payload_json="+sql(r.payload_json)+" AND imported_at="+sql(r.imported_at)+" AND julianday(imported_at)<julianday("+sql(g.tip)+"))");
    const run=w.run;
    guards.push("EXISTS(SELECT 1 FROM nfl_auto_runs WHERE game_id="+sql(card.nativeId)+" AND date_key="+sql(week.date)+
      " AND policy="+sql(BUILDER)+" AND phase="+sql(run.phase)+" AND input_hash="+sql(run.input_hash)+" AND observed_at="+sql(run.observed_at)+" AND payload_json="+sql(run.payload_json)+")",
      "EXISTS(SELECT 1 FROM dataset_rows WHERE "+activation+" AND imported_at<="+sql(card.confirmedAt)+")",
      dbClock+">"+sql(iso(gradeWindow(g.tip).deadline)),dbClock+">="+sql(iso(recoveryClock)),
      "NOT EXISTS(SELECT 1 FROM dataset_rows WHERE "+byId(g.id)+" AND market IN ('Sealed','Published'))");
    return append(g.id,"Sealed",p.hash,JSON.stringify(p),guards.join(" AND "));
  }
  function recoverPublication(p:Proof,g:Fixture,seal:Row,current:Row,now:number){
    const event=recoveryEvent(g,current),w=gradeWindow(g.tip),at=iso(now);
    if(!event||!canRecover(g,now)||!verified(p,g,seal.imported_at)||seal.source_hash!==p.hash||JSON.stringify(p)!==seal.payload_json)return null;
    const receipt=JSON.stringify({...p,publication:{at,event:p.card.evidence.event,recovery:event}});
    return append(g.id,"Published",p.hash,receipt,[
      dbClock+">"+sql(iso(w.deadline)),dbClock+">="+sql(at),
      "EXISTS(SELECT 1 FROM dataset_rows WHERE "+byId(g.id)+" AND market='Sealed' AND source_hash="+sql(p.hash)+
      " AND payload_json="+sql(seal.payload_json)+" AND imported_at="+sql(seal.imported_at)+" AND imported_at<="+sql(at)+")",
      "NOT EXISTS(SELECT 1 FROM dataset_rows WHERE sport='NFL' AND dataset IN ('nfl_public_full_game_grades_v1',"+sql(ledger)+") AND date_key="+sql(week.date)+
        " AND game_key="+sql(key(g.id))+" AND market='Published')"
    ].join(" AND "));
  }
  function publicCard(c:Packet){
    // Keep the full paired path in both immutable receipts, off the public polling response.
    const {path,...market}=c.evidence.market;
    return {...c,evidence:{...c.evidence,market}};
  }

  // Existing authenticated producer hooks only. No GET reader can call these paths.
  async function sealAstra(board:Row){
    const now=Date.now(),gs=fixtures(now,true);
    if(!writerCurrent()||!enabled()||!gs.length||!await activated())return;
    const candidates=await evaluate(gs,now,board,true);
    for(const c of candidates) {
      if(!c.proof) {console.warn("NFL Astra waiting",c.id,c.reason);continue;}
      try{await runTursoAtomicSql([insert(c.proof,c.witness)]);}
      catch{console.warn("NFL Astra seal unavailable",c.id);}
    }
  }

  async function publishAstra(){
    if(!writerCurrent()||!enabled())return;
    if(!await activated()){
      await runTursoAtomicSql([append("policy","Activation",NFL_ASTRA,activationPayload,dbClock+" BETWEEN "+sql(iso(from))+" AND "+
        sql(iso(Math.max(...week.games.map(g=>gradeWindow(g.tip).decision))))+" AND NOT EXISTS(SELECT 1 FROM dataset_rows WHERE "+activationRows+")")]);
    }
    const now=Date.now(),gs=week.games.filter(g=>now>=gradeWindow(g.tip).publishEarliest&&(now<=gradeWindow(g.tip).deadline||canRecover(g,now)));
    if(!gs.length)return;
    const [sealed]=await runTursoSql(["SELECT game_key,payload_json,source_hash,imported_at FROM dataset_rows WHERE "+scope+
      " AND market='Sealed' ORDER BY imported_at DESC,row_index DESC"]);
    const normalOrMissing=gs.filter(g=>!canRecover(g,now)||!sealed.some(s=>s.game_key===key(g.id)));
    const [source,events]=await Promise.all([normalOrMissing.length?loadSources(normalOrMissing):Promise.resolve(null),schedule()]);
    const at=iso(Date.now());
    for(const g of gs){
      let row=sealed.find(r=>r.game_key===key(g.id));
      try{
        if(!row&&source&&canRecover(g,Date.now())){
          const current=one(events.filter(e=>e["Game ID"]===g.id),"Recovery fixture not uniquely verified");
          const command=recoverSeal(g,source(g),current,Date.now());
          if(command)await runTursoAtomicSql([command]);
          const [saved]=await runTursoSql(["SELECT game_key,payload_json,source_hash,imported_at FROM dataset_rows WHERE "+byId(g.id)+" AND market='Sealed'"]);
          if(saved.length===1)row=saved[0];
        }
        if(!row)continue;
        const p:Proof=JSON.parse(row.payload_json);
        if(row.source_hash!==p.hash || !verified(p,g,row.imported_at))continue;
        if(canRecover(g,Date.now())){
          const current=one(events.filter(e=>e["Game ID"]===g.id),"Recovery fixture not uniquely verified");
          const command=recoverPublication(p,g,row,current,Date.now());
          if(command)await runTursoAtomicSql([command]);
        }else if(source)await runTursoAtomicSql([insert(p,source(g),{at,event:exactEvent(g,events)})]);
      }catch{console.warn("NFL Astra decision unverified",g.id);}
    }
  }

  async function published(){
    const [rows]=await runTursoSql(["SELECT payload_json,game_key,source_hash,market,imported_at FROM dataset_rows WHERE "+scope+
      " AND market IN ('Sealed','Published')"]);
    return rows.filter(r=>r.market==="Published").flatMap(r=>{
      try{
        const {publication,...p}=JSON.parse(r.payload_json),c=p.card as Packet;
        const g=one(week.games.filter(g=>g.id===c.gameId),"Missing event"),w=gradeWindow(g.tip);
        const seal=one(rows.filter(s=>s.market==="Sealed"&&s.game_key===r.game_key&&s.source_hash===r.source_hash),"Missing seal");
        const ms=Date.parse(r.imported_at);
        if(!verified(p,g,seal.imported_at)||r.game_key!==key(g.id)||p.hash!==r.source_hash||JSON.stringify(p)!==seal.payload_json
          ||!((c.evidence as Row).archiveRecovered===true?recoveryEventMatches(g,publication.event,week):eventMatches(g,publication.event,week))||!(Date.parse(publication.at)>=w.publishEarliest&&Date.parse(seal.imported_at)<=Date.parse(publication.at)&&Date.parse(publication.at)<=ms&&ms<=Date.now()&&(ms<=w.deadline||(canRecover(g,ms)&&publication.recovery&&recoveryEvent(g,publication.recovery)))))return [];
        return [{...publicCard(c),publishedAt:r.imported_at,proof:p.hash,sealedAt:seal.imported_at,
          source:publication.recovery?"Recovered pregame lock":c.evidence.market.status==="FINAL_PREGAME"?"Final pregame lock":"Pregame snapshot"}];
      }catch{return [];}
    });
  }
  async function readAstra(date:string,now:number,legacy:{gameId:string}[]) {
    if(date!==week.date)return null;
    const [finals,activatedAt]=await Promise.all([published(),activated()]);
    const archiveOnly=!enabled() || (!active()&&!preview());
    if(archiveOnly&&!finals.length)return null;
    const closed=new Set([...finals,...legacy].map(c=>c.gameId));
    const gs=week.games.filter(g=>!closed.has(g.id));
    const open=gs.filter(g=>now<Date.parse(g.tip));
    const live=enabled()&&active()&&!!activatedAt;
    const current=!archiveOnly && etDate(now)===date && (preview()||live) && open.length>0;
    let prepared:Evaluated[]=[];
    if(current){
      let stage="board";
      try {
        const saved=await readNflBoardForPending(date,now);
        // The seal receives expanded histories. Pending reads get compact chart
        // references in two independent dictionaries on the saved board.
        const board=saved && restoreFootballPublicDisplay(saved);
        stage="pregame evidence";
        prepared=await evaluate(open,now,board,false,true);
      } catch(error) {
        // Keep failures visible without exposing SQL, receipts or provider errors.
        const timeout=error instanceof Error && error.name==="TimeoutError";
        const reason="NFL "+stage+" read "+(timeout?"timed out":"unavailable");
        console.warn("NFL Astra",date,reason);
        prepared=open.map(g=>({id:g.id,reason}));
      }
    }
    const pending=prepared.flatMap(c=>{
      if(!c.proof)return [];
      const card=c.proof.card,expiresAt=Math.min(gradeWindow(card.tipoff).decision,
        pendingGradeExpiry(Date.parse(card.tipoff),Date.parse(card.confirmedAt)));
      if(expiresAt<=Date.now() || (checkpoint && Date.parse(card.confirmedAt)<from) || (live && activatedAt && card.confirmedAt<activatedAt))return [];
      return [{...publicCard(card),expiresAt,proof:c.proof.hash}];
    });
    const displayPendingPreviews=prepared.flatMap(c=>{
      const proof=c.displayProof || c.proof;
      if(!proof)return [];
      const card=proof.card,expiresAt=displayPreviewExpiry(Date.parse(card.tipoff),Date.parse(card.confirmedAt));
      if(expiresAt<=Date.now() || (checkpoint && Date.parse(card.confirmedAt)<from) || (live && activatedAt && card.confirmedAt<activatedAt))return [];
      return [{...publicCard(card),expiresAt,proof:proof.hash,displayOnly:true as const}];
    });
    // Display-only continuity uses the intact last paired pregame quote and
    // identical Astra calculation. It cannot supply grades or writer proofs.
    const displaySavedProjections=prepared.flatMap(c=>{
      if(!c.savedProof)return [];
      const {card,hash}=c.savedProof,expiresAt=Date.parse(card.tipoff);
      if(expiresAt<=Date.now() || (checkpoint && Date.parse(card.confirmedAt)<from) || (live && activatedAt && card.confirmedAt<activatedAt))return [];
      return [{...publicCard(card),markets:[],projections:card.projections.map(p=>({...p,qualified:false})),
        expiresAt,proof:hash,displayOnly:true as const,savedDisplay:true as const}];
    });
    const unavailable=gs.filter(g=>!pending.some(p=>p.gameId===g.id)).map(g=>({gameId:g.id,
      reason:now>gradeWindow(g.tip).deadline?"No verified pregame lock":now>=gradeWindow(g.tip).decision?"No verified decision yet":prepared.find(c=>c.id===g.id)?.reason
        || (!live&&!preview()?"Awaiting activation":"Waiting for fresh pregame inputs")}));
    return {...(checkpoint ? {contextReceipt:{date:week.date,hash:WEEK_HASH,frozenAt:checkpoint.frozenAt,
        games:week.games.map(({id,tip,away,home})=>({id,tip,away,home}))}} : {}),policy:NFL_ASTRA,earliestEffectiveAt:iso(from),activatedAt,preview:preview(),hash:NFL_ASTRA_HASH,contextHash:WEEK_HASH,
      archiveOnly,enabled:!archiveOnly&&(live||preview()),decisions:finals,pendingAdjustedGrades:pending,displayPendingPreviews,displaySavedProjections,unavailable};
  }


  return {sealAstra,publishAstra,readAstra,published};
}

async function storeForDate(date:string) {
  const pinned=contextForDate(date);
  if(pinned)return datedStore(pinned);
  const checkpoint=await readCheckpoint(date);
  return checkpoint ? datedStore(checkpoint.day,checkpoint) : null;
}

export async function sealAstra(board:Row) {
  const date=etDate(Date.now());
  if (board?.today===date) await (await storeForDate(date))?.sealAstra(board);
}
export async function publishAstra() {
  await (await storeForDate(etDate(Date.now())))?.publishAstra();
}
export async function readAstra(date:string,now:number,legacy:{gameId:string}[]) {
  const store=await storeForDate(date);
  if (store) return store.readAstra(date,now,legacy);
  // Under the prospective policy, a missing context cannot activate the legacy writer or pending grades.
  if (active() && date>pilot.date) return {policy:NFL_ASTRA, enabled:false, archiveOnly:false, decisions:[],pendingAdjustedGrades:[],
    unavailable:[],preview:false,activatedAt:null};
  return null;
}

// Exact archive reader without the live pending evaluator.
export async function readPublishedAstraDate(date:string) {
  return await (await storeForDate(date))?.published() ?? [];
}
