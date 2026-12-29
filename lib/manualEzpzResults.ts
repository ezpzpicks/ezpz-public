import {readJournal} from "./publishingJournal";
import type {NflFinalReceipt} from "./nflManualFinalVerification";
import {readPublishedManualPicks} from "./readPublishedManualPicks";
import { standardOfficialTracking } from "./officialTracking";
import { type ManualApprovedPick } from "./manualEzpzPicks";
import { settleApprovedManualPick, manualTeamKey, type ManualFinal } from "./manualEzpzSettlement";
import { readTursoDatasetByDateKeys } from "./tursoStore";
import type { McpSport } from "./ezpzMcpPicks";
import { buildLateTrackedEzpzPicks, LATE_WORK_NFL_SCOREBOARD, readLateWorkNflScoreboard, settleLateTrackedEzpzPick } from "./lateTrackedEzpzPicks";

import verifiedNflFinals from "../data/nfl-approved-game-finals.json";

/** Use the reviewed final only for its original approval. A conflicting stored final requires review. */
export function withApprovedNflFinal(pick: ManualApprovedPick, stored: ManualFinal[], now: number, databaseFinals:NflFinalReceipt[] = []) {
  const matches = [...verifiedNflFinals,...databaseFinals].filter(r => r.pickId === pick.id);
  const receipt = matches.length===1 ? matches[0] : undefined;
  if (pick.sport !== "NFL" || !receipt) return settleApprovedManualPick(pick, stored, now);
  const scheduled=Date.parse(receipt.gameTime);
  const actual="actualGameTime" in receipt && typeof receipt.actualGameTime==="string" ? Date.parse(receipt.actualGameTime):scheduled;
  if(!Number.isFinite(scheduled) || scheduled!==Date.parse(pick.gameTime) ||
      !Number.isFinite(actual) || actual<scheduled || actual>scheduled+5*60000 ||
      Date.parse(pick.approvedAt)>=scheduled || actual>=now) return pick;
  const sameEvent = stored.filter(f => f.sport === "NFL" && f.gameId === receipt.gameId && f.completed);
  if (sameEvent.some(f => f.date !== receipt.date || ![scheduled,actual].includes(Date.parse(f.gameTime))
      || manualTeamKey(f.away.name,"NFL")!==manualTeamKey(receipt.away.name,"NFL")
      || manualTeamKey(f.home.name,"NFL")!==manualTeamKey(receipt.home.name,"NFL")
      || f.away.score !== receipt.away.score || f.home.score !== receipt.home.score)) return pick;
  const current = settleApprovedManualPick(pick, stored, now);
  if (current.result && current.result !== "PENDING") return current;
  return settleApprovedManualPick(pick, [{...receipt, sport:"NFL"}], now);
}

const scores = new Map<string, { at: number; value: Promise<ManualFinal[]> }>();
function number(value: unknown) {
  return value == null || String(value).trim() === "" ? NaN : Number(value);
}
async function savedFinals(sport: McpSport, dates: string[], now: number): Promise<ManualFinal[]> {
  const key = `${sport}|${dates.join(",")}`, previous = scores.get(key);
  if (previous && now - previous.at < 30000) return previous.value;
  const value = (async () => {
    const keys = dates.flatMap(date => { const [y, m, d] = date.split("-"); return [date, `${Number(m)}/${Number(d)}/${y}`, `${m}/${d}/${y}`]; });
    const rows = await readTursoDatasetByDateKeys(sport, "schedule", keys);
    return rows.map(row => {
      const stamp = Date.parse(row["Game Time"] || row.Time || "");
      const date = /^\d{4}-\d{2}-\d{2}$/.test(row.Date || "") ? row.Date : Number.isFinite(stamp)
        ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(stamp)) : "";
      return { sport, date, gameId: row["Game ID"] || "", gameTime: row["Game Time"] || row.Time || "",
        completed: /^(?:true|yes|1)$/i.test(row.Completed || ""), status: row.Status || "",
        away: { name: row["Away Team"] || "", score: number(row["Away Score"] ?? row["Actual Away"]) },
        home: { name: row["Home Team"] || "", score: number(row["Home Score"] ?? row["Actual Home"]) },
        observedAt: row["Result Updated"] || "", source: row.Source || "" };
    });
  })();
  if (scores.size > 30) scores.clear();
  scores.set(key, { at: now, value });
  try { return await value; } catch (error) { scores.delete(key); throw error; }
}

/** Public reads use already captured scores; they never collect games or change approval records. */
export async function readApprovedManualPickResults(sport: McpSport, date?: string, now = Date.now()): Promise<ManualApprovedPick[]> {
  const picks = (await readPublishedManualPicks(sport, date, now));
  const dates = [...new Set(picks.filter(pick => (!pick.result || pick.result === "PENDING")
    && Date.parse(pick.gameTime) < now).map(pick => pick.date))].sort();
  if (!dates.length) return picks.map(standardOfficialTracking);
  try {
    const finals: ManualFinal[] = [];
    for (let offset = 0; offset < dates.length; offset += 30)
      finals.push(...await savedFinals(sport, dates.slice(offset, offset + 30), now));
    const databaseFinals=sport==="NFL"?(await readJournal("NFL")).filter(r=>r.payload.kind==="manual-settle").map(r=>r.payload.receipt as NflFinalReceipt):[];
    return picks.map(pick => standardOfficialTracking(withApprovedNflFinal(pick, finals, now, databaseFinals)));
  } catch {
    // A results outage cannot hide an approved selection or fabricate a settlement.
    return picks.map(standardOfficialTracking);
  }
}

let lateWorkNflCache: { at: number; value: Promise<ManualFinal[]> } | undefined;
async function lateWorkNflFinals() {
  const started = Date.now();
  if (lateWorkNflCache && started - lateWorkNflCache.at < 30000) return lateWorkNflCache.value;
  const value = (async () => {
    try {
      const response = await fetch(LATE_WORK_NFL_SCOREBOARD, { headers: { Accept: "application/json" },
        cache: "no-store", redirect: "error", signal: AbortSignal.timeout(9000) });
      if (!response.ok) return [];
      const body: unknown = await response.json();
      return readLateWorkNflScoreboard(body, Date.now());
    } catch {
      return [];
    }
  })();
  lateWorkNflCache = { at: started, value };
  return value;
}

/** Website-only tracking never writes to the approval or aggregate ledgers. */
export async function readLateTrackedEzpzPickResults(sport: McpSport, date?: string, now = Date.now()) {
  const picks = buildLateTrackedEzpzPicks(sport, date, now);
  if (!picks.length) return picks;
  const saved = await savedFinals(sport, [picks[0].date], now).catch(() => [] as ManualFinal[]);
  const settled = picks.map(pick => settleLateTrackedEzpzPick(pick, saved, now));
  // Native NFL schedule IDs need not be ESPN IDs. Only use this fallback for
  // the fixed late-tracking NFL slate; don't request scores before game finals are plausible.
  if (sport !== "NFL" || now < Date.parse(picks[0].gameTime) + 2 * 60 * 60 * 1000
      || settled.every(pick => pick.result !== "PENDING")) return settled;
  const espn = await lateWorkNflFinals();
  const observedNow = Math.max(now, Date.now());
  return picks.map(pick => settleLateTrackedEzpzPick(pick, [...saved, ...espn], observedNow));
}
