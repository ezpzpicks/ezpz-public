// Operational cutover only. Never reinterpret a quote captured before the owner's authorization.
export const EARLY_FINAL_FROM = Date.parse("2026-12-29T19:01:19Z");
export const earlyFinalEnabled = (observed: number) => Number.isFinite(observed) && observed >= EARLY_FINAL_FROM;
export const finalMaximumLeadMs = (observed: number) => (earlyFinalEnabled(observed) ? 30 : 20) * 60_000;
export function finalCaptureInWindow(tip: number, observed: number, minLeadMs = 10 * 60_000) {
  const lead = tip - observed;
  return Number.isFinite(tip) && Number.isFinite(observed) && lead >= minLeadMs && lead <= finalMaximumLeadMs(observed);
}
