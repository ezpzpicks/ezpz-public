// These were selected by Astra before kickoff and published after kickoff.
// They are tracked separately from the pregame records ledger.
export const lateWorkDate = "2026-12-13";
export const lateWorkReportAt = "2026-12-13T17:41:48.266Z";
export const lateWorkAddedAt = "2026-12-13T18:09:10.976Z";
export const lateWorkKickoff = "2026-12-13T18:00:00Z";
export const lateWorkDec13 = [
  {
    "eventId": "401873116",
    "away": "TB",
    "home": "BAL",
    "matchup": "TB at BAL",
    "picks": [
      {
        "team": "TB",
        "player": "Emeka Egbuka",
        "side": "Over",
        "line": 3.5,
        "market": "receptions",
        "grade": "A−",
        "book": "DraftKings",
        "why": "Baltimore allows 9.31 yards per target to wide receivers. Egbuka averaged 7.5 targets over 10 games; Chris Godwin was inactive.",
        "playerId": "4567750"
      }
    ]
  },
  {
    "eventId": "401873115",
    "away": "NO",
    "home": "CAR",
    "matchup": "NO at CAR",
    "picks": [
      {
        "team": "CAR",
        "player": "Chuba Hubbard",
        "side": "Over",
        "line": 84.5,
        "market": "rushing yards",
        "grade": "A−",
        "book": "FanDuel",
        "why": "New Orleans allows opposing backs 106.8 rushing yards per game. Work expected 21–24 carries.",
        "playerId": "4241416"
      }
    ]
  },
  {
    "eventId": "401873111",
    "away": "CHI",
    "home": "MIA",
    "matchup": "CHI at MIA",
    "picks": [
      {
        "team": "CHI",
        "player": "Rome Odunze",
        "side": "Over",
        "line": 3.5,
        "market": "receptions",
        "grade": "B+",
        "book": "DraftKings",
        "why": "Odunze had at least four catches in each of his previous five games. Colston Loveland was inactive.",
        "playerId": "4431299"
      }
    ]
  },
  {
    "eventId": "401873119",
    "away": "KC",
    "home": "CIN",
    "matchup": "KC at CIN",
    "picks": [
      {
        "team": "KC",
        "player": "Travis Kelce",
        "side": "Over",
        "line": 3.5,
        "market": "receptions",
        "grade": "B+",
        "book": "DraftKings",
        "why": "Cincinnati allows 5.5 tight end catches per game. Kelce played 91% of snaps in his previous game.",
        "playerId": "15847"
      },
      {
        "team": "CIN",
        "player": "Joe Burrow",
        "side": "Under",
        "line": 275.5,
        "market": "passing yards",
        "grade": "B",
        "book": "FanDuel",
        "why": "Kansas City allows 201 passing yards per game and 6.1 yards per attempt; high comeback volume is the main risk.",
        "playerId": "3915511"
      }
    ]
  },
  {
    "eventId": "401873117",
    "away": "TEN",
    "home": "DET",
    "matchup": "TEN at DET",
    "picks": [
      {
        "team": "DET",
        "player": "Amon-Ra St. Brown",
        "side": "Over",
        "line": 85.5,
        "market": "receiving yards",
        "grade": "B+",
        "book": "FanDuel",
        "why": "Tennessee allows 202.9 receiving yards per game to opposing wide receivers. St. Brown had 116 targets through 12 games.",
        "playerId": "4374302"
      }
    ]
  },
  {
    "eventId": "401873114",
    "away": "IND",
    "home": "PHI",
    "matchup": "IND at PHI",
    "picks": [
      {
        "team": "PHI",
        "player": "DeVonta Smith",
        "side": "Over",
        "line": 69.5,
        "market": "receiving yards",
        "grade": "B",
        "book": "FanDuel",
        "why": "Indianapolis allows 9.26 yards per target to receivers. Dallas Goedert was inactive.",
        "playerId": "4241478"
      }
    ]
  },
  {
    "eventId": "401873110",
    "away": "ATL",
    "home": "CLE",
    "matchup": "ATL at CLE",
    "picks": [
      {
        "team": "CLE",
        "player": "Jerry Jeudy",
        "side": "Over",
        "line": 1.5,
        "market": "receptions",
        "grade": "B−",
        "book": "DraftKings",
        "why": "Jeudy reached two catches in four of his previous five games, but his playing time remains a risk.",
        "playerId": "4241463"
      }
    ]
  }
] as const;
type Game = typeof lateWorkDec13[number];
type Pick = Game["picks"][number];
export type LateResult = {status:"Pending"|"Awaiting stat"|"Win"|"Loss"|"Push"|"Void"; actual?:number; source?:string};
const fields={
  "receptions":["receiving","REC"],"receiving yards":["receiving","YDS"],
  "rushing yards":["rushing","YDS"],"passing yards":["passing","YDS"]
} as const;
const source=(id:string)=>"https://www.espn.com/nfl/game/_/gameId/"+id;
const only=(xs:unknown,f:(val:any)=>boolean):any=>{
  if(!Array.isArray(xs)) return undefined;
  const m=xs.filter(f); return m.length===1?m[0]:undefined;
};
export function latePropResult(payload:unknown, game:Game, pick:Pick):LateResult {
  if(!payload||typeof payload!=="object")return {status:"Pending"};
  const {header,boxscore}=payload as any;
  const c=only(header?.competitions,v=>String(v?.id)===game.eventId);
  const away=only(c?.competitors,v=>v?.homeAway==="away");
  const home=only(c?.competitors,v=>v?.homeAway==="home");
  const status=c?.status?.type;
  if(String(header?.id)!==game.eventId || c?.competitors?.length!==2 ||
     Date.parse(c.date)!==Date.parse(lateWorkKickoff) || away?.team?.abbreviation!==game.away ||
     home?.team?.abbreviation!==game.home || status?.completed!==true || status.name!=="STATUS_FINAL") return {status:"Pending"};
  const [family,field]=fields[pick.market];
  const team=only(boxscore?.players,v=>v?.team?.abbreviation===pick.team);
  const stat=only(team?.statistics,v=>v?.name===family);
  const row=only(stat?.athletes,v=>String(v?.athlete?.id)===pick.playerId || v?.athlete?.displayName===pick.player);
  if(String(row?.athlete?.id)!==pick.playerId || row?.athlete?.displayName!==pick.player) return {status:"Awaiting stat"};
  if(row.didNotPlay===true) return {status:"Void",source:source(game.eventId)};
  if(!Array.isArray(stat.labels)||!Array.isArray(row.stats)||stat.labels.length!==row.stats.length)return {status:"Awaiting stat"};
  const i=stat.labels.indexOf(field);
  if(i<0||i!==stat.labels.lastIndexOf(field)||typeof row.stats[i]!=="string"||!(/^-?\d+$/.test(row.stats[i])))return {status:"Awaiting stat"};
  const actual=Number(row.stats[i]);
  if(!Number.isSafeInteger(actual) || (pick.market==="receptions" && actual<0))return {status:"Awaiting stat"};
  return {actual,status:actual===pick.line?"Push":(pick.side==="Over"?actual>pick.line:actual<pick.line)?"Win":"Loss",source:source(game.eventId)};
}
export function workPropKey(game:Game,pick:Pick){return game.eventId+":"+pick.playerId;}

/** Presentation rows only. Never merge these into signed pregame or official records. */
export function lateWorkRecordRows(results: Record<string, LateResult> | null) {
  return lateWorkDec13.flatMap(game => game.picks.map(pick => {
    const id = workPropKey(game, pick);
    return {id: "late:" + id, date: lateWorkDate, game: game.matchup,
      selection: `${pick.player} ${pick.side} ${pick.line}`, market: pick.market, grade: pick.grade,
      result: results?.[id]?.status ?? "Pending"};
  }));
}
