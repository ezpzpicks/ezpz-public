// Presentation-only floors. The signed and issued ledgers remain immutable.
export const NCAAM_CURRENT_RECORD_FROM = "2026-12-20";
const activeModelEra: Record<string, string> = {
  NCAAM: NCAAM_CURRENT_RECORD_FROM,
  NFL: "2026-12-13",
  NBA: "2026-12-14",
};
export const WORK_PROPS_ERA = "2026-12-13";
const CURRENT_SITE_ERA = "2026-12-13";

export function isCurrentOfficialRecord(sport: string, row: Record<string, unknown>) {
  if (row.pickCategory !== "manual" || (row.sport && row.sport !== sport) ||
      typeof row.date !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(row.date)) return false;
  return row.date >= (row.pickType === "official-work-player-prop"
    ? WORK_PROPS_ERA : activeModelEra[sport] ?? CURRENT_SITE_ERA);
}

export function recordResult(result: string): "W" | "L" | "P" | "VOID" | "Pending" {
  switch (result.toLowerCase()) {
    case "w": case "win": case "won": return "W";
    case "l": case "loss": case "lost": return "L";
    case "p": case "push": return "P";
    case "void": case "out": case "excluded": return "VOID";
    default: return "Pending";
  }
}
