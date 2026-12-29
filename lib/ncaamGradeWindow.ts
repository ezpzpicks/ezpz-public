import { EARLY_FINAL_FROM, earlyFinalEnabled, finalCaptureInWindow } from "./pregameFinalWindow";
const minute = 60_000;
export function gradeWindow(tip: string) {
  const t = Date.parse(tip);
  const earliestFinal = earlyFinalEnabled(t - 20*minute) ? Math.max(t - 30*minute, EARLY_FINAL_FROM) : t - 20*minute;
  return { earliestFinal, decision: t - 15*minute, deadline: t - 7*minute };
}
// Latest quote cutoff stays T−15. The early capture opening expands prospectively;
// the established database seal grace and all older windows are unchanged.
export function validNcaamEnrollment(enrolled:number, tip:string, quote?:number) {
  // Previously enrolled games remain eligible at the old capture slot. An early
  // quote still requires enrollment before that actual quote.
  return enrolled < Date.parse(tip)-20*minute && (quote===undefined || enrolled < quote);
}
export function ncaamLockVisible(tip:string, quote:number, now:number) {
  return now >= gradeWindow(tip).decision || (earlyFinalEnabled(quote) && finalCaptureInWindow(Date.parse(tip),quote,15*minute));
}
export function primaryGradeWindow(date: string, tip: string) {
  const { earliestFinal, decision, deadline } = gradeWindow(tip);
  const validDate = /^20\d{2}-\d{2}-\d{2}$/.test(date);
  const sealBy = !validDate || date < "2026-12-20" ? decision
    : date < "2026-12-22" ? decision + 3 * minute : deadline;
  return { earliestFinal, decision, sealBy };
}
