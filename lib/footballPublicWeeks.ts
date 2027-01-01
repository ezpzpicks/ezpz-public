type Game = Record<string, string>;

export function selectFootballPublicWeek(games: Game[], today: string, requestedWeek = "") {
  const dated = games.filter(row => row.Date && row.Week)
    .sort((a, b) => a.Date.localeCompare(b.Date));
  const availableWeeks = [...new Set(dated.map(row => row.Week))].sort((a, b) =>
    Number(a.match(/\d+/)?.[0] || 0) - Number(b.match(/\d+/)?.[0] || 0) || a.localeCompare(b));
  // A prior, immutable January rollover row can still coexist with the
  // repaired games on the same date. Do not let Week 0 / Preseason become
  // the default for the active slate when a real football week is available.
  const valid = (row: Game) => !/^\d{4}-0[12]-\d{2}$/.test(row.Date)
    || !/^(Week (?:[0-9]|1[0-5])|Preseason)$/i.test(row.Week);
  const activeDate = dated.find(row => row.Date >= today)?.Date;
  const activeGames = dated.filter(row => row.Date === activeDate);
  const defaultGame = activeGames.find(valid) || activeGames[0] || dated.at(-1);
  const selectedWeek = availableWeeks.includes(requestedWeek) ? requestedWeek : defaultGame?.Week || "";
  const dateKeys = [...new Set(dated.filter(row => row.Week === selectedWeek).map(row => row.Date))];
  return { availableWeeks, selectedWeek, dateKeys };
}
