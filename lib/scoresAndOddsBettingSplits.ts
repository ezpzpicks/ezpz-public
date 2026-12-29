export type ScoresAndOddsSport = "MLB" | "NFL" | "NCAAF" | "NCAAB" | "NBA" | "NHL";

export type ScoresAndOddsMarketSplit = {
  date: string;
  eventTime: string;
  game: string;
  awayTeam: string;
  homeTeam: string;
  market: "Moneyline" | "Spread" | "Run Line" | "Total";
  selection: string;
  selectionTeam: string;
  side: "Over" | "Under" | "";
  line: number | null;
  odds: string;
  moneyPct: number;
  betsPct: number;
  sourceUrl: string;
  // 1-based occurrence of this same-team matchup on the source page.
  // ScoresAndOdds omits MLB event times, so this preserves doubleheaders until
  // the MLB route can bind each occurrence to the scheduled slate instance.
  sourceGameOccurrence?: number;
};

export const SCORES_AND_ODDS_SOURCE = "ScoresAndOdds";
export const SCORES_AND_ODDS_BASE_URL = "https://www.scoresandodds.com";

export type ScoresAndOddsMarketCoverage = {
  ok: boolean;
  expectedGames: number;
  receivedGames: number;
  missingGames: string[];
  incompleteGames: string[];
};

export function assessScoresAndOddsMarketCoverage<T>(
  expected: Map<string, string>,
  rows: T[],
  gameKey: (row: T) => string,
  market: (row: T) => "Spread" | "Total",
  sideKey: (row: T) => string,
  requiredMarkets: readonly ("Spread" | "Total")[] = [],
): ScoresAndOddsMarketCoverage {
  const received = new Map<string, { spread: Set<string>; total: Set<string> }>();
  for (const row of rows) {
    const key = gameKey(row);
    const side = sideKey(row);
    if (!key || !side) continue;
    const state = received.get(key) || { spread: new Set<string>(), total: new Set<string>() };
    if (market(row) === "Spread") state.spread.add(side);
    else state.total.add(side);
    received.set(key, state);
  }

  const missingGames: string[] = [];
  const incompleteGames: string[] = [];
  for (const [key, label] of expected) {
    const state = received.get(key);
    if (!state) {
      missingGames.push(label);
      continue;
    }
    const spreadPublished = state.spread.size > 0;
    const totalPublished = state.total.size > 0;
    const spreadIncomplete = (spreadPublished || requiredMarkets.includes("Spread")) && state.spread.size < 2;
    const totalIncomplete = (totalPublished || requiredMarkets.includes("Total")) && state.total.size < 2;
    if ((!spreadPublished && !totalPublished) || spreadIncomplete || totalIncomplete) {
      incompleteGames.push(
        `${label} (${state.spread.size}/2 spread sides, ${state.total.size}/2 total sides)`,
      );
    }
  }

  return {
    ok: expected.size > 0 && missingGames.length === 0 && incompleteGames.length === 0,
    expectedGames: expected.size,
    receivedGames: received.size,
    missingGames,
    incompleteGames,
  };
}

// Football consensus publishes two opposing sides per market. A broken or
// conflicting market must never turn a single side into a fresh observation.
// Identical duplicate rows are harmless, but conflicting duplicates and
// mismatched lines/shares are rejected for that fixture/market only.
export function selectCoherentNflMarkets<T extends {
  market: "Spread" | "Total";
  line: number | null;
  odds: string;
  betsPct: number;
  moneyPct: number;
}>(
  rows: T[],
  gameKey: (row: T) => string,
  sideKey: (row: T) => string,
  validSide: (row: T) => boolean,
) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = gameKey(row);
    if (!key) continue;
    const group = key + "|" + row.market;
    groups.set(group, [...(groups.get(group) || []), row]);
  }
  const accepted: T[] = [];
  const rejected: Array<{ key: string; market: "Spread" | "Total" }> = [];
  const state = (row: T) => JSON.stringify([row.line, row.odds, row.betsPct, row.moneyPct]);
  const share = (value: number) => Number.isFinite(value) && value >= 0 && value <= 100;
  for (const group of groups.values()) {
    const unique = new Map<string, T>();
    let valid = true;
    for (const row of group) {
      const side = sideKey(row);
      const prior = unique.get(side);
      if (!side || !validSide(row) || row.line == null || !Number.isFinite(row.line) ||
          !share(row.betsPct) || !share(row.moneyPct) || (prior && state(prior) !== state(row))) valid = false;
      unique.set(side, row);
    }
    const [left, right] = [...unique.values()];
    if (valid && unique.size === 2 && left.line != null && right.line != null &&
        (left.market === "Spread" ? Math.abs(left.line + right.line) : Math.abs(left.line - right.line)) < 1e-6 &&
        Math.abs(left.betsPct + right.betsPct - 100) <= 1.1 &&
        Math.abs(left.moneyPct + right.moneyPct - 100) <= 1.1) {
      accepted.push(left, right);
    } else {
      rejected.push({ key: gameKey(group[0]), market: group[0].market });
    }
  }
  return { accepted, rejected };
}

const SPORT_SLUG: Record<ScoresAndOddsSport, string> = {
  MLB: "mlb",
  NFL: "nfl",
  NCAAF: "ncaaf",
  NCAAB: "ncaab",
  NBA: "nba",
  NHL: "nhl",
};

const EMPTY = "__SAO_EMPTY__";
const ALT = "__SAO_ALT__";

type ConsensusRequest = { date?: string; week?: string };

export function scoresAndOddsConsensusUrl(sport: ScoresAndOddsSport, request: ConsensusRequest = {}) {
  const base = `${SCORES_AND_ODDS_BASE_URL}/${SPORT_SLUG[sport]}/consensus-picks`;
  if ((sport === "NBA" || sport === "NCAAB") && request.date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(request.date)) throw new Error("Invalid basketball consensus date.");
    return `${base}?date=${request.date}`;
  }
  if (sport === "NCAAF" && request.week) {
    if (!/^20\d{2}-reg-\d{1,2}$/.test(request.week)) throw new Error("Invalid NCAAF consensus week.");
    return `${base}?week=${request.week}`;
  }
  return base;
}

// The default source page can remain on the previous slate during overnight
// rollover. Select the same Sunday-Saturday college week used by our board.
export function scoresAndOddsNcaafWeek(date: string) {
  const year = Number(date.slice(0, 4)), stamp = Date.parse(`${date}T12:00:00Z`);
  const first = new Date(Date.UTC(year, 8, 1, 12));
  const firstSaturday = first.getTime() + ((6 - first.getUTCDay() + 7) % 7) * 86_400_000;
  const week = Math.floor((stamp - (firstSaturday - 6 * 86_400_000)) / (7 * 86_400_000)) + 1;
  return Number.isFinite(week) && week >= 0 && week <= 16 ? `${year}-reg-${week}` : undefined;
}

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function stripTagsToTokens(rawHtml: string) {
  const withAltMarkers = String(rawHtml || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<img\b[^>]*\balt\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/gi, (_match, doubleQuoted, singleQuoted) => {
      const alt = decodeHtmlEntities(String(doubleQuoted || singleQuoted || "")).trim();
      return alt ? `\n${ALT}${alt}\n` : "\n";
    })
    // ScoresAndOdds renders suppressed tiny shares as a non-breaking-space cell.
    // Preserve that empty cell so 91% / blank can be reconstructed as 91% / 9%.
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ` ${EMPTY} `)
    .replace(/<[^>]+>/g, "\n");

  return decodeHtmlEntities(withAltMarkers)
    .split(/\r?\n/)
    .map((item) => item.replace(/[\t\r]+/g, " ").replace(/ {2,}/g, " ").trim())
    .filter(Boolean);
}

function cleanAltToken(value: string) {
  return value.startsWith(ALT) ? value.slice(ALT.length).trim() : "";
}

function isNoiseTeamToken(value: string) {
  const text = value.trim();
  if (!text) return true;
  const key = text.toLowerCase();
  return (
    key.includes("sportsbook") ||
    key.includes("scoresandodds") ||
    key.includes("scores and odds") ||
    key.includes("logo") ||
    key === "arrow" ||
    key === "chevron"
  );
}

function teamsBeforeAnchor(tokens: string[], anchor: number) {
  const alts: string[] = [];
  for (let index = Math.max(0, anchor - 20); index < anchor; index += 1) {
    const alt = cleanAltToken(tokens[index] || "");
    if (!alt || isNoiseTeamToken(alt)) continue;
    if (!alts.length || alts[alts.length - 1] !== alt) alts.push(alt);
  }
  if (alts.length >= 2) return [alts[alts.length - 2], alts[alts.length - 1]] as const;

  const candidates: string[] = [];
  for (let index = Math.max(0, anchor - 10); index < anchor; index += 1) {
    const raw = String(tokens[index] || "").trim();
    if (
      !raw ||
      raw.includes("%") ||
      /best\s+(?:away|home|over|under)/i.test(raw) ||
      /odds/i.test(raw) ||
      /[<>›]/.test(raw) ||
      /\d/.test(raw) ||
      raw.startsWith(ALT) ||
      raw.includes(EMPTY)
    ) continue;
    if (!candidates.length || candidates[candidates.length - 1] !== raw) candidates.push(raw);
  }
  return candidates.length >= 2
    ? [candidates[candidates.length - 2], candidates[candidates.length - 1]] as const
    : ["", ""] as const;
}

function percentSlotsAroundAnchor(tokens: string[], anchor: number) {
  const slots: Array<number | null> = [];
  for (let index = anchor; index < Math.min(tokens.length, anchor + 16); index += 1) {
    const raw = String(tokens[index] || "");
    const beforeMoneyLabel = raw.split(/%\s*of\s*Money/i)[0] || "";
    const matches = beforeMoneyLabel.match(new RegExp(`${EMPTY}|\\d{1,3}(?:\\.\\d+)?%`, "g")) || [];
    for (const match of matches) {
      if (match === EMPTY) slots.push(null);
      else {
        const parsed = Number(match.replace("%", ""));
        if (Number.isFinite(parsed)) slots.push(Math.max(0, Math.min(100, parsed)));
      }
    }
    if (/%\s*of\s*Money/i.test(raw)) break;
  }

  // Nested markup can occasionally repeat the same blank marker. The actual
  // consensus grid always represents exactly four cells: away/over bets,
  // home/under bets, away/over money, home/under money.
  while (slots.length > 4 && slots[0] == null && slots[1] == null) slots.shift();
  while (slots.length > 4 && slots[slots.length - 1] == null && slots[slots.length - 2] == null) slots.pop();
  return slots.slice(0, 4);
}

function approximatelyHundred(left: number, right: number) {
  return Math.abs(left + right - 100) <= 1.1;
}

function fillPair(left: number | null, right: number | null): [number, number] | null {
  if (left != null && right != null) {
    if (!approximatelyHundred(left, right)) return null;
    return [left, right];
  }
  if (left != null) return [left, Math.max(0, Math.min(100, 100 - left))];
  if (right != null) return [Math.max(0, Math.min(100, 100 - right)), right];
  return null;
}

function resolvePercentages(rawSlots: Array<number | null>) {
  if (rawSlots.length === 4) {
    const bets = fillPair(rawSlots[0], rawSlots[1]);
    const money = fillPair(rawSlots[2], rawSlots[3]);
    if (bets && money) return { bets, money };
  }

  const numeric = rawSlots.filter((value): value is number => value != null);
  if (numeric.length === 4) {
    const bets = fillPair(numeric[0], numeric[1]);
    const money = fillPair(numeric[2], numeric[3]);
    if (bets && money) return { bets, money };
  }

  // Fallback for HTML renderers that discard the explicit blank cell. A
  // three-number row is recoverable when one adjacent pair already sums to 100;
  // assign the lone high/low value to the side whose ticket share is closest.
  if (numeric.length === 3 && approximatelyHundred(numeric[0], numeric[1])) {
    const bets: [number, number] = [numeric[0], numeric[1]];
    const visibleMoney = numeric[2];
    const leftDistance = Math.abs(bets[0] - visibleMoney);
    const rightDistance = Math.abs(bets[1] - visibleMoney);
    const money: [number, number] = leftDistance <= rightDistance
      ? [visibleMoney, 100 - visibleMoney]
      : [100 - visibleMoney, visibleMoney];
    return { bets, money };
  }
  if (numeric.length === 3 && approximatelyHundred(numeric[1], numeric[2])) {
    const money: [number, number] = [numeric[1], numeric[2]];
    const visibleBets = numeric[0];
    const leftDistance = Math.abs(money[0] - visibleBets);
    const rightDistance = Math.abs(money[1] - visibleBets);
    const bets: [number, number] = leftDistance <= rightDistance
      ? [visibleBets, 100 - visibleBets]
      : [100 - visibleBets, visibleBets];
    return { bets, money };
  }

  return null;
}

function headerAroundAnchor(tokens: string[], anchor: number) {
  const pieces: string[] = [];
  for (let index = Math.max(0, anchor - 4); index < Math.min(tokens.length, anchor + 8); index += 1) {
    const raw = String(tokens[index] || "").trim();
    if (!raw || raw.startsWith(ALT) || raw.includes(EMPTY)) continue;
    pieces.push(raw);
    if (/%\s*of\s*Money/i.test(raw)) break;
    if (/\d{1,3}(?:\.\d+)?%/.test(raw) && index > anchor + 1) {
      // Keep the percentages out of market/line parsing; they are handled above.
      break;
    }
  }
  return pieces.join(" ");
}

function marketFromHeader(header: string, sport: ScoresAndOddsSport) {
  if (/\bover\b/i.test(header) && /\bunder\b/i.test(header)) return "Total" as const;
  if (/\([+-]?\d+(?:\.\d+)?\)/.test(header)) {
    return sport === "MLB" ? "Run Line" as const : "Spread" as const;
  }
  return "Moneyline" as const;
}

function parsePairedLines(header: string, market: ScoresAndOddsMarketSplit["market"]) {
  if (market === "Total") {
    const values = [...header.matchAll(/\([ou]\s*([0-9]+(?:\.\d+)?)\)/gi)]
      .map((match) => Number(match[1]))
      .filter(Number.isFinite);
    if (values.length >= 2) return [values[0], values[1]] as const;
    if (values.length === 1) return [values[0], values[0]] as const;
    return [null, null] as const;
  }

  if (market === "Spread" || market === "Run Line") {
    const values = [...header.matchAll(/\(([+-]?\d+(?:\.\d+)?)\)/g)]
      .map((match) => Number(match[1]))
      .filter(Number.isFinite);
    if (values.length >= 2) return [values[0], values[1]] as const;
    if (values.length === 1) return [values[0], -values[0]] as const;
  }
  return [null, null] as const;
}

function americanOddsFromText(value: string) {
  const normalized = String(value || "").replace(/[−–—]/g, "-");
  if (/\beven\b/i.test(normalized)) return "+100";
  const matches = normalized.match(/[+-]\d{3,4}\b/g);
  return matches?.length ? matches[matches.length - 1] : "";
}

function findBestOdds(tokens: string[], anchor: number, label: RegExp, expectedLine: number | null) {
  const stop = Math.min(tokens.length, anchor + 28);
  for (let index = anchor; index < stop; index += 1) {
    const raw = String(tokens[index] || "");
    if (index > anchor && /%\s*of\s*Bets/i.test(raw)) break;
    if (!label.test(raw)) continue;
    const quote: string[] = [];
    for (let probe = index + 1; probe < Math.min(stop, index + 7); probe += 1) {
      const token = tokens[probe] || "";
      if (/best\s+(?:away|home|over|under)|%\s*of\s*Bets/i.test(token)) break;
      quote.push(token);
      const odds = americanOddsFromText(token);
      if (!odds) continue;
      if (expectedLine != null) {
        // The consensus line and the advertised best offer can differ. A price
        // for Under 7.5 must never be published as the price for Under 7.
        const lineText = quote.join(" ").replace(/\beven\b|[+-]\d{3,4}\b/gi, "");
        const lineMatch = lineText.match(/(?:[ou]\s*)?([+-]?\d+(?:\.\d+)?)/i);
        if (!lineMatch || Math.abs(Number(lineMatch[1]) - expectedLine) > 0.001) return "";
      }
      return odds;
    }
  }
  return "";
}

function cleanSelectionTeam(value: string) {
  return String(value || "")
    .replace(/\s*\([+-]?\d+(?:\.\d+)?\)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function descriptorSelections(tokens: string[], anchor: number) {
  const anchorText = String(tokens[anchor] || "");
  const split = anchorText.split(/%\s*of\s*Bets/i);
  let left = String(split[0] || "").trim();
  let right = String(split[1] || "").replace(/\d{1,3}(?:\.\d+)?%.*$/, "").trim();

  if (!left) {
    for (let index = anchor - 1; index >= Math.max(0, anchor - 4); index -= 1) {
      const raw = String(tokens[index] || "").trim();
      if (!raw || raw.startsWith(ALT) || raw.includes(EMPTY)) continue;
      left = raw;
      break;
    }
  }

  if (!right) {
    for (let index = anchor + 1; index < Math.min(tokens.length, anchor + 5); index += 1) {
      const raw = String(tokens[index] || "").trim();
      if (!raw || raw.startsWith(ALT) || raw.includes(EMPTY) || /^\d{1,3}(?:\.\d+)?%$/.test(raw)) continue;
      if (/%\s*of\s*Money/i.test(raw)) break;
      right = raw.replace(/\d{1,3}(?:\.\d+)?%.*$/, "").trim();
      if (right) break;
    }
  }
  return { left, right };
}

function ncaafScheduleFromInstant(instant: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    eventTime: `${get("hour")}:${get("minute")}`,
  };
}

function ncaafSourceScheduleNearAnchor(
  tokens: string[],
  anchor: number,
  pageDate: string,
) {
  const pageYear = Number(String(pageDate || "").slice(0, 4)) || new Date().getUTCFullYear();
  const pageStamp = Date.parse(`${pageDate || `${pageYear}-07-01`}T12:00:00Z`);
  for (let index = anchor - 1; index >= Math.max(0, anchor - 24); index -= 1) {
    const raw = String(tokens[index] || "").trim();
    const match = raw.match(/\b(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})\s*(AM|PM)\b/i);
    if (!match) continue;

    const month = Number(match[1]);
    const day = Number(match[2]);
    let hour = Number(match[3]) % 12;
    if (match[5].toUpperCase() === "PM") hour += 12;
    const minute = Number(match[4]);
    if (![month, day, hour, minute].every(Number.isFinite)) continue;

    const candidateYears = [pageYear - 1, pageYear, pageYear + 1];
    const year = candidateYears.sort((left, right) => {
      const leftStamp = Date.UTC(left, month - 1, day, hour, minute);
      const rightStamp = Date.UTC(right, month - 1, day, hour, minute);
      return Math.abs(leftStamp - pageStamp) - Math.abs(rightStamp - pageStamp);
    })[0];

    // ScoresAndOdds' server-rendered timestamp is UTC even though the browser
    // renders the user's local clock. Normalize that instant to Eastern once,
    // then persist the ET date/time as the sole NCAAF lock clock.
    const instant = new Date(Date.UTC(year, month - 1, day, hour, minute));
    const { date, eventTime } = ncaafScheduleFromInstant(instant);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(eventTime)) {
      return { date, eventTime };
    }
  }
  return { date: "", eventTime: "" };
}

function ncaafScheduleKey(awayTeam: string, homeTeam: string) {
  return `${awayTeam.trim().toLowerCase()}|${homeTeam.trim().toLowerCase()}`;
}

function ncaafSourceSchedules(rawHtml: string, pageDate: string) {
  const schedules = new Map<string, { date: string; eventTime: string }>();
  // Read the kickoff before stripping tags: the source's localtime span can
  // be empty until browser JavaScript renders its ISO data-value. Scope each
  // timestamp to its own event header so no adjacent game can lend its clock.
  const headers = rawHtml.matchAll(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bevent-header\b[^"']*["'][^>]*>([\s\S]*?)(?=<div\b[^>]*\bclass\s*=\s*["'][^"']*\b(?:module-body|event-header)\b)/gi);
  for (const [, header] of headers) {
    const tokens = stripTagsToTokens(header);
    const teams = tokens.map(cleanAltToken).filter((team) => team && !isNoiseTeamToken(team));
    if (teams.length !== 2) continue;
    let schedule = ncaafSourceScheduleNearAnchor(tokens, tokens.length, pageDate);
    for (const [tag] of header.matchAll(/<span\b[^>]*>/gi)) {
      if (!/\bdata-role\s*=\s*["']localtime["']/i.test(tag)) continue;
      const value = tag.match(/\bdata-value\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const raw = decodeHtmlEntities(value?.[1] || value?.[2] || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) continue;
      const instant = new Date(raw);
      if (!Number.isFinite(instant.getTime())) continue;
      schedule = ncaafScheduleFromInstant(instant);
      break;
    }
    schedules.set(ncaafScheduleKey(teams[0], teams[1]), schedule);
  }
  return schedules;
}

function dateFromPage(rawHtml: string) {
  const monthNames = "January|February|March|April|May|June|July|August|September|October|November|December";
  const match = decodeHtmlEntities(rawHtml).match(
    new RegExp(`\\b(${monthNames})\\s+(\\d{1,2})(?:st|nd|rd|th)?,\\s+(20\\d{2})\\b`, "i"),
  );
  if (!match) return "";
  const month = [
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
  ].indexOf(match[1].toLowerCase()) + 1;
  return `${match[3]}-${String(month).padStart(2, "0")}-${String(Number(match[2])).padStart(2, "0")}`;
}

export function parseScoresAndOddsConsensus(
  rawHtml: string,
  sport: ScoresAndOddsSport,
): ScoresAndOddsMarketSplit[] {
  const tokens = stripTagsToTokens(rawHtml);
  const sourceUrl = scoresAndOddsConsensusUrl(sport);
  const pageDate = dateFromPage(rawHtml);
  const sourceSchedules = sport === "NCAAF" || sport === "NBA" || sport === "NCAAB" ? ncaafSourceSchedules(rawHtml, pageDate) : null;
  const rows: ScoresAndOddsMarketSplit[] = [];
  const matchupOccurrenceState = new Map<
    string,
    { occurrence: number; seenMarkets: Set<ScoresAndOddsMarketSplit["market"]> }
  >();

  for (let anchor = 0; anchor < tokens.length; anchor += 1) {
    if (!/%\s*of\s*Bets/i.test(tokens[anchor] || "")) continue;

    const percentages = resolvePercentages(percentSlotsAroundAnchor(tokens, anchor));
    if (!percentages) continue;

    const [contextAway, contextHome] = teamsBeforeAnchor(tokens, anchor);
    const descriptor = descriptorSelections(tokens, anchor);
    const header = headerAroundAnchor(tokens, anchor);
    const market = marketFromHeader(header, sport);
    const sourceSchedule = sourceSchedules
      ? sourceSchedules!.get(ncaafScheduleKey(contextAway, contextHome))
        || (sourceSchedules!.size ? { date: "", eventTime: "" } : ncaafSourceScheduleNearAnchor(tokens, anchor, pageDate))
      : { date: "", eventTime: "" };
    // The NCAAF page title is today's date, not the dates of its weekly games.
    // If a kickoff is unavailable, let the caller match the canonical schedule.
    const rowDate = sourceSchedule.date || (sport === "NCAAF" ? "" : pageDate);
    const rowEventTime = sourceSchedule.eventTime;

    const awayTeam = contextAway || (market === "Total" ? "" : cleanSelectionTeam(descriptor.left));
    const homeTeam = contextHome || (market === "Total" ? "" : cleanSelectionTeam(descriptor.right));
    if (!awayTeam || !homeTeam || awayTeam === homeTeam) continue;

    let sourceGameOccurrence = 1;
    if (sport === "MLB") {
      const matchupKey = `${pageDate}|${awayTeam.toLowerCase()}|${homeTeam.toLowerCase()}`;
      let occurrenceState = matchupOccurrenceState.get(matchupKey);
      if (!occurrenceState) {
        occurrenceState = { occurrence: 1, seenMarkets: new Set() };
        matchupOccurrenceState.set(matchupKey, occurrenceState);
      } else if (occurrenceState.seenMarkets.has(market)) {
        occurrenceState = {
          occurrence: occurrenceState.occurrence + 1,
          seenMarkets: new Set(),
        };
        matchupOccurrenceState.set(matchupKey, occurrenceState);
      }
      occurrenceState.seenMarkets.add(market);
      sourceGameOccurrence = occurrenceState.occurrence;
    }

    const [leftLine, rightLine] = parsePairedLines(header, market);
    const leftOdds = findBestOdds(
      tokens,
      anchor,
      market === "Total" ? /best\s+over/i : /best\s+away\s+odds/i,
      leftLine,
    );
    const rightOdds = findBestOdds(
      tokens,
      anchor,
      market === "Total" ? /best\s+under/i : /best\s+home\s+odds/i,
      rightLine,
    );

    const leftSide = market === "Total" ? "Over" as const : "" as const;
    const rightSide = market === "Total" ? "Under" as const : "" as const;
    const leftTeam = market === "Total" ? "" : awayTeam;
    const rightTeam = market === "Total" ? "" : homeTeam;
    const leftSelection = market === "Total"
      ? `Over ${leftLine ?? ""}`.trim()
      : leftLine == null
        ? awayTeam
        : `${awayTeam} ${leftLine > 0 ? "+" : ""}${leftLine}`;
    const rightSelection = market === "Total"
      ? `Under ${rightLine ?? leftLine ?? ""}`.trim()
      : rightLine == null
        ? homeTeam
        : `${homeTeam} ${rightLine > 0 ? "+" : ""}${rightLine}`;

    rows.push({
      date: rowDate,
      eventTime: rowEventTime,
      game: `${awayTeam} @ ${homeTeam}`,
      awayTeam,
      homeTeam,
      market,
      selection: leftSelection,
      selectionTeam: leftTeam,
      side: leftSide,
      line: leftLine,
      odds: leftOdds,
      moneyPct: percentages.money[0],
      betsPct: percentages.bets[0],
      sourceUrl,
      sourceGameOccurrence,
    });
    rows.push({
      date: rowDate,
      eventTime: rowEventTime,
      game: `${awayTeam} @ ${homeTeam}`,
      awayTeam,
      homeTeam,
      market,
      selection: rightSelection,
      selectionTeam: rightTeam,
      side: rightSide,
      line: rightLine ?? leftLine,
      odds: rightOdds,
      moneyPct: percentages.money[1],
      betsPct: percentages.bets[1],
      sourceUrl,
      sourceGameOccurrence,
    });
  }

  // Preserve NFL conflicting duplicates for fixture/market validation; the
  // collector and public capture each deduplicate only identical observations.
  if (sport === "NFL") return rows;
  const deduped = new Map<string, ScoresAndOddsMarketSplit>();
  for (const row of rows) {
    const key = [
      row.game.toLowerCase(),
      String(row.sourceGameOccurrence || 1),
      row.market,
      (row.market === "Total" ? row.side : row.selectionTeam).toLowerCase(),
    ].join("|");
    deduped.set(key, row);
  }
  return [...deduped.values()];
}

export async function fetchScoresAndOddsConsensusHtml(sport: ScoresAndOddsSport, request: ConsensusRequest = {}) {
  const date = request.date || new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const url = scoresAndOddsConsensusUrl(sport, sport === "NCAAF"
    ? { ...request, week: request.week || scoresAndOddsNcaafWeek(date) } : request);
  const response = await fetch(url, {
    cache: "no-store",
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      Referer: SCORES_AND_ODDS_BASE_URL + "/",
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new Error(`ScoresAndOdds ${sport} consensus request failed: ${response.status} ${response.statusText}`);
  }
  const html = await response.text();
  if (!String(html || "").trim()) {
    throw new Error(`ScoresAndOdds ${sport} consensus page returned an empty response.`);
  }
  return { url, html };
}

export async function loadScoresAndOddsConsensus(sport: ScoresAndOddsSport, request: ConsensusRequest = {}) {
  const fetched = await fetchScoresAndOddsConsensusHtml(sport, request);
  const splits = parseScoresAndOddsConsensus(fetched.html, sport).map(row => ({ ...row, sourceUrl: fetched.url }));
  const plain = decodeHtmlEntities(fetched.html).replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ");
  if (!splits.length && !/no games scheduled|no games|no consensus/i.test(plain)) {
    throw new Error(`ScoresAndOdds ${sport} consensus page was reachable but no betting-split rows could be parsed.`);
  }
  return { ...fetched, splits };
}
