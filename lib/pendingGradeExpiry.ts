// The normal board cadence is 30 minutes, then five inside T−90.
// Allow one additional five-minute tick for the next receipt.
export function pendingGradeExpiry(tip:number, observed:number) {
  const minute = 60_000;
  return Math.min(tip-12*minute, observed+35*minute, Math.max(tip-90*minute,observed+10*minute));
}
