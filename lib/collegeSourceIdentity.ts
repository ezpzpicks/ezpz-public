import * as identity from "../data/collegeSourceIdentity.json";

type Sport = "NCAAM" | "NCAAF";
type School = { name: string; aliases: string[]; scoresAndOdds: string[]; covers: string[] };
const schools: Record<Sport, Record<string, School>> = identity;

// Exact canonical forms, never substring/edit-distance guesses.  Full names,
// abbreviations and historical source labels are approved by school ID.
export const collegeSourceKey = (value: unknown) => String(value ?? "").normalize("NFKD")
  .replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ")
  .replace(/\b(?:saint|state)\b/g, "st").replace(/[^a-z0-9]/g, "");

function indexes(sport: Sport) {
  const result = new Map<string, Set<string>>();
  for (const [id, school] of Object.entries(schools[sport])) {
    for (const name of [school.name, ...school.aliases, ...school.scoresAndOdds, ...school.covers]) {
      const key = collegeSourceKey(name);
      if (!key) continue;
      const ids = result.get(key) || new Set<string>();
      ids.add(id); result.set(key, ids);
    }
  }
  return result;
}
const bySport = { NCAAM: indexes("NCAAM"), NCAAF: indexes("NCAAF") };

// A football refresh touches repeated school names while reconciling season
// history. Bounded memoization avoids re-normalizing those exact labels.
const memo = { NCAAM: new Map<string, string | null>(), NCAAF: new Map<string, string | null>() };
export function collegeSourceId(sport: Sport, value: unknown): string | null {
  const raw = String(value ?? ""), cache = memo[sport];
  if (cache.has(raw)) return cache.get(raw)!;
  const ids = bySport[sport].get(collegeSourceKey(raw));
  const id = ids?.size === 1 ? [...ids][0] : null;
  if (raw.length <= 200 && cache.size < 4096) cache.set(raw, id);
  return id;
}
export function collegeAliasesForId(sport: Sport, id: string): string[] {
  const school = schools[sport][id];
  return school ? [...school.aliases] : [];
}
export function collegeSourceName(sport: Sport, value: unknown): string | null {
  const id = collegeSourceId(sport, value);
  return id ? schools[sport][id].name : null;
}
/** A newly observed official ESPN alias can be used for its exact ID only
 * when it doesn't conflict with another known school. Never use fuzzy names. */
export function matchesCollegeSourceId(sport: Sport, value: unknown, id: string, officialAliases: string[] = []) {
  const key = collegeSourceKey(value);
  if (!key || !schools[sport][id]) return false;
  const known = bySport[sport].get(key);
  if (known) return known.size === 1 && known.has(id);
  return officialAliases.some(alias => collegeSourceKey(alias) === key);
}
