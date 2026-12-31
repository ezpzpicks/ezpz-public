import type { ConferenceEvidence } from "./ncaamConferenceHybrid";
import type { ScoresAndOddsMarketSplit } from "./scoresAndOddsBettingSplits";
import type { TursoRow } from "./tursoStore";
import { matchesCollegeSourceId } from "./collegeSourceIdentity";
import { ncaamDivisionOneMatchup } from "./ncaamDivisionOne";
import { ncaamMatchupGrade } from "./ncaamMatchupGrades";
import { FIXTURE_REVISION, REVISION_AT } from "./ncaamFixtureIdentity";

export const NCAAM_MARKET_POLICY = "ncaam-scoresandodds-2026-11-01-v1";
export const NCAAM_MARKET_SOURCE = "ScoresAndOdds";
export const NCAAM_ASSUMED_ODDS = "-110";
export type NcaamGame = {
  conferenceEvidence?: ConferenceEvidence;
  gameId: string; date: string; tipoff: string; away: string; home: string;
  awayId: string; homeId: string; status: string; completed: boolean;
  awayScore: number | null; homeScore: number | null; neutralSite: boolean | null; venueId?: string; venueName?: string; season: number; aliases: { away: string[]; home: string[] };
};
export const ncaamDate = (now = Date.now()) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date(now));
export { ncaamTeamKey } from "./ncaamTeamKey";
import { ncaamTeamKey } from "./ncaamTeamKey";
export const ncaamRowKey = (row: TursoRow) => [row.Date, row["Game Key"], row.Market, row.Selection].join("|");
const finite = (value: unknown) => value !== "" && value != null && Number.isFinite(Number(value)) ? Number(value) : null;

export function normalizeNcaamSlate(payload: any, date: string): NcaamGame[] {
  if (!Array.isArray(payload?.events)) throw new Error("ESPN NCAAM slate is missing events.");
  const games: NcaamGame[] = [];
  for (const event of payload.events) {
    if (![2, 3].includes(Number(event?.season?.type))) continue;
    if (!Array.isArray(event.competitions) || event.competitions.length !== 1) throw new Error("Malformed NCAAM competition.");
    const competition = event.competitions[0];
    const competitors = competition.competitors || [];
    const away = competitors.find((p: any) => p.homeAway === "away");
    const home = competitors.find((p: any) => p.homeAway === "home");
    const tipoff = String(competition.date || event.date || ""), start = Date.parse(tipoff);
    if (competitors.length !== 2 || !away?.team?.id || !home?.team?.id || !Number.isFinite(start)
      || ncaamDate(start) !== date || !/^\d+$/.test(String(event.id)) || String(away.team.id) === String(home.team.id)) {
      throw new Error("NCAAM schedule identity or Eastern date is invalid.");
    }
    if (!ncaamDivisionOneMatchup(String(away.team.id), String(home.team.id), Number(event.season.year))) continue;
    const status = competition.status?.type || event.status?.type;
    if (!status?.name || !["pre", "in", "post"].includes(status.state)) throw new Error("NCAAM game status is missing.");
    const aliases = (team: any) => [team.displayName, team.shortDisplayName, team.location, team.abbreviation,
      team.slug].filter(Boolean).map(String);
    const completed = status.completed === true;
    const aScore = completed ? finite(typeof away.score === "object" ? away.score.value : away.score) : null;
    const hScore = completed ? finite(typeof home.score === "object" ? home.score.value : home.score) : null;
    if (completed && (status.name !== "STATUS_FINAL" || aScore == null || hScore == null || aScore <= 0 || hScore <= 0 || aScore === hScore)) {
      throw new Error("Invalid final NCAAM scores.");
    }
    // Unknown start times remain visible but cannot acquire market locks.
    games.push({ gameId: String(event.id), date, tipoff,
      away: String(away.team.displayName), home: String(home.team.displayName),
      awayId: String(away.team.id), homeId: String(home.team.id),
      status: competition.timeValid !== true && event.timeValid !== true ? "UNKNOWN_TIME" : status.name,
      completed, awayScore: aScore, homeScore: hScore, neutralSite: typeof competition.neutralSite === "boolean" ? competition.neutralSite : null, season: Number(event.season.year),
      venueId: String(competition.venue?.id || ""), venueName: String(competition.venue?.fullName || ""),
      aliases: { away: aliases(away.team), home: aliases(home.team) } });
  }
  if (new Set(games.map(g => g.gameId)).size !== games.length) throw new Error("Duplicate NCAAM games.");
  return games.sort((a, b) => Date.parse(a.tipoff) - Date.parse(b.tipoff));
}

export function bindNcaamSplits(splits: ScoresAndOddsMarketSplit[], games: NcaamGame[], now = Date.now()) {
  const rows: TursoRow[] = [], missing: string[] = [], errors: string[] = [];
  const matchSide = (game: NcaamGame, value: string, side: "away" | "home") =>
    matchesCollegeSourceId("NCAAM", value, side === "away" ? game.awayId : game.homeId, game.aliases[side]);
  const matchesFixture = (split: ScoresAndOddsMarketSplit, game: NcaamGame) => {
    if (split.date && split.date !== game.date) return false;
    const away = matchSide(game, split.awayTeam, "away"), home = matchSide(game, split.homeTeam, "home");
    const opposite = matchSide(game, split.awayTeam, "home") && matchSide(game, split.homeTeam, "away");
    if (!(away && home) && !(game.neutralSite === true && opposite)) return false;
    // When the source exposes a clock, require the exact Eastern scheduled
    // minute (or exact ISO instant). A missing clock is usable only if the
    // ordered team pair uniquely identifies a fixture on this slate.
    if (!split.eventTime) return true;
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(split.eventTime)) {
      return new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(game.tipoff)) === split.eventTime;
    }
    return Date.parse(split.eventTime) === Date.parse(game.tipoff);
  };
  const assignments = new Map<string, ScoresAndOddsMarketSplit[]>();
  for (const split of splits) {
    if (split.market !== "Spread" && split.market !== "Total") continue;
    const candidates = games.filter(game => matchesFixture(split, game));
    if (candidates.length !== 1) continue;
    const game = candidates[0];
    const list = assignments.get(game.gameId) || [];
    list.push(split); assignments.set(game.gameId, list);
  }
  for (const game of games.filter(g => g.status === "STATUS_SCHEDULED" && Date.parse(g.tipoff) > now)) {
    const matches = (value: string, side: "away" | "home") => matchSide(game, value, side);
    const candidates = assignments.get(game.gameId) || [];
    const selected = new Map<string, ScoresAndOddsMarketSplit>();
    let conflict = false;
    for (const split of candidates) {
      const a = matches(split.selectionTeam, "away"), h = matches(split.selectionTeam, "home");
      const side = split.market === "Total" ? split.side : a !== h ? a ? "away" : "home" : "";
      if (!side) continue;
      const key = `${split.market}|${side}`, previous = selected.get(key);
      if (previous && (previous.line !== split.line || previous.betsPct !== split.betsPct || previous.moneyPct !== split.moneyPct)) conflict = true;
      selected.set(key, split);
    }
    const quartet = [selected.get("Spread|away"), selected.get("Spread|home"), selected.get("Total|Over"), selected.get("Total|Under")];
    const label = `${game.away} @ ${game.home}`;
    if (conflict || quartet.some(s => !s || s.line == null || !Number.isFinite(s.line)
      || !Number.isFinite(s.betsPct) || !Number.isFinite(s.moneyPct) || s.betsPct < 0 || s.betsPct > 100 || s.moneyPct < 0 || s.moneyPct > 100)) {
      missing.push(label); if (candidates.length) errors.push(`${label}: incomplete or conflicting market sides`); continue;
    }
    const [a, h, over, under] = quartet as ScoresAndOddsMarketSplit[];
    if (Math.abs(a.line! + h.line!) > 0.001 || over.line! <= 0 || Math.abs(over.line! - under.line!) > 0.001
      || [[a,h],[over,under]].some(pair => Math.abs(pair[0].betsPct + pair[1].betsPct - 100) > 2 || Math.abs(pair[0].moneyPct + pair[1].moneyPct - 100) > 2)) {
      missing.push(label); errors.push(`${label}: inconsistent lines or percentages`); continue;
    }
    for (let i = 0; i < quartet.length; i++) {
      const split = quartet[i]!;
      rows.push({ Date: game.date, "Game ID": game.gameId, "Game Key": `${game.date}|ncaam|${game.gameId}`,
        "Game Time": game.tipoff, Game: label, "Away Team": game.away, "Home Team": game.home,
        "Away Team ID": game.awayId, "Home Team ID": game.homeId,
        Market: split.market, Selection: i === 0 ? game.away : i === 1 ? game.home : split.side,
        Side: split.side, Line: String(split.line), Odds: NCAAM_ASSUMED_ODDS,
        "Current Bets %": String(split.betsPct), "Current Handle %": String(split.moneyPct),
        "Public Gap %": String(split.moneyPct - split.betsPct), "Updated At": new Date(now).toISOString(),
        "Snapshot Status": "LIVE", Source: NCAAM_MARKET_SOURCE, "Source URL": split.sourceUrl,
        "Market Policy": NCAAM_MARKET_POLICY, "Odds Basis": "Assumed -110 spread/total prices" });
    }
  }
  return { rows, missing, errors };
}

import { finalCaptureInWindow } from "./pregameFinalWindow";

/** The optional early freeze protects the full hour required by totals.
 * A late verified revision can have shorter market history; after T−20
 * allow the existing spread scorer to use its own opening fallback.
 * The totals grader still independently rejects missing hourly reference.
 * The caller must still verify enrollment, paired market and exact baseline.
 */
export function ncaamMarketReferenceReady(game: TursoRow, capturedAt: number, hasHourlyTotal: boolean) {
  if (hasHourlyTotal) return true;
  const tip = Date.parse(game["Game Time"]);
  return Boolean(game[FIXTURE_REVISION]) && tip-capturedAt<=20*60_000 && finalCaptureInWindow(tip,capturedAt);
}


export function advanceNcaamMarkets(incoming: TursoRow[], previous: TursoRow[], now = Date.now(), diagnostics?: {gameKeys: Set<string>; errors: string[]}, earlyReady?:ReadonlySet<string>, revisionSeeds:ReadonlySet<string>=new Set()) {
  if (!diagnostics) return advanceNcaamMarketRows(incoming, previous, now, earlyReady,revisionSeeds);
  const latest: TursoRow[] = [], history: TursoRow[] = [], finals: TursoRow[] = [];
  for (const key of new Set([...incoming, ...previous].map(row=>row["Game Key"]))) {
    try {
      const group = incoming.filter(row=>row["Game Key"]===key);
      const old = previous.filter(row=>row["Game Key"]===key);
      // No corrupt history is reset or used to create a new receipt. Fail
      // closed for the entire quartet when any one side is malformed.
      for (const row of old) {
        if (row["Details JSON"] && !Array.isArray(JSON.parse(row["Details JSON"]).movementHistory))
          throw Error("NCAAM movement history is malformed.");
      }
      const updated = advanceNcaamMarketRows(group, old, now, earlyReady,revisionSeeds);
      latest.push(...updated.latest); history.push(...updated.history); finals.push(...updated.finals);
    } catch (error) {
      diagnostics.gameKeys.add(key);
      diagnostics.errors.push(`NCAAM market ${key}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return {latest, history, finals};
}

function advanceNcaamMarketRows(incoming: TursoRow[], previous: TursoRow[], now: number, earlyReady?:ReadonlySet<string>,revisionSeeds:ReadonlySet<string>=new Set()) {
  const prior = new Map(previous.map(row => [ncaamRowKey(row), row]));
  const latest: TursoRow[] = [], history: TursoRow[] = [], finals: TursoRow[] = [];
  for (const row of incoming) {
    const old = prior.get(ncaamRowKey(row));
    // Only a verified archived generation can supply historical movement to a
    // different fixture. Its old freeze never becomes the new quote.
    const revised=Boolean(row[FIXTURE_REVISION]);
    const seed=revised && revisionSeeds.has(row["Game Key"]) && old?.[FIXTURE_REVISION]!==row[FIXTURE_REVISION];
    if (old?.["Snapshot Status"] === "FINAL_PREGAME" && !seed) continue;
    if (revised && Date.parse(row[REVISION_AT])>now) continue;
    const lead = (Date.parse(row["Game Time"]) - now) / 60_000;
    if (lead < 10) continue; // Never manufacture a missed final lock from late/in-game data.
    const finalReady=earlyReady?.has(row["Game Key"]) && finalCaptureInWindow(Date.parse(row["Game Time"]),now);
    const status = (revised ? finalReady : lead <= 20 || finalReady) ? "FINAL_PREGAME" : "LIVE";
    let points: any[] = [];
    if (old?.["Details JSON"]) {
      const parsed = JSON.parse(old["Details JSON"]);
      if (!Array.isArray(parsed.movementHistory)) throw new Error("NCAAM movement history is malformed.");
      points = parsed.movementHistory;
    }
    const point = { snapshotTime: new Date(now).toISOString(), line: Number(row.Line), odds: NCAAM_ASSUMED_ODDS,
      betsPct: Number(row["Current Bets %"]), moneyPct: Number(row["Current Handle %"]) };
    const last = points.at(-1);
    const changed = !last || ["line","betsPct","moneyPct"].some(k => last[k] !== (point as any)[k]);
    if (changed || status === "FINAL_PREGAME") points = [...points, point];
    const next = { ...row, "Opening Line": old?.["Opening Line"] ?? row.Line,
      "Opening Odds": NCAAM_ASSUMED_ODDS, "Opening Bets %": old?.["Opening Bets %"] ?? row["Current Bets %"],
      "Opening Handle %": old?.["Opening Handle %"] ?? row["Current Handle %"],
      "First Tracked At": old?.["First Tracked At"] || point.snapshotTime,
      "Bets Change %": String(Number(row["Current Bets %"]) - Number(old?.["Opening Bets %"] ?? row["Current Bets %"])),
      "Handle Change %": String(Number(row["Current Handle %"]) - Number(old?.["Opening Handle %"] ?? row["Current Handle %"])),
      "Snapshot Status": status, "Frozen At": status === "FINAL_PREGAME" ? point.snapshotTime : "",
      "Details JSON": JSON.stringify({ movementHistory: points, policy: NCAAM_MARKET_POLICY }) };
    latest.push(next);
    if (changed || status === "FINAL_PREGAME") history.push({ ...next, "Snapshot Time ET": point.snapshotTime,
      "Bets %": row["Current Bets %"], "Handle %": row["Current Handle %"] });
    if (status === "FINAL_PREGAME") finals.push({ ...next, "Snapshot Time ET": point.snapshotTime });
  }
  return { latest, history, finals };
}

export function settleNcaamForecast(selected: any, game: any, gameId: string, lockedAt: string) {
  const pending = { spreadResult: "PENDING", totalResult: "PENDING" };
  if (!game?.completed || game.status !== "STATUS_FINAL") return pending;
  if (finite(game.away?.score) == null || finite(game.home?.score) == null || Number(game.away.score) <= 0 || Number(game.home.score) <= 0 || Number(game.away.score) === Number(game.home.score)
    || ![lockedAt, game.tipoff, game.source?.observed_at].every(value => Number.isFinite(Date.parse(value)))
    || game.game_id !== gameId || game.away?.name !== selected.away_team || game.home?.name !== selected.home_team
    || Date.parse(lockedAt) >= Date.parse(game.tipoff) || Date.parse(game.source?.observed_at) <= Date.parse(game.tipoff)) {
    return { spreadResult: "EXCLUDED", totalResult: "EXCLUDED" };
  }
  const grade = (edge: number | null, actual: number) => edge == null ? "NO LINE" : edge === 0 ? "PASS"
    : Math.abs(actual) < 1e-9 ? "PUSH" : edge * actual > 0 ? "WIN" : "LOSS";
  const margin = Number(game.home.score)-Number(game.away.score), total = Number(game.home.score)+Number(game.away.score);
  const numericTotalResult = grade(selected.numeric_total_edge ?? selected.total_edge ?? null, total - Number(selected.market?.total || 0));
  const matchup = ncaamMatchupGrade(selected);
  return { spreadResult: grade(selected.home_spread_edge ?? null, margin + Number(selected.market?.home_spread || 0)),
    totalResult: matchup ? matchup.side ? grade(matchup.side === "Over" ? 1 : -1, total - matchup.line) : "PASS" : numericTotalResult,
    ...(matchup ? { numeric_totalResult: numericTotalResult } : {}) };
}
