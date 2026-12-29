// Immediate read-only investigation of individual collector failures.
// Healthy captures are persisted first. The existing scheduled collector is the
// only market/grade writer; this probe never rewrites history or supplies data.
export type RecoverySport = "NBA" | "NCAAM" | "NFL" | "NCAAF";
export type RecoveryCandidate = {gameId:string; date:string; tipoff?:string; category:string; awayId?:string; homeId?:string};
const paths:Record<RecoverySport,string>={NBA:"basketball/nba",NCAAM:"basketball/mens-college-basketball",NFL:"football/nfl",NCAAF:"football/college-football"};
const exactId=(value:unknown)=>/^\d{9}$/.test(String(value||""));
const nowReason=(now:number,tip:string|undefined)=>tip && Number.isFinite(Date.parse(tip)) && Date.parse(tip)<=now;
export function basketballRecoveryCandidates(
  games: Array<{gameId:string;date:string;tipoff:string;away:string;home:string;awayId:string;homeId:string;status:string}>,
  missing:string[], errors:string[], deferred: string[], rejected: string[], date:string, now:number) {
  const candidates:RecoveryCandidate[]=[];
  for(const g of games) {
    if(g.status!=="STATUS_SCHEDULED" || nowReason(now,g.tipoff)) continue;
    const key=`${g.date}|${g.gameId}`;
    const hard=errors.some(e=>e.startsWith(key+":")||e.startsWith(`NCAAM market ${g.date}|ncaam|${g.gameId}:`) ||
      e.startsWith(`${g.away} @ ${g.home}:`));
    const grade=deferred.includes(g.gameId);
    const waiting=missing.includes(`${g.away} @ ${g.home}`) && Date.parse(g.tipoff)-now<=90*60_000;
    if(hard||grade||waiting) candidates.push({gameId:g.gameId,date:g.date,tipoff:g.tipoff,awayId:g.awayId,homeId:g.homeId,
      category:grade?"grade":hard?"market_history_or_pair":"market_missing"});
  }
  for(const id of rejected) if(exactId(id)&&!candidates.some(c=>c.gameId===id)) candidates.push({gameId:id,date,category:"schedule"});
  return candidates;
}
export async function investigatePublicGameFailures(sport:RecoverySport,candidates:RecoveryCandidate[],
  fetcher:typeof fetch=fetch, now=Date.now()) {
  const seen=new Set<string>();
  const selected=candidates.filter(c=>exactId(c.gameId)&&!nowReason(now,c.tipoff)&&!seen.has(c.gameId)&&!!seen.add(c.gameId))
    .sort((a,b)=>(Date.parse(a.tipoff||"")||Infinity)-(Date.parse(b.tipoff||"")||Infinity)).slice(0,4);
  return Promise.all(selected.map(async c=>{
    const common={sport,gameId:c.gameId,slateDate:c.date,category:c.category,tipoff:c.tipoff||null};
    console.warn(JSON.stringify({event:"game_investigation_started",...common}));
    let result:Record<string,unknown>={diagnosticState:"source_unavailable"};
    try {
      const response=await fetcher(`https://site.api.espn.com/apis/site/v2/sports/${paths[sport]}/summary?event=${c.gameId}`,
        {cache:"no-store",signal:AbortSignal.timeout(4000),headers:{Accept:"application/json"}});
      if(response.ok) {
        const data=await response.json(),header=data?.header, comps=header?.competitions;
        if(String(header?.id)===c.gameId&&Array.isArray(comps)&&comps.length===1&&String(comps[0]?.id)===c.gameId) {
          const comp=comps[0],tip=Date.parse(comp.date), teams=comp.competitors||[],
            away=teams.filter((t:any)=>t.homeAway==="away"),home=teams.filter((t:any)=>t.homeAway==="home");
          if(!Number.isFinite(tip)||teams.length!==2||away.length!==1||home.length!==1||!away[0].team?.id||!home[0].team?.id||
            String(away[0].team.id)===String(home[0].team.id)||
            (c.awayId&&String(away[0].team.id)!==c.awayId)||(c.homeId&&String(home[0].team.id)!==c.homeId))
            result={diagnosticState:"identity_unverified"};
          else if(c.tipoff&&Date.parse(c.tipoff)!==tip) result={diagnosticState:"source_clock_conflict",providerTipoff:comp.date};
          else {
            const status=comp.status?.type;
            const pregame=status?.state==="pre"&&status?.name==="STATUS_SCHEDULED"&&status?.completed===false&&tip>now;
            result={diagnosticState:pregame?"exact_pregame_witness":"not_verified_pregame",providerTipoff:comp.date,
              providerStatus:status?.name||null,scoreboardQuotePresent:Array.isArray(data.pickcenter)&&data.pickcenter.length>0};
          }
        } else result={diagnosticState:"identity_unverified"};
      } else result={diagnosticState:"source_unavailable",httpStatus:response.status};
    } catch(error){result={diagnosticState:"source_unavailable",errorType:error instanceof Error?error.name:"Unknown"}}
    const receipt={event:"game_investigation_finished",...common,...result,
      nextAction:"normal validated collector retry; never a grade or repaired receipt"};
    console.warn(JSON.stringify(receipt));return receipt;
  }));
}
