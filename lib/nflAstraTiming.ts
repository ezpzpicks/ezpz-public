import { earlyFinalEnabled } from "./pregameFinalWindow";

const minute=60_000;
export const NFL_ASTRA_RECOVERY_DATE="2026-12-31";
export const NFL_ASTRA_RECOVERY_CLOCK=Date.parse("2026-12-31T19:08:29Z");

// Shared by the original writer/receipt verifier and the public presentation.
// This keeps the ordinary deadline separate from the archive-recovery path.
export function nflAstraWindow(tip:number) {
  const early=earlyFinalEnabled(tip-30*minute);
  return {earliest:tip-(early?30:21)*minute,decision:tip-15*minute,
    deadline:tip-12*minute,publishEarliest:tip-(early?30:15)*minute};
}
export function nflAstraRecoveryDue(date:string,tip:number,stamp:number) {
  return date>=NFL_ASTRA_RECOVERY_DATE && stamp>=NFL_ASTRA_RECOVERY_CLOCK && stamp>nflAstraWindow(tip).deadline;
}
