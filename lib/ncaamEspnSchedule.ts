import { espnConferenceId } from "./ncaamConferenceHybrid";
import { ncaamDate, normalizeNcaamSlate, type NcaamGame } from "./ncaamMarketCore";

export const shiftNcaamScheduleDate = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** ESPN groups some post-midnight Eastern games with the preceding broadcaster slate. */
export function bucketNcaamEspnSchedule(payload: any, providerDate: string): Map<string, NcaamGame[]> {
  if (!Array.isArray(payload?.events)) throw new Error("ESPN NCAAM slate is missing events.");
  const allowed = new Set([-1, 0, 1].map(offset => shiftNcaamScheduleDate(providerDate, offset)));
  const events = new Map<string, any[]>();
  const ids = new Set<string>();
  for (const event of payload.events) {
    if (![2, 3].includes(Number(event?.season?.type))) continue;
    const stamp = Date.parse(event.competitions?.[0]?.date || event.date || "");
    if (!Number.isFinite(stamp)) throw new Error("NCAAM schedule identity or Eastern date is invalid.");
    const date = ncaamDate(stamp), id = String(event.id);
    if (!allowed.has(date)) throw new Error("NCAAM ESPN event is outside its adjacent Eastern slate.");
    if (ids.has(id)) throw new Error("Duplicate NCAAM games.");
    ids.add(id);
    events.set(date, [...(events.get(date) || []), event]);
  }
  // Reuse the existing strict competition, identity, D1, and score validation.
  return new Map([...events].map(([date, grouped]) => {
    const byId = new Map(grouped.map(event => [String(event.id), event]));
    return [date, normalizeNcaamSlate({ events: grouped }, date).map(game => {
      const competition = byId.get(game.gameId)?.competitions?.[0];
      const competitors = competition?.competitors || [];
      const conference = (side: "away" | "home", id: string) => espnConferenceId(competitors.find((p: any) =>
        p.homeAway === side && String(p.team?.id) === id)?.team?.conferenceId);
      return {...game, conferenceEvidence: {
        ...(typeof competition?.conferenceCompetition === "boolean" ? {conferenceCompetition:competition.conferenceCompetition} : {}),
        providerDate, season:game.season, gameId:game.gameId, tipoff:game.tipoff,
        awayTeamId:game.awayId, homeTeamId:game.homeId,
        awayConferenceId:conference("away",game.awayId), homeConferenceId:conference("home",game.homeId)}};
    })];
  }));
}

export function mergeNcaamEspnGames(previous: NcaamGame[], current: NcaamGame[]): NcaamGame[] {
  const merged = new Map(previous.map(game => [game.gameId, game]));
  for (const game of current) {
    const old = merged.get(game.gameId);
    if (old && (game.date !== old.date || Date.parse(game.tipoff) !== Date.parse(old.tipoff)
      || game.awayId !== old.awayId || game.homeId !== old.homeId || game.season !== old.season
      || (game.venueId && old.venueId && game.venueId!==old.venueId) || (game.neutralSite!==null && old.neutralSite!==null && game.neutralSite!==old.neutralSite)
      || (old.completed && game.completed && (old.awayScore !== game.awayScore || old.homeScore !== game.homeScore)))) {
      throw new Error(`Conflicting NCAAM ESPN game identity or final score: ${game.gameId}.`);
    }
    // A stale adjacent copy must not replace a validated final.
    if (!old?.completed || game.completed) {
      const a = old?.conferenceEvidence, b = game.conferenceEvidence;
      const conflict = a && b && (["awayConferenceId", "homeConferenceId"] as const)
        .some(k => a[k] && b[k] && a[k] !== b[k]);
      const flagConflict = a?.conferenceCompetition != null && b?.conferenceCompetition != null
        && a.conferenceCompetition !== b.conferenceCompetition;
      merged.set(game.gameId, flagConflict && !conflict ? {...game, conferenceEvidence:{...b, conferenceCompetition:undefined}}
        : conflict ? {...game, conferenceEvidence:{...b, awayConferenceId:null, homeConferenceId:null}} : game);
    }
  }
  return [...merged.values()].sort((a, b) => Date.parse(a.tipoff) - Date.parse(b.tipoff));
}

// The strict helpers above remain the authority. At the provider boundary,
 // validate each independent fixture, quarantine duplicate IDs in full, and
 // report partial coverage instead of dropping unrelated fixtures.
 function isolateNcaamProvider(payload: any, providerDate: string) {
   if (!Array.isArray(payload?.events)) throw new Error("ESPN NCAAM slate is missing events.");
   const games = new Map<string, NcaamGame[]>(), rejected = new Set<string>(), seen = new Set<string>(), errors: string[] = [];
   for (const event of payload.events) {
     if (![2,3].includes(Number(event?.season?.type))) continue;
     const id = String(event.id);
     try {
       if (seen.has(id)) throw Error("Duplicate NCAAM games.");
       seen.add(id);
       for (const [date, rows] of bucketNcaamEspnSchedule({events:[event]}, providerDate)) {
         games.set(date, [...(games.get(date) || []), ...rows]);
       }
     } catch (error) {
       rejected.add(id);
       errors.push(`ESPN NCAAM ${providerDate} game ${id}: ${error instanceof Error ? error.message : String(error)}`);
     }
   }
   return { games, rejected, errors };
 }

/** Resolve only a clock/venue disagreement between two genuine scheduled copies.
 * Independent exact-event ESPN summary is required; never select a stale copy,
 * relax team identity, or turn an already started game back into pregame. */
async function reconcileScheduledClock(fetcher:typeof fetch, candidates:NcaamGame[], now:number) {
  if(candidates.length!==2)return null;
  const [a,b]=candidates;
  if(a.gameId!==b.gameId||a.awayId!==b.awayId||a.homeId!==b.homeId||a.season!==b.season||
     candidates.some(g=>g.status!=="STATUS_SCHEDULED"||g.completed||!g.venueId||g.neutralSite===null))return null;
  if(!candidates.some(g=>Date.parse(g.tipoff)>now))return null;
  try {
    const r=await fetcher(`https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/summary?event=${a.gameId}`,{cache:"no-store",signal:AbortSignal.timeout(5000)});
    if(!r.ok)return null;
    const p=await r.json(), cs=p?.header?.competitions, c=Array.isArray(cs)&&cs.length===1?cs[0]:null;
    if(!c||String(p.header.id)!==a.gameId||String(c.id)!==a.gameId||c.status?.type?.name!=="STATUS_SCHEDULED"||
       c.status.type.state!=="pre"||c.status.type.completed!==false||Date.parse(c.date)<=now||
       !Array.isArray(c.competitors)||c.competitors.length!==2)return null;
    const identity=["away","home"].every(side=>{
      const x=c.competitors.filter((t:any)=>t.homeAway===side);
      return x.length===1&&String(x[0].team?.id||x[0].id)===a[side==="away"?"awayId":"homeId"]&&Number(x[0].score||0)===0;
    });
    if(!identity)return null;
    const chosen=candidates.filter(g=>Date.parse(g.tipoff)===Date.parse(c.date)&&g.neutralSite===c.neutralSite&&
      String(p.gameInfo?.venue?.id||"")===g.venueId);
    if(chosen.length!==1)return null;
    // Preserve only undisputed conference evidence from both scoreboard copies.
    const g=chosen[0], x=a.conferenceEvidence, y=b.conferenceEvidence;
    const same=(k:"awayConferenceId"|"homeConferenceId")=>x?.[k]===y?.[k]?g.conferenceEvidence?.[k]||null:null;
    return {...g,conferenceEvidence:g.conferenceEvidence?{...g.conferenceEvidence,
      conferenceCompetition:x?.conferenceCompetition===y?.conferenceCompetition?g.conferenceEvidence.conferenceCompetition:undefined,
      awayConferenceId:same("awayConferenceId"),homeConferenceId:same("homeConferenceId")}:undefined};
  }catch{return null;}
}

/** Per-collection cache prevents re-fetching the same provider day during settlement. */
export function createNcaamEspnScheduleReader(fetcher = fetch, clock = Date.now) {
  const requests = new Map<string, Promise<ReturnType<typeof isolateNcaamProvider>>>();
  function provider(date: string) {
    if (!requests.has(date)) requests.set(date, (async () => {
      const response = await fetcher(`https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?dates=${date.replaceAll("-", "")}&groups=50&limit=1000`,
        { cache: "no-store", signal: AbortSignal.timeout(12_000), headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`ESPN NCAAM schedule request failed for ${date}: ${response.status}`);
      return isolateNcaamProvider(await response.json(), date);
    })());
    return requests.get(date)!;
  }
  return async (date: string) => {
    const day = provider(date), priorDate = shiftNcaamScheduleDate(date, -1);
    const previousDay = provider(priorDate).then(value => ({ value, warning: "" }), error => ({
      value: null, warning: `Adjacent ESPN NCAAM schedule ${priorDate} unavailable: ${error instanceof Error ? error.message : String(error)}`,
    }));
    const [current, adjacent] = await Promise.all([day, previousDay]);
    const older = adjacent.value, currentGames = current.games;
    const following = currentGames.get(shiftNcaamScheduleDate(date, 1)) || [];
    const relevantIds = new Set([...(older?.games.get(date) || []), ...(currentGames.get(date) || []), ...following].map(game => game.gameId));
    const rejected = new Set([...current.rejected, ...(older?.rejected || [])]);
    const errors = [...current.errors, ...(older?.errors || [])];
    // Quarantine conflicts by exact ID. An independently verified pregame
    // clock revision is recoverable; unrelated fixtures never wait serially.
    const resolved=new Map<string,NcaamGame>();
    if (older) {
      const before=[...older.games.values()].flat(),after=[...currentGames.values()].flat();
      const conflicts:Array<{id:string,candidates:NcaamGame[],error:string}>=[];
      for(const id of relevantIds){
        if(rejected.has(id))continue;
        const a=before.filter(g=>g.gameId===id),b=after.filter(g=>g.gameId===id);
        try{mergeNcaamEspnGames(a,b);}catch(error){conflicts.push({id,candidates:[...a,...b],error:error instanceof Error?error.message:String(error)});}
      }
      // A bounded group of independent exact summary requests keeps a bad
      // provider slate from exhausting the collection window for its peers.
      await Promise.all(conflicts.slice(0,8).map(async x=>{
        const g=await reconcileScheduledClock(fetcher,x.candidates,clock());
        if(g)resolved.set(x.id,g);else{rejected.add(x.id);errors.push(x.error);}
      }));
      for(const x of conflicts.slice(8)){rejected.add(x.id);errors.push(x.error);}
    }
    const accepted=(games:NcaamGame[])=>games.filter(g=>!rejected.has(g.gameId)&&!resolved.has(g.gameId));
    const recovered=[...resolved.values()];
    return {
      games:mergeNcaamEspnGames(accepted(older?.games.get(date)||[]),[...accepted(currentGames.get(date)||[]),...recovered.filter(g=>g.date===date)]),
      following:[...accepted(following),...recovered.filter(g=>g.date===shiftNcaamScheduleDate(date,1))].sort((a,b)=>Date.parse(a.tipoff)-Date.parse(b.tipoff)),
      warning: [adjacent.warning, ...errors].filter(Boolean).join("; "),
      rejectedGameIds:[...rejected].filter(id=>current.rejected.has(id)||relevantIds.has(id)),
    };
  };
}

export type NcaamEspnScheduleReader = ReturnType<typeof createNcaamEspnScheduleReader>;
