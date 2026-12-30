// Shared presentation types. A sport's verified server-side receipt must supply
// a rank; no client-side ranking of previews or cross-sport probability scoring.
export const confidenceTiers = [
  {tier:"Diamond",emoji:"💎"},
  {tier:"Platinum",emoji:"⚪"},
  {tier:"Gold",emoji:"🥇"},
  {tier:"Silver",emoji:"🥈"},
  {tier:"Bronze",emoji:"🥉"},
] as const;
export type ConfidenceTier = typeof confidenceTiers[number]["tier"];
export type ConfidenceRank = {tier:ConfidenceTier;level:number;pointScore:number;probability:number;
  id:string;market:"S"|"T";line:number;side:string;letter:string};
export const confidenceTierLabel = (tier:ConfidenceTier) =>
  confidenceTiers.find(item=>item.tier===tier)!.emoji+" "+tier;
// Same unrounded tie ordering as Work's rank comparator. A missing rank is
// not a Bronze rank; it sorts after every verified tier.
export function compareConfidenceRank(a:ConfidenceRank|undefined,b:ConfidenceRank|undefined) {
  if (!a || !b) return Number(!a)-Number(!b);
  return b.pointScore-a.pointScore || a.id.localeCompare(b.id) || a.market.localeCompare(b.market);
}
