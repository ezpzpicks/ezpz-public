/** December 7 NCAAM base formulas shared with the forecast producer. */
export const REVISED_NCAAM_BASE = "ncaam-v0.21-pace-opponent-response-2026-12-07";
export const REVISED_NCAAM_BASE_FROM = Date.parse("2026-12-07T05:00:00Z");
export const REVISED_NCAAM_SPREAD = "ncaam-spread-opponent-pace-response-2026-12-07-v1";
export const REVISED_NCAAM_TOTAL = "ncaam-total-fitted-pace-overtime-2026-12-07-v1";
export const REVISED_NCAAM_PACE = "ncaam-paired-tempo-fit-2026-12-07-v1";

export function ncaamFittedPace(away: number, home: number, national: number, neutral: boolean) {
  return national - 0.5272897522402965
    + 0.9447688784819649 * (away + home - 2 * national)
    - 0.016221025744629195 * Math.abs(away - home)
    - 0.4307789350915049 * Number(neutral);
}

export function ncaamContextResponse(moments: unknown, quality: number, paceGap: number): number | null {
  if (!Array.isArray(moments) || moments.length !== 10 || !moments.every(Number.isFinite)) return null;
  const [games, weight, x, y, error, sumXX, sumXY, sumYY, sumXE, sumYE] = moments as number[];
  if (!Number.isInteger(games) || games < 0 || weight < 0 || weight > games + 1e-8
    || (games > 0 && weight <= 0) || (games === 0 && moments.some(value => value !== 0))) return null;
  if (games < 3) return 0;

  const centerX = x / weight, centerY = y / weight;
  const varX = sumXX - x * centerX, covXY = sumXY - x * centerY, varY = sumYY - y * centerY;
  if (Math.min(varX, varY) < -1e-8 || covXY * covXY > varX * varY + 1e-6) return null;
  const xx = varX + 24, yy = varY + 24;
  const xe = sumXE - centerX * error, ye = sumYE - centerY * error;
  const determinant = xx * yy - covXY * covXY;
  const change = ((yy * xe - covXY * ye) * (quality - centerX)
    + (xx * ye - covXY * xe) * (paceGap - centerY)) / determinant;
  return Number.isFinite(change) ? change : null;
}
