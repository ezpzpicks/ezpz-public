import {
  buildFootballPublicData as buildCoreFootballPublicData,
} from "./footballPublicDataCore";
import {
  readSportWorksheet,
  type FootballSport,
  type SheetRow,
} from "./sportSheets";

export {
  PUBLIC_SPLIT_HEADERS,
  ALL_GAME_TRENDS_HEADERS,
  __test__,
} from "./footballPublicDataCore";
export type { FootballMarket } from "./footballPublicDataCore";

type EzpzForm = "HOT" | "COLD" | "NEUTRAL" | "SAMPLE";
type FormResult = {
  status: EzpzForm;
  record: string;
  totalBets: number;
  wins: number;
  losses: number;
  pushes: number;
};
type NflEzpzPick = {
  source: "Best Play" | "Trend Play" | "Best + Trend";
  game: string;
  market: "Spread" | "Total" | "Player Prop";
  selection: string;
  odds: string;
  score: number;
  tier: string;
  qualification: string;
  record?: string;
  formStatus?: EzpzForm;
  formType?: string;
  headshotUrl?: string;
  playerName?: string;
  playerTeam?: string;
  propMarket?: string;
  propSide?: string;
  propLine?: string | number;
  propProjection?: string | number;
  gapPct?: number;
  modelGapPct?: number;
  predictedWinPct?: number;
  impliedProbabilityPct?: number;
  trendModelVersion?: string;
  snapshotStatus?: string;
};

function textKey(value: unknown) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/−/g, "-")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isoDate(value: unknown) {
  const raw = String(value || "").trim();
  const iso = raw.match(/(20\d{2})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const us = raw.match(/(\d{1,2})\/(\d{1,2})(?:\/(20\d{2}))?/);
  if (!us) return "";
  const year = us[3] || String(new Date().getFullYear());
  return `${year}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
}

function resultCode(value: unknown) {
  const key = String(value || "").trim().toUpperCase();
  if (["W", "WIN", "WON"].includes(key)) return "W" as const;
  if (["L", "LOSS", "LOST"].includes(key)) return "L" as const;
  if (["P", "PUSH"].includes(key)) return "P" as const;
  return "";
}

function parseAmericanOdds(value: unknown) {
  const raw = String(value ?? "").trim().replace(/−/g, "-");
  if (!raw) return null;
  if (/^(?:even|evens|even money)$/i.test(raw)) return 100;

  // Turso can return numeric sportsbook prices as strings such as "130.0".
  // Scan every numeric token so combined fields like "0.5 / 130.0" also work,
  // while ignoring prop lines because valid American odds have magnitude >= 100.
  const tokens = raw.match(/[+-]?\d+(?:\.\d+)?/g) || [];
  for (const token of [...tokens].reverse()) {
    const parsed = Number(token);
    if (!Number.isFinite(parsed) || Math.abs(parsed) < 100 || Math.abs(parsed) > 10000) continue;
    return Math.round(parsed);
  }
  return null;
}

function formatAmericanOdds(value: unknown) {
  const odds = parseAmericanOdds(value);
  if (odds == null) return "";
  return odds > 0 ? `+${odds}` : String(odds);
}

function formFromRows(rows: SheetRow[], beforeDate = ""): FormResult {
  const settled = rows
    .map((row, index) => ({
      row,
      index,
      stamp: Date.parse(`${isoDate(row.Date || row["Game Date"] || "")}T12:00:00Z`) || 0,
    }))
    .filter(({ row }) => {
      if (!resultCode(row.Result || row.Status)) return false;
      const rowDate = isoDate(row.Date || row["Game Date"] || "");
      return !beforeDate || Boolean(rowDate && rowDate < beforeDate);
    })
    .sort((a, b) => b.stamp - a.stamp || b.index - a.index)
    .slice(0, 7)
    .map(({ row }) => row);

  let wins = 0;
  let losses = 0;
  let pushes = 0;
  for (const row of settled) {
    const result = resultCode(row.Result || row.Status);
    if (result === "W") wins += 1;
    else if (result === "L") losses += 1;
    else if (result === "P") pushes += 1;
  }
  const totalBets = wins + losses + pushes;
  const status: EzpzForm = totalBets < 7
    ? "SAMPLE"
    : wins >= 5
      ? "HOT"
      : losses >= 5
        ? "COLD"
        : "NEUTRAL";
  return { status, record: `${wins}-${losses}-${pushes}`, totalBets, wins, losses, pushes };
}

const NFL_TEAM_SLUGS: Record<string, string> = {};
const NFL_TEAM_ALIASES: Record<string, string[]> = {
  ari: ["ARI", "Arizona Cardinals", "Cardinals", "Arizona"],
  atl: ["ATL", "Atlanta Falcons", "Falcons", "Atlanta"],
  bal: ["BAL", "Baltimore Ravens", "Ravens", "Baltimore"],
  buf: ["BUF", "Buffalo Bills", "Bills", "Buffalo"],
  car: ["CAR", "Carolina Panthers", "Panthers", "Carolina"],
  chi: ["CHI", "Chicago Bears", "Bears", "Chicago"],
  cin: ["CIN", "Cincinnati Bengals", "Bengals", "Cincinnati"],
  cle: ["CLE", "Cleveland Browns", "Browns", "Cleveland"],
  dal: ["DAL", "Dallas Cowboys", "Cowboys", "Dallas"],
  den: ["DEN", "Denver Broncos", "Broncos", "Denver"],
  det: ["DET", "Detroit Lions", "Lions", "Detroit"],
  gb: ["GB", "Green Bay Packers", "Packers", "Green Bay"],
  hou: ["HOU", "Houston Texans", "Texans", "Houston"],
  ind: ["IND", "Indianapolis Colts", "Colts", "Indianapolis"],
  jax: ["JAX", "Jacksonville Jaguars", "Jaguars", "Jacksonville"],
  kc: ["KC", "Kansas City Chiefs", "Chiefs", "Kansas City"],
  lv: ["LV", "Las Vegas Raiders", "Raiders", "Las Vegas"],
  lac: ["LAC", "Los Angeles Chargers", "LA Chargers", "Chargers"],
  lar: ["LA", "LAR", "Los Angeles Rams", "LA Rams", "Rams"],
  mia: ["MIA", "Miami Dolphins", "Dolphins", "Miami"],
  min: ["MIN", "Minnesota Vikings", "Vikings", "Minnesota"],
  ne: ["NE", "New England Patriots", "Patriots", "New England"],
  no: ["NO", "New Orleans Saints", "Saints", "New Orleans"],
  nyg: ["NYG", "New York Giants", "NY Giants", "Giants"],
  nyj: ["NYJ", "New York Jets", "NY Jets", "Jets"],
  phi: ["PHI", "Philadelphia Eagles", "Eagles", "Philadelphia"],
  pit: ["PIT", "Pittsburgh Steelers", "Steelers", "Pittsburgh"],
  sea: ["SEA", "Seattle Seahawks", "Seahawks", "Seattle"],
  sf: ["SF", "San Francisco 49ers", "49ers", "San Francisco"],
  tb: ["TB", "Tampa Bay Buccaneers", "Buccaneers", "Tampa Bay"],
  ten: ["TEN", "Tennessee Titans", "Titans", "Tennessee"],
  wsh: ["WAS", "WSH", "Washington Commanders", "Commanders", "Washington"],
};
for (const [slug, aliases] of Object.entries(NFL_TEAM_ALIASES)) {
  NFL_TEAM_SLUGS[textKey(slug)] = slug;
  for (const alias of aliases) NFL_TEAM_SLUGS[textKey(alias)] = slug;
}

function teamSlug(value: unknown) {
  return NFL_TEAM_SLUGS[textKey(value)] || textKey(value).replace(/\s+/g, "");
}
function sameTeam(a: unknown, b: unknown) {
  const left = teamSlug(a);
  const right = teamSlug(b);
  return Boolean(left && right && left === right);
}
function rowGameTeams(row: SheetRow) {
  const game = String(row.Game || "").trim();
  const parts = game.split(/\s+(?:@|at)\s+/i).map((part) => part.trim()).filter(Boolean);
  if (parts.length === 2) return { away: parts[0], home: parts[1] };
  const team = String(row.Team || "").trim();
  const opponent = String(row.Opponent || "").trim();
  return textKey(row["Home/Away"]) === "home" ? { away: opponent, home: team } : { away: team, home: opponent };
}
function matchingSlateGame(prop: SheetRow, slate: SheetRow[]) {
  const propId = String(prop["Game ID"] || prop["Game Key"] || "").trim();
  const teams = rowGameTeams(prop);
  return slate.find((row) => {
    const slateId = String(row["Game ID"] || row["Game Key"] || "").trim();
    if (propId && slateId && propId === slateId) return true;
    return sameTeam(teams.away, row["Away Team"]) && sameTeam(teams.home, row["Home Team"]);
  });
}

const NFL_YARDAGE_PROP_MARKETS = new Set(["passing yards", "rushing yards", "receiving yards"]);

function finitePropNumber(value: unknown) {
  const parsed = Number(String(value ?? "").replace("%", "").trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function isNflYardagePropRow(row: SheetRow) {
  return NFL_YARDAGE_PROP_MARKETS.has(textKey(row.Market || row["Bet Type"]));
}

function nflYardagePropMetrics(row: SheetRow) {
  if (!isNflYardagePropRow(row)) return null;
  const marketKey = textKey(row.Market || row["Bet Type"]);
  const marketLine = finitePropNumber(row["Market Line"] ?? row.Line ?? row["Prop Line"]);
  const probabilityEdgeRaw = finitePropNumber(row["Probability Edge"] ?? row.Edge);
  if (marketLine == null || marketLine <= 0 || probabilityEdgeRaw == null) return null;
  if ((marketKey === "receiving yards" || marketKey === "rushing yards") && marketLine > 200) return null;
  if (marketKey === "passing yards" && (marketLine < 100 || marketLine > 400)) return null;

  const storedProjectionEdge = finitePropNumber(row["Projection Edge"]);
  const projection = finitePropNumber(row.Projection);
  const projectionGap =
    storedProjectionEdge != null
      ? Math.abs(storedProjectionEdge)
      : projection != null
        ? Math.abs(projection - marketLine)
        : null;
  if (projectionGap == null) return null;

  const probabilityEdgePct =
    Math.abs(probabilityEdgeRaw) <= 1 ? probabilityEdgeRaw * 100 : probabilityEdgeRaw;
  const projectionGapPct = (projectionGap / Math.abs(marketLine)) * 100;
  return { marketLine, probabilityEdgePct, projectionGap, projectionGapPct };
}

function nflYardagePropTier(row: SheetRow) {
  const metrics = nflYardagePropMetrics(row);
  if (!metrics) return "";
  if (metrics.projectionGapPct < 30 || metrics.probabilityEdgePct < 12) return "Non-Edge";
  if (metrics.probabilityEdgePct >= 30) return "Strong";
  if (metrics.probabilityEdgePct >= 16) return "Regular";
  return "Lean";
}

function applyNflYardagePropGrade(row: SheetRow): SheetRow {
  const tier = nflYardagePropTier(row);
  if (!tier) return row;
  const metrics = nflYardagePropMetrics(row);
  return {
    ...row,
    Grade: tier,
    "Yardage Prop Tier": tier,
    ...(metrics ? {
      "Projection Gap %": String(Math.round(metrics.projectionGapPct * 10) / 10),
      "Probability Edge %": String(Math.round(metrics.probabilityEdgePct * 10) / 10),
    } : {}),
  };
}

function nflGradeLabel(value: unknown) {
  const key = textKey(value);
  if (key === "a" || key === "a grade" || key === "a prop" || key.startsWith("a grade ") || key.startsWith("a prop ")) return "A";
  if (key === "b" || key === "b grade" || key === "b prop" || key.startsWith("b grade ") || key.startsWith("b prop ")) return "B";
  return "";
}
function nflRowGrade(row: SheetRow) {
  if (isNflYardagePropRow(row)) return nflYardagePropTier(row);
  return nflGradeLabel(row.Grade || row["Model Grade"] || row["Bet Type"] || row.Tier);
}
function qualifiedNflPropGrade(value: unknown) {
  return Boolean(nflGradeLabel(value));
}
function qualifiedNflPropRow(row: SheetRow) {
  const grade = nflRowGrade(row);
  return ["Strong", "Regular", "Lean", "A", "B"].includes(grade);
}
function nflEzpzYardagePropRow(row: SheetRow) {
  if (!isNflYardagePropRow(row)) return false;
  const tier = nflYardagePropTier(row);
  return tier === "Strong" || tier === "Regular";
}
function propSide(row: SheetRow) {
  const direct = String(row.Pick || row.Side || row.Selection || "").trim();
  const key = textKey(direct);
  if (key.startsWith("under")) return "Under";
  if (key.startsWith("over")) return "Over";
  return direct;
}
function propBaseRecordType(row: SheetRow) {
  const market = String(row.Market || row["Bet Type"] || "Player Prop").trim();
  const key = textKey(market);
  if ((key.includes("passing") || key.includes("pass ") || key.startsWith("pass ")) && key.includes("yard")) return "Passing Yards";
  if ((key.includes("rushing") || key.includes("rush ") || key.startsWith("rush ")) && key.includes("yard")) return "Rushing Yards";
  if ((key.includes("receiving") || key.includes("receiv") || key.includes("rec ") || key.startsWith("rec ")) && key.includes("yard")) return "Receiving Yards";
  if (key.includes("reception")) return "Receptions";
  if ((key.includes("passing") || key.startsWith("pass ")) && key.includes("touchdown")) return "Passing TDs";
  if ((key.includes("rushing") || key.startsWith("rush ")) && key.includes("touchdown")) return "Rushing TDs";
  if ((key.includes("receiving") || key.includes("receiv")) && key.includes("touchdown")) return "Receiving TDs";
  if ((key.includes("passing") || key.startsWith("pass ")) && key.includes("attempt")) return "Pass Attempts";
  if (key.includes("completion")) return "Pass Completions";
  if ((key.includes("rushing") || key.startsWith("rush ")) && key.includes("attempt")) return "Rush Attempts";
  return market || "Player Prop";
}
function propRecordType(row: SheetRow) {
  const grade = nflRowGrade(row);
  const market = propBaseRecordType(row);
  const side = propSide(row);
  const distinctSide = textKey(side) && textKey(side) !== textKey(market) ? side : "";
  return [grade, market, distinctSide].filter(Boolean).join(" ").trim();
}
function propMarketLine(row: SheetRow) {
  const direct = row["Market Line"] ?? row.Line ?? row["Listed Line"] ?? row["Prop Line"];
  if (String(direct ?? "").trim()) return String(direct).trim();
  const pick = String(row.Pick || row.Selection || "").trim();
  const match = pick.match(/(?:over|under)\s+([+-]?\d+(?:\.\d+)?)/i);
  return match?.[1] || "";
}
function propTrackerMatchesType(row: SheetRow, recordType: string) {
  return textKey(propRecordType(row)) === textKey(recordType);
}

function gameModelMarket(play: any): "Spread" | "Total" {
  return textKey(play.role || play.playType).includes("total") ? "Total" : "Spread";
}
function spreadLine(value: unknown) {
  const raw = String(value ?? "").replace(/−/g, "-");
  const matches = raw.match(/[+-]\d+(?:\.\d+)?/g) || [];
  for (const match of matches) {
    const line = Number(match);
    if (Number.isFinite(line) && Math.abs(line) <= 60) return line;
  }
  const plain = raw.match(/(?:^|\s)(-?\d+(?:\.\d+)?)(?:\s|$)/)?.[1];
  if (!plain) return null;
  const line = Number(plain);
  return Number.isFinite(line) && Math.abs(line) <= 60 ? line : null;
}
function gameModelRecordType(play: any, split?: any) {
  const grade = nflGradeLabel(play.playType || play.grade || play["Model Grade"]);
  const market = gameModelMarket(play);
  let subtype: string = market;
  if (market === "Total") {
    const side = textKey(split?.side || play.play);
    if (side.startsWith("under")) subtype = "Under";
    else if (side.startsWith("over")) subtype = "Over";
  } else {
    const splitGroup = textKey(split?.sideGroup || "");
    if (splitGroup === "favorite") subtype = "Favorite Spread";
    else if (splitGroup === "underdog") subtype = "Underdog Spread";
    else {
      const line = spreadLine(split?.line) ?? spreadLine(play.play);
      if (line != null && line < 0) subtype = "Favorite Spread";
      else if (line != null && line > 0) subtype = "Underdog Spread";
    }
  }
  return [grade, subtype].filter(Boolean).join(" ").trim();
}
function gameTrackerRecordType(row: SheetRow) {
  const market = textKey(row["Bet Type"] || row.Market);
  const grade = nflRowGrade(row);
  if (market.includes("total")) {
    const side = textKey(row.Selection || row.Side || row.Pick);
    const subtype = side.startsWith("under") ? "Under" : side.startsWith("over") ? "Over" : "Total";
    return [grade, subtype].filter(Boolean).join(" ").trim();
  }
  if (market.includes("spread")) {
    const line = spreadLine(row.Selection) ?? spreadLine(row["Odds/Line"]) ?? spreadLine(row.Line);
    const subtype = line != null && line < 0 ? "Favorite Spread" : line != null && line > 0 ? "Underdog Spread" : "Spread";
    return [grade, subtype].filter(Boolean).join(" ").trim();
  }
  return "";
}
function trackerMatchesGameModel(row: SheetRow, recordType: string) {
  return textKey(gameTrackerRecordType(row)) === textKey(recordType);
}
function sameGame(play: any, split: any) {
  if (textKey(play.game) && textKey(play.game) === textKey(split.game)) return true;
  return sameTeam(play.awayTeam, split.awayTeam) && sameTeam(play.homeTeam, split.homeTeam);
}
function splitForModelPlay(play: any, splits: any[]) {
  const market = gameModelMarket(play);
  const same = splits.filter((split) => sameGame(play, split));
  if (market === "Total") {
    const side = textKey(play.play).startsWith("under") ? "under" : "over";
    return same.find((split) => textKey(split.market) === "total" && textKey(split.side) === side);
  }
  const selection = String(play.play || "").replace(/\s+[+-]?\d+(?:\.\d+)?\s*$/, "").trim();
  return same.find((split) => textKey(split.market) === "spread" && sameTeam(split.selectionTeam || split.selection, selection));
}

const rosterCache = new Map<string, { savedAt: number; players: Map<string, string> }>();
const ROSTER_CACHE_MS = 6 * 60 * 60 * 1000;
function flattenRosterAthletes(payload: any) {
  const groups = Array.isArray(payload?.athletes) ? payload.athletes : [];
  const athletes: any[] = [];
  for (const group of groups) {
    if (Array.isArray(group?.items)) athletes.push(...group.items);
    else if (group?.athlete) athletes.push(group.athlete);
    else if (group) athletes.push(group);
  }
  return athletes;
}
const pendingRosters=new Map<string,Promise<Map<string,string>>>();
async function rosterHeadshots(slug:string) {
  if(!Object.prototype.hasOwnProperty.call(NFL_TEAM_ALIASES,slug)) return new Map<string,string>();
  const pending=pendingRosters.get(slug);
  if(pending) return pending;
  const request=loadRoster(slug).finally(()=>pendingRosters.delete(slug));
  pendingRosters.set(slug,request);
  return request;
}
export async function editorialHeadshot(team:string,player:string) {
  const slug=teamSlug(team);
  return (await rosterHeadshots(slug)).get(textKey(player)) || undefined;
}
async function loadRoster(slug: string) {
  if (!slug) return new Map<string, string>();
  const cached = rosterCache.get(slug);
  if (cached && Date.now() - cached.savedAt < ROSTER_CACHE_MS) return cached.players;
  const players = new Map<string, string>();
  try {
    const response = await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/${slug}/roster`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });
    if (response.ok) {
      const payload = await response.json() as any;
      const ids=new Map<string,string>();
      const ambiguous=new Set<string>();
      if(payload?.team?.abbreviation && teamSlug(payload.team.abbreviation)!==slug) return players;
      for (const athlete of flattenRosterAthletes(payload)) {
        const name = String(athlete?.fullName || athlete?.displayName || athlete?.shortName || "").trim();
        if (!name) continue;
        const id = String(athlete?.id || "").trim();
        const url = String(athlete?.headshot?.href || (id ? `https://a.espncdn.com/i/headshots/nfl/players/full/500/${id}.png` : "")).trim();
        if(athlete?.team?.abbreviation && teamSlug(athlete.team.abbreviation)!==slug) continue;
        const key=textKey(name);
        if(ids.has(key) && ids.get(key)!==id) ambiguous.add(key);
        ids.set(key,id);
        const photo=/^https:\/\/a\.espncdn\.com\/i\/headshots\/nfl\/players\/full\/(?:500\/)?(\d+)\.png$/.exec(url);
        if(photo && photo[1]===id && !ambiguous.has(key)) players.set(key,url);
        else players.delete(key);
      }
    }
  } catch {
    // Missing headshots never block the football payload.
  }
  rosterCache.set(slug, { savedAt: Date.now(), players });
  return players;
}
async function playerHeadshotMap(rows: SheetRow[]) {
  const byTeam = new Map<string, SheetRow[]>();
  for (const row of rows) {
    const slug = teamSlug(row.Team || row["Player Team"] || "");
    if (!slug) continue;
    const current = byTeam.get(slug) || [];
    current.push(row);
    byTeam.set(slug, current);
  }
  const result = new Map<string, string>();
  await Promise.all([...byTeam.keys()].map(async (slug) => {
    const roster = await rosterHeadshots(slug);
    for (const row of byTeam.get(slug) || []) {
      const player = String(row.Player || "").trim();
      const url = roster.get(textKey(player));
      if (player && url) result.set(textKey(player), url);
    }
  }));
  return result;
}

function annotateGameModelPlays(plays: any[], tracker: SheetRow[], splits: any[], beforeDate: string) {
  return plays.map((play) => {
    const split = splitForModelPlay(play, splits);
    const formType = gameModelRecordType(play, split);
    const form = formFromRows(tracker.filter((row) => trackerMatchesGameModel(row, formType)), beforeDate);
    return {
      ...play,
      formStatus: form.status,
      formRecord: form.record,
      formTotalBets: form.totalBets,
      formType,
      marketOdds: formatAmericanOdds(split?.odds || play.oddsLine),
    };
  });
}

async function buildNflPropModelPlays(propRows: SheetRow[], propTracker: SheetRow[], slate: SheetRow[], today: string) {
  const eligible = propRows
    .map(applyNflYardagePropGrade)
    .filter((row) => isoDate(row.Date || row["Game Date"] || "") === today)
    .filter((row) => qualifiedNflPropRow(row))
    .map((row) => ({ row, game: matchingSlateGame(row, slate) }))
    .filter((entry) => Boolean(entry.game));
  const headshots = await playerHeadshotMap(eligible.map((entry) => entry.row));
  return eligible.map(({ row, game }) => {
    const playerName = String(row.Player || "").trim();
    const propMarket = String(row.Market || "Player Prop").trim();
    const side = propSide(row);
    const line = propMarketLine(row);
    const formType = propRecordType(row);
    const form = formFromRows(propTracker.filter((trackerRow) => propTrackerMatchesType(trackerRow, formType)), today);
    const awayTeam = String(game?.["Away Team"] || rowGameTeams(row).away || "").trim();
    const homeTeam = String(game?.["Home Team"] || rowGameTeams(row).home || "").trim();
    const playerTeam = String(row.Team || row["Player Team"] || "").trim();
    const sideOdds = textKey(side).startsWith("under") ? row["Under Odds"] : row["Over Odds"];
    const odds = formatAmericanOdds(row["Pick Odds"])
      || formatAmericanOdds(row.Odds)
      || formatAmericanOdds(row["Odds/Line"])
      || formatAmericanOdds(sideOdds)
      || "";
    const projection = String(row.Projection || row["Raw Projection"] || "").trim();
    return {
      playType: nflRowGrade(row) || String(row.Grade || row["Model Grade"] || "").trim(),
      game: `${awayTeam} @ ${homeTeam}`,
      play: `${playerName} ${side}${line ? ` ${line}` : ""}`.replace(/\s+/g, " ").trim(),
      oddsLine: odds,
      marketOdds: odds,
      score: String(row["Model Probability"] || ""),
      isGreen: true,
      awayTeam,
      homeTeam,
      reliability: row.Reliability,
      selectedProbability: row["Model Probability"],
      modelVersion: row["Model Version"],
      role: `Player Prop • ${propMarket}`,
      playerName,
      playerTeam,
      propMarket,
      propSide: side,
      propLine: line,
      propProjection: projection,
      headshotUrl: headshots.get(textKey(playerName)) || "",
      formStatus: form.status,
      formRecord: form.record,
      formTotalBets: form.totalBets,
      formType,
    };
  }).sort((a, b) => {
    const gradeRank = (value: unknown) => {
      const key = textKey(value);
      if (key === "strong") return 5;
      if (key === "regular") return 4;
      if (key === "lean") return 3;
      const grade = nflGradeLabel(value);
      if (grade === "A") return 2;
      if (grade === "B") return 1;
      return 0;
    };
    const gradeDiff = gradeRank(b.playType) - gradeRank(a.playType);
    if (gradeDiff) return gradeDiff;
    const formRank = (value: EzpzForm) => value === "HOT" ? 4 : value === "NEUTRAL" ? 3 : value === "SAMPLE" ? 2 : 1;
    const formDiff = formRank(b.formStatus) - formRank(a.formStatus);
    if (formDiff) return formDiff;
    return Number(b.score || 0) - Number(a.score || 0);
  });
}

function modelPlayEzpzPick(play: any): NflEzpzPick | null {
  const isProp = textKey(play.role).includes("player prop");
  const isYardageProp = isProp && NFL_YARDAGE_PROP_MARKETS.has(textKey(play.propMarket));
  const yardageTierKey = textKey(play.playType);
  const yardageTier =
    yardageTierKey === "strong" ? "Strong" :
    yardageTierKey === "regular" ? "Regular" :
    yardageTierKey === "lean" ? "Lean" :
    yardageTierKey === "non edge" ? "Non-Edge" : "";

  if (isYardageProp) {
    if (yardageTier !== "Strong" && yardageTier !== "Regular") return null;
    const odds = parseAmericanOdds(play.marketOdds || play.oddsLine);
    const rawScore = Number(play.score || 0);
    const score = Number.isFinite(rawScore) ? (rawScore <= 1 ? rawScore * 100 : rawScore) : 0;
    const projection = Number(play.propProjection);
    const marketLine = Number(play.propLine);
    const projectionGapPct =
      Number.isFinite(projection) && Number.isFinite(marketLine) && marketLine > 0
        ? (Math.abs(projection - marketLine) / Math.abs(marketLine)) * 100
        : null;
    return {
      source: "Best Play",
      game: play.game,
      market: "Player Prop",
      selection: play.play,
      odds: odds == null ? String(play.marketOdds || play.oddsLine || "") : formatAmericanOdds(odds),
      score,
      tier: yardageTier,
      qualification: `${yardageTier} yardage prop • 30%+ projection gap • ${yardageTier === "Strong" ? "30%+" : "16%+"} probability edge`,
      formStatus: play.formStatus,
      formType: play.formType,
      record: play.formRecord,
      headshotUrl: play.headshotUrl,
      playerName: play.playerName,
      playerTeam: play.playerTeam,
      propMarket: play.propMarket,
      propSide: play.propSide,
      propLine: play.propLine,
      propProjection: play.propProjection,
      modelGapPct: projectionGapPct == null ? undefined : Math.round(projectionGapPct * 10) / 10,
      predictedWinPct: score,
      snapshotStatus: "FINAL",
    };
  }

  if (play.formStatus !== "HOT") return null;
  const odds = parseAmericanOdds(play.marketOdds || play.oddsLine);
  if (odds == null || odds < -150) return null;
  const rawScore = Number(play.score || 0);
  const score = Number.isFinite(rawScore) ? (rawScore <= 1 ? rawScore * 100 : rawScore) : 0;
  return {
    source: "Best Play",
    game: play.game,
    market: isProp ? "Player Prop" : gameModelMarket(play),
    selection: play.play,
    odds: formatAmericanOdds(odds),
    score,
    tier: play.playType || "Model Play",
    qualification: `HOT Last 7 ${play.formType || "Model Play"} (${play.formRecord || "0-0-0"}) • -150 or better`,
    record: play.formRecord,
    formStatus: play.formStatus,
    formType: play.formType,
    headshotUrl: play.headshotUrl,
    playerName: play.playerName,
    playerTeam: play.playerTeam,
    propMarket: play.propMarket,
    propSide: play.propSide,
    propLine: play.propLine,
    propProjection: play.propProjection,
    snapshotStatus: "FINAL",
  };
}

type NflTrendModelSpec = {
  features: string[];
  median: number[];
  mean: number[];
  scale: number[];
  coef: number[];
  intercept: number;
};
type NflTrendModelState = {
  status: string;
  version: string;
  threshold: number;
  model: NflTrendModelSpec | null;
  reason: string;
};
function finiteNumber(value: unknown) {
  if (value == null || value === "") return null;
  const n = Number(String(value).replace(/%/g, "").trim());
  return Number.isFinite(n) ? n : null;
}
function impliedProbabilityPct(value: unknown) {
  const odds = parseAmericanOdds(value);
  if (odds == null || odds === 0) return null;
  return odds > 0 ? (100 / (odds + 100)) * 100 : (Math.abs(odds) / (Math.abs(odds) + 100)) * 100;
}
function parseNflTrendModelState(rows: SheetRow[]): NflTrendModelState {
  const row = rows.find((entry) => textKey(entry.Sport) === "nfl") || rows[0] || {};
  const status = String(row.Status || "COLLECTING").trim() || "COLLECTING";
  const version = String(row["Active Model Version"] || "").trim();
  const threshold = finiteNumber(row["Normal Gap"]) ?? 15;
  const raw = String(row["Active Model JSON"] || "").trim();
  let model: NflTrendModelSpec | null = null;
  if (version && raw) {
    try {
      const parsed = JSON.parse(raw) as NflTrendModelSpec;
      const size = Array.isArray(parsed.features) ? parsed.features.length : 0;
      const valid = size > 0
        && Array.isArray(parsed.median) && parsed.median.length === size
        && Array.isArray(parsed.mean) && parsed.mean.length === size
        && Array.isArray(parsed.scale) && parsed.scale.length === size
        && Array.isArray(parsed.coef) && parsed.coef.length === size
        && Number.isFinite(Number(parsed.intercept));
      if (valid) model = parsed;
    } catch {
      model = null;
    }
  }
  return { status, version, threshold, model, reason: String(row["Promotion Reason"] || "").trim() };
}
function trendSignalKeys(play: any) {
  const keys = (Array.isArray(play?.signals) ? play.signals : [])
    .map((signal: any) => String(signal?.signalKey || "").trim())
    .filter((key: string) => Boolean(key));
  return new Set<string>(keys);
}
function trendSideGroup(play: any) {
  const direct = textKey(play?.sideGroup || "");
  if (direct) return direct;
  const market = textKey(play?.market || "");
  if (market === "total") return textKey(play?.side || play?.selection || "").startsWith("under") ? "under" : "over";
  const line = finiteNumber(play?.line);
  return line != null && line < 0 ? "favorite" : "underdog";
}
function nflTrendFeatureValue(play: any, feature: string, implied: number | null, signalKeys: Set<string>) {
  const side = trendSideGroup(play);
  const market = textKey(play?.market || "");
  if (feature === "implied") return implied;
  if (feature === "legacy") return finiteNumber(play?.score);
  if (feature === "gapPct") return finiteNumber(play?.gapPct);
  if (feature === "publicMovementPct") return finiteNumber(play?.publicMovementPct);
  if (feature === "sharpMovementPct") return finiteNumber(play?.sharpMovementPct);
  if (feature === "lineMovementValue") return finiteNumber(play?.lineMovementValue);
  if (feature === "market_spread") return market === "spread" ? 1 : 0;
  if (feature === "market_total") return market === "total" ? 1 : 0;
  if (feature === "side_favorite") return side === "favorite" ? 1 : 0;
  if (feature === "side_underdog") return side === "underdog" ? 1 : 0;
  if (feature === "side_over") return side === "over" ? 1 : 0;
  if (feature === "side_under") return side === "under" ? 1 : 0;
  if (feature.startsWith("sig_")) return signalKeys.has(feature.slice(4)) ? 1 : 0;
  return finiteNumber(play?.[feature]);
}
function scoreNflTrendPlay(play: any, state: NflTrendModelState) {
  const spec = state.model;
  if (!spec) return null;
  const implied = finiteNumber(play?.currentImpliedPct) ?? finiteNumber(play?.impliedPct) ?? impliedProbabilityPct(play?.odds);
  if (implied == null) return null;
  const signalKeys = trendSignalKeys(play);
  let linear = Number(spec.intercept);
  for (let i = 0; i < spec.features.length; i += 1) {
    const raw = nflTrendFeatureValue(play, spec.features[i], implied, signalKeys);
    const value = raw == null || !Number.isFinite(raw) ? Number(spec.median[i]) : raw;
    const scale = Number(spec.scale[i]) || 1;
    linear += Number(spec.coef[i]) * ((value - Number(spec.mean[i])) / scale);
  }
  const probability = linear >= 0 ? 1 / (1 + Math.exp(-linear)) : Math.exp(linear) / (1 + Math.exp(linear));
  const predictedWinPct = probability * 100;
  const modelGapPct = predictedWinPct - implied;
  return { ...play, predictedWinPct, impliedProbabilityPct: implied, modelGapPct, trendModelVersion: state.version };
}
function scoreNflTrendBoard(plays: any[], state: NflTrendModelState) {
  if (!state.model) return [];
  const scored = plays.map((play) => scoreNflTrendPlay(play, state)).filter(Boolean) as any[];
  const groups = new Map<string, any[]>();
  for (const play of scored) {
    const key = `${textKey(play.game)}|${textKey(play.market)}`;
    const group = groups.get(key) || [];
    group.push(play);
    groups.set(key, group);
  }
  const winners: any[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => Number(b.modelGapPct) - Number(a.modelGapPct));
    if (group[0]) winners.push(group[0]);
  }
  return winners;
}
function trendEzpzPick(play: any, threshold: number): NflEzpzPick | null {
  const modelGapPct = Number(play.modelGapPct);
  if (!Number.isFinite(modelGapPct) || modelGapPct < threshold) return null;
  const predictedWinPct = Number(play.predictedWinPct);
  const impliedPct = Number(play.impliedProbabilityPct);
  const line = play.line == null ? "" : `${Number(play.line) > 0 ? "+" : ""}${play.line}`;
  const selection = textKey(play.market) === "total"
    ? `${play.side || play.selection} ${line}`.trim()
    : `${play.selection || play.selectionTeam} ${line}`.trim();
  return {
    source: "Trend Play",
    game: play.game,
    market: textKey(play.market) === "total" ? "Total" : "Spread",
    selection,
    odds: formatAmericanOdds(play.odds) || String(play.odds || ""),
    score: Math.round(modelGapPct * 10) / 10,
    tier: `${threshold}%+ NFL V2 Model Gap`,
    qualification: `NFL V2 model gap +${modelGapPct.toFixed(1)}% • ${predictedWinPct.toFixed(1)}% predicted vs ${impliedPct.toFixed(1)}% implied • ${threshold}%+ Trend gate`,
    gapPct: modelGapPct,
    modelGapPct,
    predictedWinPct,
    impliedProbabilityPct: impliedPct,
    trendModelVersion: String(play.trendModelVersion || ""),
    snapshotStatus: String(play.snapshotStatus || "LIVE"),
  };
}
function dedupeEzpzPicks(picks: NflEzpzPick[]) {
  const map = new Map<string, NflEzpzPick>();
  for (const pick of picks) {
    const key = `${textKey(pick.game)}|${pick.market}|${textKey(pick.selection)}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, pick);
      continue;
    }
    map.set(key, {
      ...existing,
      source: "Best + Trend",
      score: Math.max(existing.score, pick.score),
      tier: `${existing.tier} + ${pick.tier}`,
      qualification: `${existing.qualification} • ${pick.qualification}`,
      gapPct: pick.gapPct ?? existing.gapPct,
      modelGapPct: pick.modelGapPct ?? existing.modelGapPct,
      predictedWinPct: pick.predictedWinPct ?? existing.predictedWinPct,
      impliedProbabilityPct: pick.impliedProbabilityPct ?? existing.impliedProbabilityPct,
      trendModelVersion: pick.trendModelVersion || existing.trendModelVersion,
      snapshotStatus: pick.snapshotStatus || existing.snapshotStatus,
    });
  }
  return [...map.values()].sort((a, b) => b.score - a.score || a.game.localeCompare(b.game));
}

export async function buildFootballPublicData(
  sport: FootballSport,
  options: { forceFresh?: boolean; persist?: boolean; publicDisplay?: boolean } = {},
) {
  const core = await buildCoreFootballPublicData(sport, options) as any;
  if (sport !== "NFL") return core;

  const [propRowsRaw, propTrackerRaw, trendModelRows] = await Promise.all([
    readSportWorksheet("NFL", "prop_projections"),
    readSportWorksheet("NFL", "prop_tracker"),
    readSportWorksheet("NFL", "trend_v2_models"),
  ]);
  const propRows = propRowsRaw.map(applyNflYardagePropGrade);
  const propTracker = propTrackerRaw.map(applyNflYardagePropGrade);
  const nflTrendModel = parseNflTrendModelState(trendModelRows);
  const today = String(core.today || "");
  const slate = Array.isArray(core.slateToday) ? core.slateToday : [];
  const tracker = Array.isArray(core.betTrackerRows) ? core.betTrackerRows : [];
  const splits = Array.isArray(core.draftKings?.splits) ? core.draftKings.splits : [];

  // The prop tracker is the canonical settled history for NFL player props.
  // Yardage props are regraded from their raw edge + projection gap so legacy
  // A/B labels cannot override Strong / Regular / Lean. Non-Edge rows remain
  // outside the official model-play record; Lean remains tracked but never
  // qualifies for EZPZ Picks.
  const propTrackerForRecords = propTracker.filter(qualifiedNflPropRow);
  const combinedModelTracker = [...tracker, ...propTrackerForRecords];

  const nflRecordTotals = (rows: SheetRow[], days?: number) => {
    const referenceDate = today || new Date().toISOString().slice(0, 10);
    const reference = Date.parse(`${referenceDate}T12:00:00Z`);
    let wins = 0;
    let losses = 0;
    let pushes = 0;
    let units = 0;
    for (const row of rows) {
      const result = resultCode(row.Result || row.Status);
      if (!result) continue;
      if (days) {
        const rowDate = isoDate(row.Date || row["Game Date"] || "");
        const stamp = Date.parse(`${rowDate}T12:00:00Z`);
        const diff = Math.round((reference - stamp) / 86_400_000);
        if (!rowDate || !Number.isFinite(diff) || diff < 0 || diff >= days) continue;
      }
      const side = textKey(propSide(row));
      const sideOdds = side.startsWith("under") ? row["Under Odds"] : row["Over Odds"];
      const parsedOdds = parseAmericanOdds(row["Pick Odds"])
        ?? parseAmericanOdds(row.Odds)
        ?? parseAmericanOdds(row["Odds/Line"])
        ?? parseAmericanOdds(sideOdds);
      const odds = parsedOdds == null || parsedOdds === 0 ? -110 : parsedOdds;
      if (result === "W") {
        wins += 1;
        units += odds > 0 ? odds / 100 : 100 / Math.abs(odds);
      } else if (result === "L") {
        losses += 1;
        units -= 1;
      } else pushes += 1;
    }
    const totalBets = wins + losses + pushes;
    const decisions = wins + losses;
    return {
      label: "",
      record: `${wins}-${losses}-${pushes}`,
      totalBets,
      winPct: decisions ? Math.round((wins / decisions) * 1000) / 10 : 0,
      unitsWon: Math.round(units * 100) / 100,
      roiPct: totalBets ? Math.round((units / totalBets) * 1000) / 10 : 0,
      wins,
      losses,
      pushes,
    };
  };
  const nflSummaryRow = (betType: string, rows: SheetRow[], days?: number) => {
    const totals = nflRecordTotals(rows, days);
    return {
      betType,
      status: totals.wins > totals.losses ? "WINNING" : totals.losses > totals.wins ? "LOSING" : "EVEN",
      ...totals,
    };
  };
  const exactRecordTypeForRow = (row: SheetRow) => {
    const market = textKey(row["Bet Type"] || row.Market);
    if (market.includes("spread") || market.includes("total")) return gameTrackerRecordType(row);
    if (qualifiedNflPropRow(row)) return propRecordType(row);
    return "";
  };
  const recordOrder = [
    "Favorite Spread", "Underdog Spread", "Over", "Under",
    "Passing Yards Over", "Passing Yards Under",
    "Rushing Yards Over", "Rushing Yards Under",
    "Receiving Yards Over", "Receiving Yards Under",
    "Receptions Over", "Receptions Under",
    "Pass Attempts Over", "Pass Attempts Under",
    "Pass Completions Over", "Pass Completions Under",
    "Rush Attempts Over", "Rush Attempts Under",
    "Passing TDs Over", "Passing TDs Under",
    "Rushing TDs Over", "Rushing TDs Under",
    "Receiving TDs Over", "Receiving TDs Under",
  ];
  const nflRecordTypeSort = (left: string, right: string) => {
    const gradeRank = (value: string) =>
      value.startsWith("Strong ") ? 0 :
      value.startsWith("Regular ") ? 1 :
      value.startsWith("Lean ") ? 2 :
      value.startsWith("A ") ? 3 :
      value.startsWith("B ") ? 4 : 5;
    const leftGrade = gradeRank(left);
    const rightGrade = gradeRank(right);
    if (leftGrade !== rightGrade) return leftGrade - rightGrade;
    const strip = (value: string) => value.replace(/^(?:Strong|Regular|Lean|A|B)\s+/, "");
    const leftRank = recordOrder.indexOf(strip(left));
    const rightRank = recordOrder.indexOf(strip(right));
    if (leftRank !== rightRank) return (leftRank < 0 ? 999 : leftRank) - (rightRank < 0 ? 999 : rightRank);
    return left.localeCompare(right);
  };
  const exactRecordTypes = [...new Set(combinedModelTracker.map(exactRecordTypeForRow).filter(Boolean))].sort(nflRecordTypeSort);
  const nflRecordSummary = exactRecordTypes.map((betType) =>
    nflSummaryRow(betType, combinedModelTracker.filter((row) => exactRecordTypeForRow(row) === betType)),
  );
  const nflLast7RecordSummary = exactRecordTypes.map((betType) =>
    nflSummaryRow(betType, combinedModelTracker.filter((row) => exactRecordTypeForRow(row) === betType), 7),
  );
  const nflOverallModelRecord = nflRecordTotals(combinedModelTracker);
  const nflLast7ModelRecord = nflRecordTotals(combinedModelTracker, 7);
  const nflPendingModelPlays = combinedModelTracker.filter((row) => !resultCode(row.Result || row.Status)).length;

  const coreGameModelPlays = (Array.isArray(core.bestPlays) ? core.bestPlays : [])
    .filter((play: any) => !textKey(play.role || "").includes("player prop"));
  const gameModelPlays = annotateGameModelPlays(coreGameModelPlays, tracker, splits, today);
  const propModelPlays = await buildNflPropModelPlays(propRows, propTracker, slate, today);
  const bestPlays = [...gameModelPlays, ...propModelPlays];

  const todayTrendPlays = (Array.isArray(core.trendPlays) ? core.trendPlays : [])
    .filter((play: any) => isoDate(play.date || today) === today);
  const modelPicks = bestPlays.map(modelPlayEzpzPick).filter(Boolean) as NflEzpzPick[];
  const scoredTrendPlays = scoreNflTrendBoard(todayTrendPlays, nflTrendModel);
  // NFL Trend V2 remains research-only. Public Fade and Strong RLM are
  // converted into official Trend EZPZ Picks in footballPublicDataHistory.ts.
  const trendPicks: NflEzpzPick[] = [];
  const aiPicks = dedupeEzpzPicks(modelPicks);

  const trendRule = nflTrendModel.model
    ? `Trend gate = NFL V2 predicted win probability − market-implied probability ≥ +${nflTrendModel.threshold.toFixed(1)}%.`
    : `NFL Trend V2 is ${nflTrendModel.status || "COLLECTING"}; no Trend EZPZ pick can qualify until an active NFL regression is promoted.${nflTrendModel.reason ? ` ${nflTrendModel.reason}` : ""}`;
  const ruleMessage = aiPicks.length
    ? `NFL EZPZ Picks live: yardage props qualify directly at Strong or Regular; Lean is tracked but excluded. Non-yardage Model Plays keep the existing HOT Last-7 + -150 rule. ${trendRule} Net ROI is not used.`
    : `No NFL EZPZ Picks qualify right now. Yardage props require Strong or Regular; Lean is tracked but excluded. Non-yardage Model Plays keep the existing HOT Last-7 + -150 rule. ${trendRule} Net ROI is not used.`;

  return {
    ...core,
    bestPlays,
    betTrackerRows: combinedModelTracker,
    tiles: {
      ...(core.tiles || {}),
      last7Days: nflLast7ModelRecord,
      overallGreen: nflOverallModelRecord,
      handpickedLast7: nflLast7ModelRecord,
      handpickedOverall: nflOverallModelRecord,
      pendingGreen: nflPendingModelPlays,
      bestPlaysToday: bestPlays.length,
    },
    recordSummary: nflRecordSummary,
    last7RecordSummary: nflLast7RecordSummary,
    handpickedRecordSummary: nflRecordSummary,
    handpickedLast7RecordSummary: nflLast7RecordSummary,
    aiPicks,
    nflTrendV2: {
      status: nflTrendModel.status,
      version: nflTrendModel.version,
      active: Boolean(nflTrendModel.model),
      threshold: nflTrendModel.threshold,
      reason: nflTrendModel.reason,
    },
    aiSelectorStatus: {
      ...(core.aiSelectorStatus || {}),
      message: ruleMessage,
      candidateCount: bestPlays.length + scoredTrendPlays.length,
      selectedCount: aiPicks.length,
      updatedAt: core.lastUpdated,
    },
  };
}
