import type { TursoRow as Row } from "./tursoStore";

/** A revision identifies the exact authoritative schedule, not a new model. */
export const FIXTURE_REVISION = "Fixture Revision";
export const REVISION_AT = "Fixture Revision At";
export const SCHEDULE_OBSERVED = "Schedule Observed At";
export const VENUE_ID = "Venue ID";
export const scheduleIdentityFields = ["Date","Game Key","Game ID","Away Team ID","Home Team ID","Away Team","Home Team","Season","Source"] as const;
export function sameNcaamFixtureIdentity(a:Row,b:Row) {
  return scheduleIdentityFields.every(k=>Boolean(a[k]) && a[k]===b[k]);
}
export function ncaamFixtureChanged(a:Row,b:Row) {
  return Date.parse(a["Game Time"])!==Date.parse(b["Game Time"]) ||
    (!!a["Neutral Site"] && !!b["Neutral Site"] && a["Neutral Site"]!==b["Neutral Site"]) ||
    (!!a[VENUE_ID] && !!b[VENUE_ID] && a[VENUE_ID]!==b[VENUE_ID]);
}
export function fixtureForecastMatches(g:Row,f:Record<string,any>) {
  if (!g[FIXTURE_REVISION]) return true;
  return Boolean(g[VENUE_ID] && ["true","false"].includes(g["Neutral Site"]) &&
    f.fixture_revision===g[FIXTURE_REVISION] && f.fixture_venue_id===g[VENUE_ID] &&
    Date.parse(f.tipoff)===Date.parse(g["Game Time"]) &&
    f.neutral_site===(g["Neutral Site"]==="true") &&
    f.home_id===g["Home Team ID"] && f.away_id===g["Away Team ID"] &&
    Date.parse(f.schedule_observed_at)>=Date.parse(g[REVISION_AT]) &&
    Date.parse(f.schedule_observed_at)<=Date.parse(f.lockedAt));
}
export function fixtureMarketMatches(g:Row,r:Row) {
  if (!g[FIXTURE_REVISION]) return !r[FIXTURE_REVISION];
  return r[FIXTURE_REVISION]===g[FIXTURE_REVISION] &&
    r[REVISION_AT]===g[REVISION_AT] &&
    Date.parse(r["Updated At"])>=Date.parse(g[REVISION_AT]);
}
