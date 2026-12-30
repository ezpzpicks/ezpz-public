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

/** Per-collection cache prevents re-fetching the same provider day during settlement. */
export function createNcaamEspnScheduleReader(fetcher = fetch) {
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
    // Never choose either of two conflicting identities; only the exact ID
    // is excluded. Previous-day-only conflicts cannot block today's slate.
    if (older) {
      for (const id of relevantIds) {
        if (rejected.has(id)) continue;
        try {
          mergeNcaamEspnGames([...older.games.values()].flat().filter(game => game.gameId === id),
            [...currentGames.values()].flat().filter(game => game.gameId === id));
        } catch (error) {
          rejected.add(id);
          errors.push(error instanceof Error ? error.message : String(error));
        }
      }
    }
    const accepted = (games: NcaamGame[]) => games.filter(game => !rejected.has(game.gameId));
    return {
      games: mergeNcaamEspnGames(accepted(older?.games.get(date) || []), accepted(currentGames.get(date) || [])),
      following: accepted(following).sort((a,b)=>Date.parse(a.tipoff)-Date.parse(b.tipoff)),
      warning: [adjacent.warning, ...errors].filter(Boolean).join("; "),
      rejectedGameIds:[...rejected].filter(id=>current.rejected.has(id)||relevantIds.has(id)),
    };
  };
}

export type NcaamEspnScheduleReader = ReturnType<typeof createNcaamEspnScheduleReader>;
