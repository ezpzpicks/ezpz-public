import type {Market} from "./nflPropObservations.ts";
import {isOpenMainPropLine} from "./publicPropLines.ts";

type Side = NonNullable<Market["thesis"]>;
const phrase = String.raw`(?:(over|under)\s+(?:lean|scouting\s+angle)|(?:scouting\s+)?lean\s*:\s*(over|under))\b`;
const declaration = new RegExp(`^(?:conditional\\s+)?${phrase}`, "i");
const directionPhrases = new RegExp(`\\b${phrase}`, "gi");
const neutral = /^(?:neutral|no (?:scouting |directional )?(?:side|lean|direction))\b/i;
const eitherSide = /^(?:conditional\s+)?(?:(?:scouting\s+)?lean\s*:\s*)?(?:over(?:\s+lean)?\s*(?:\/|\bor\b|\band\b)\s*under|under(?:\s+lean)?\s*(?:\/|\bor\b|\band\b)\s*over)\b/i;
const sideOf = (m:RegExpMatchArray):Side => (m[1]??m[2]).toLowerCase()==="over" ? "Over" : "Under";

/** Current, exact-contract quotes only. Finding prose can supply a side only through an explicit declaration. */
export function scoutingPropDirection(finding:string,market:string,currentQuotes:readonly Market[]):Side|null {
  const sides = new Set<Side>();
  for (const quote of currentQuotes) {
    if (isOpenMainPropLine(quote) && (quote.thesis==="Over" || quote.thesis==="Under")) sides.add(quote.thesis);
  }

  for (const clause of finding.split(/[.!?;]\s+|\n/)) {
    const text = clause.trim();
    const rest = text.slice(market.length);
    const lead = text.toLowerCase().startsWith(market.toLowerCase()) && /^[\s:]/.test(rest) ? rest.replace(/^[\s:]+/,"") : text;
    if (neutral.test(lead) || eitherSide.test(lead)) return null;
    const match = lead.match(declaration);
    if (match) sides.add(sideOf(match));
  }

  if (sides.size!==1) return null;
  const [side] = sides;
  // An opposing explicit phrase can veto the display, but a mention in supporting prose cannot supply a side.
  return [...finding.matchAll(directionPhrases)].some(match=>sideOf(match)!==side) ? null : side;
}
