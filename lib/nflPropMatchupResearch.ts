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

const DECISION_FIELDS = ["Game ID", "Game Time", "Market Line", "Pick", "Pick Odds",
  "Projection", "Build Phase", "Build At", "Quote Observed At"] as const;
type DecisionField = typeof DECISION_FIELDS[number];

function decisionValue(field: DecisionField, value: unknown): string | number | null | undefined {
  if (value == null || (typeof value === "string" && !value.trim())) return null;
  if (field === "Market Line" || field === "Pick Odds" || field === "Projection") {
    if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
    if (typeof value !== "string" || !/^[+−-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) return undefined;
    const number = Number(value.trim().replace(/−/g, "-"));
    return Number.isFinite(number) ? number : undefined;
  }
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (field === "Game Time" || field === "Build At" || field === "Quote Observed At") {
    // Date.parse truncates subseconds to milliseconds; the producer's build
    // and quote timestamps can distinguish decisions at microsecond precision.
    const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(raw);
    if (!parts) return undefined;
    const [, date, time, fraction = "", zone] = parts;
    const localSecond = Date.parse(`${date}T${time}Z`);
    const instantSecond = Date.parse(`${date}T${time}${zone}`);
    if (!Number.isFinite(localSecond) || !Number.isFinite(instantSecond)
      || new Date(localSecond).toISOString().slice(0, 19) !== `${date}T${time}`) return undefined;
    return `${instantSecond}:${fraction.replace(/0+$/, "")}`;
  }
  return field === "Game ID" ? raw : raw.toLowerCase().replace(/−/g, "-").replace(/\s+/g, " ");
}

function matchesDecision(decision: unknown, row: Record<string, string>) {
  if (!decision || typeof decision !== "object" || Array.isArray(decision)) return false;
  const saved = decision as Record<string, unknown>;
  for (const field of DECISION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(saved, field)) return false;
    const bound = decisionValue(field, saved[field]);
    const current = decisionValue(field, row[field]);
    if (bound === undefined || current === undefined || bound !== current) return false;
    if ((field === "Game ID" || field === "Game Time" || field === "Projection") && bound === null) return false;
  }
  const phase = decisionValue("Build Phase", row["Build Phase"]);
  if ((phase === "early" || phase === "pregame") && decisionValue("Build At", row["Build At"]) === null) return false;
  return true;
}

/** Unbound older reports fall back to saved reasoning. Never invent a report after kickoff. */
export function parseNflPropResearch(row: Record<string, string>): NflPropResearch | null {
  const raw = row["Matchup Research"];
  if (!raw || raw.length > 100_000) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (value.version !== "nfl-prop-matchup-research-v2" || !matchesDecision(value.decision, row)) return null;
    for (const [key, column] of [["player", "Player"], ["team", "Team"], ["opponent", "Opponent"], ["market", "Market"]]) {
      const identity = string(value[key]).toLowerCase();
      if (!identity || identity !== (row[column] || "").trim().toLowerCase()) return null;
    }
    const season = finite(value.season), throughWeek = finite(value.throughWeek);
    if (season == null || !Number.isInteger(season) || throughWeek == null
      || !Number.isInteger(throughWeek) || throughWeek < 0 || throughWeek > 21) return null;
    if (season !== finite(row.Season) || throughWeek !== Number(row.Week) - 1) return null;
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
