const minute = 60_000;
export function gradeWindow(tip: string) {
  const t = Date.parse(tip);
  return { earliestFinal: t - 20*minute, decision: t - 15*minute, deadline: t - 7*minute };
}
// Only the database seal gets more time. The exact market, baseline and
// ratings cutoff remains T−15, and older slates retain their original rules.
export function primaryGradeWindow(date: string, tip: string) {
  const { earliestFinal, decision, deadline } = gradeWindow(tip);
  const validDate = /^20\d{2}-\d{2}-\d{2}$/.test(date);
  const sealBy = !validDate || date < "2026-12-20" ? decision
    : date < "2026-12-22" ? decision + 3 * minute : deadline;
  return { earliestFinal, decision, sealBy };
}
