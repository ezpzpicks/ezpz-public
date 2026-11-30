export type NflPropMatchup = {
  label: string; detail: string; rank: number | null; teams: number | null;
  games: number | null; sample: number | null; playerShare: number | null;
  playerSample: number | null; knownSample: number | null; totalSample: number | null;
};
export type NflPropResearch = {
  version: string; season: number; throughWeek: number; observedAt: string;
  verdict: "supports" | "mixed" | "opposes" | "neutral" | "limited" | "unpriced";
  summary: string; lineCase: string; usage: string[]; gameContext: string[]; matchups: NflPropMatchup[];
  risks: string[]; missing: string[]; method: string;
  sources: { label: string; url: string }[];
};

function finite(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value); return Number.isFinite(n) ? n : null;
}
function string(value: unknown, limit = 1600) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}
function strings(value: unknown) {
  return Array.isArray(value) ? value.slice(0, 30).map(v => string(v)).filter(Boolean) : [];
}
function sourceUrl(value: unknown) {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" && !url.username && !url.password
      && (url.hostname === "nflreadr.nflverse.com"
        || (url.hostname === "github.com" && url.pathname.startsWith("/nflverse/")))
      ? url.href : "";
  } catch { return ""; }
}

/** Old plays retain their saved reasoning; never invent a report after kickoff. */
export function parseNflPropResearch(row: Record<string, string>): NflPropResearch | null {
  const raw = row["Matchup Research"];
  if (!raw || raw.length > 100_000) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (value.version !== "nfl-prop-matchup-research-v1") return null;
    for (const [key, column] of [["player", "Player"], ["team", "Team"], ["opponent", "Opponent"], ["market", "Market"]]) {
      if (string(value[key]).toLowerCase() !== (row[column] || "").trim().toLowerCase()) return null;
    }
    const season = finite(value.season), throughWeek = finite(value.throughWeek);
    if (season == null || !Number.isInteger(season) || throughWeek == null
      || !Number.isInteger(throughWeek) || throughWeek < 0 || throughWeek > 21) return null;
    if (row.Season && season !== finite(row.Season)) return null;
    if (row.Week && throughWeek !== Number(row.Week) - 1) return null;
    const verdicts = ["supports", "mixed", "opposes", "neutral", "limited", "unpriced"];
    const verdict = verdicts.includes(value.verdict) ? value.verdict : "limited";
    const matchups: NflPropMatchup[] = Array.isArray(value.matchups) ? value.matchups.slice(0, 60).map((item: any) => ({
      label: string(item?.label, 200), detail: string(item?.detail), rank: finite(item?.rank), teams: finite(item?.teams),
      games: finite(item?.games), sample: finite(item?.sample), playerShare: finite(item?.playerShare),
      playerSample: finite(item?.playerSample), knownSample: finite(item?.knownSample), totalSample: finite(item?.totalSample),
    })).filter((item: NflPropMatchup) => item.label && item.detail) : [];
    const sources = Array.isArray(value.sources) ? value.sources.slice(0, 8).map((s: any) => ({
      label: string(s?.label, 150), url: sourceUrl(s?.url),
    })).filter((s: { label: string; url: string }) => s.label && s.url) : [];
    return { version: value.version, season, throughWeek, observedAt: string(value.observedAt, 80), verdict,
      summary: string(value.summary), lineCase: string(value.lineCase), usage: strings(value.usage), gameContext: strings(value.gameContext), matchups,
      risks: strings(value.risks), missing: strings(value.missing), method: string(value.method, 2400), sources };
  } catch { return null; }
}
