import type { GradeBadge } from "../lib/projectionGradeBadge";
export default function ProjectionGradeBadge({badge}:{badge?:GradeBadge}) {
  if (!badge) return null;
  const label=(badge.pending ? "Pending model grade " : "Model grade ")+badge.grade;
  return <span className="projectionGradeBadge" data-pending={badge.pending} title={label}>
    <span aria-hidden="true">{badge.grade}</span><span className="ez-sr-only">{label}</span>
  </span>;
}
