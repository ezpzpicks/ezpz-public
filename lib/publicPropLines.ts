import {contractKey} from "./editorialLineReview.ts";
import {bookKey,type Market,type Observation} from "./nflPropObservations.ts";

/** The sport validators supply the immutable, append-ordered observation series. */
export function contractsWithMainLines(observations:readonly Observation[]) {
  const latest = new Map<string,Market>();
  for (const quote of observations) {
    if (quote.kind === "market") latest.set(JSON.stringify([contractKey(quote),bookKey(quote.book)]),quote);
  }
  return new Set([...latest.values()]
    .filter(q=>q.designation==="main" && (q.status==="verified-main" || q.status==="reported-main") && Number.isFinite(q.threshold))
    .map(contractKey));
}
