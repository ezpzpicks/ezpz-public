import type { GradeBadge } from "../lib/projectionGradeBadge";
export default function ProjectionGradeBadge({badge}:{badge?:GradeBadge}) {
  if (!badge) return null;
  if (badge.grade === "Primary") return <span className="projectionGradeBadge astraPrimaryBadge" data-pending={badge.pending}>{badge.pending ? "Pending" : "Graded Play"}</span>;
  if (badge.restoredAfterTip) return <span className="projectionGradeBadge" data-restored-after-tip>{badge.grade} · Restored after tip</span>;
  const label=(badge.pending ? "Pending model grade " : "Model grade ")+badge.grade;
  if (badge.awaitingUpdate) return <span className="projectionGradeBadge" data-pending={true} data-awaiting-update>{badge.grade} · Awaiting update</span>;
  return <span className="projectionGradeBadge" data-pending={badge.pending} title={label}>
    <span aria-hidden="true">{badge.grade}</span><span className="ez-sr-only">{label}</span>
  </span>;
}
