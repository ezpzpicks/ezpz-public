import type { ConfidenceRank } from "./confidenceTiers";
// Public, display-only projection of a verified receipt. No fit, archive or editorial decision.
export type NcaamTotalGrade = "B" | "B+" | "A−" | "A" | "A+";
export type NcaamTotalCard = {
  policy: "ncaam-totals-1.0.0"; date:string; gameId:string; tipoff:string;
  away:string; awayId:string; home:string; homeId:string;
  sealedAt:string; quoteAt:string; grade:NcaamTotalGrade; side:"Over"|"Under"; line:number;
  probability:number; edge:number; result:"Pending"|"W"|"L"|"P"; confidenceTier?:ConfidenceRank; recoveredPregame?:true;
};
export function ncaamTotalMatches(card:NcaamTotalCard,game:Record<string,string>) {
  return card.policy==="ncaam-totals-1.0.0" && card.date===game.Date && card.gameId===game["Game ID"] &&
    card.away===game["Away Team"] && card.home===game["Home Team"] && card.awayId===game["Away Team ID"] &&
    card.homeId===game["Home Team ID"] && Date.parse(card.tipoff)===Date.parse(game["Game Time"]);
}
export const ncaamTotalLabel = (c:NcaamTotalCard) => `${c.side} ${c.line}`;
