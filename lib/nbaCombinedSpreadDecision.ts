import { selectNbaCombinedSpread } from "./nbaCombinedSpread";
import { gradeCombinedSpread } from "./nbaCombinedSpreadGrade";

type Evidence = Parameters<typeof selectNbaCombinedSpread>[0];
type SidePrice = { odds: number; priceSource: "DraftKings" | "assumed" };
type FrozenPrices = { home: SidePrice; away: SidePrice };

export function evaluateNbaCombinedSpread(evidence: Evidence, prices: FrozenPrices | null) {
  const selection = selectNbaCombinedSpread(evidence);
  const { side, branch } = selection;
  if (!evidence.quoteValid || (side === 0 && !["Pass", "Warmup"].includes(branch))) {
    return { selection, grading: null, state: "Invalid" as const, reason: branch };
  }
  if (side === 0) {
    return { selection, grading: gradeCombinedSpread(null), state: "Pass" as const, reason: branch };
  }
  const price = side === 1 ? prices?.home : prices?.away;
  if (!price) return { selection, grading: null, state: "Invalid" as const, reason: "Missing selected-side price" };
  const common = { ...price, verified: true, direction: side, homeHandicap: evidence.homeHandicap } as const;
  if (branch === "Availability" && evidence.availability) {
    const grading = gradeCombinedSpread({ ...common, branch,
      pendingAdjNet: evidence.availability.adjustedPending, clearedAdjNet: evidence.availability.adjustedCleared });
    return { selection, grading, state: grading.status, reason: grading.reason };
  }
  if (branch === "Margin" && evidence.rating) {
    const grading = gradeCombinedSpread({ ...common, branch, projectedHomeMargin: evidence.rating.margin });
    return { selection, grading, state: grading.status, reason: grading.reason };
  }
  return { selection, grading: null, state: "Invalid" as const, reason: "Missing selection inputs" };
}
