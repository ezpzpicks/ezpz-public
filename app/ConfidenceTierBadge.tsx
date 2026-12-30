import { confidenceTierLabel, type ConfidenceTier } from "../lib/confidenceTiers";
/** Explicitly a confidence tier for an existing verified grade, not a pick. */
export default function ConfidenceTierBadge({tier,provisional=false}:{tier?:ConfidenceTier;provisional?:boolean}) {
  return tier ? <span className="confidenceTierBadge" data-tier={tier} data-provisional={provisional || undefined} title={provisional ? "Provisional confidence tier; can change before lock" : undefined}>{confidenceTierLabel(tier)}</span> : null;
}
