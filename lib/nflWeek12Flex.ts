// NFL Nov. 17, 2026 Week 12 flex notice: https://www.nfl.com/news/week-12-schedule-change
// Two sources of game identity are accepted, not a team-only time override.
const DATE = "2026-11-29";
const FIXTURES = [
  { native: "2026_12_TEN_JAX", espn: "401873090", away: "TEN", home: "JAX",
    previous: "2026-11-29T21:05:00Z", current: "2026-11-29T18:00:00Z" },
  { native: "2026_12_NE_LAC", espn: "401873093", away: "NE", home: "LAC",
    previous: "2026-11-30T01:20:00Z", current: "2026-11-29T21:05:00Z" },
  { native: "2026_12_LV_CLE", espn: "401873086", away: "LV", home: "CLE",
    previous: "2026-11-29T18:00:00Z", current: "2026-11-30T01:20:00Z" },
];

export function verifiedNflWeek12FlexClock(
  id: string, date: string, away: string, home: string, storedClock: string,
  teamCode: (team: string) => string, wallClockIso: (date: string, clock: string) => string,
): string | undefined {
  if (date !== DATE) return;
  const fixture = FIXTURES.find(f => f.native === id || f.espn === id);
  if (!fixture || teamCode(away) !== fixture.away || teamCode(home) !== fixture.home) return;
  const isIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(storedClock);
  // Native nflverse schedule rows can instead contain a plain ET wall clock.
  const isWall = /^(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*(?:AM|PM))?(?:\s+(?:ET|EST|EDT))?$/i.test(storedClock);
  if (!isIso && !isWall) return;
  const stored = Date.parse(isIso ? storedClock : wallClockIso(date, storedClock));
  if (stored !== Date.parse(fixture.previous) && stored !== Date.parse(fixture.current)) return;
  return fixture.current;
}
