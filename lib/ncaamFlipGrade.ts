/** Signed edges are both measured at the quartet's identical frozen line. */
export function ncaamFlipGrade(market: "Spread" | "Total", baseline: number, edge: number, homeSpread: number) {
  if (![baseline, edge, homeSpread].every(Number.isFinite) || Math.abs(baseline) < 1 ||
      Math.abs(edge) <= 1e-8 || Math.sign(baseline) === Math.sign(edge) ||
      (market === "Total" && Math.abs(homeSpread) >= 10)) return null;
  const change = Math.abs(edge - baseline);
  return {grade: change >= 3 ? "A" as const : "B" as const, baselineEdge: baseline, change};
}
