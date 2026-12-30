import { confidenceTierLabel, type ConfidenceTier } from "../lib/confidenceTiers";
/** Explicitly a confidence tier for an existing verified grade, not a pick. */
export default function ConfidenceTierBadge({tier}:{tier?:ConfidenceTier}) {
  return tier ? <span className="confidenceTierBadge" data-tier={tier}>{confidenceTierLabel(tier)}</span> : null;
}
