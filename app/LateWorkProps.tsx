export type LateWorkProp = {
  id: string; date: string; selection: string; game: string; result: string;
  basis: string; book: string; approvedAt: string; publishedAt: string | null;
};

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric",
  minute: "2-digit", timeZoneName: "short",
});
const labels: Record<string,string> = { W: "Win", L: "Loss", P: "Push", VOID: "Void", PENDING: "Pending" };

export default function LateWorkProps({ rows }: { rows: LateWorkProp[] }) {
  if (!rows.length) return null;
  return <section className="officialRecords" aria-label="Late player prop tracking">
    <h3>Late / Tracking Only</h3>
    <p className="officialRecordNote">Work selected these before game time. Their website listing came after the start. Official totals exclude them.</p>
    {rows.map(row => <article key={row.id} className="officialRecordCard">
      <div><strong>{row.selection}</strong><p>{row.game} · {row.book} · {row.basis}</p>
        <small>Work decision · {clock.format(new Date(row.approvedAt))}</small><br/>
        <small>{row.publishedAt ? "First seen on site · " + clock.format(new Date(row.publishedAt)) : "Public readback pending"}</small></div>
      <div className="officialRecordOutcome">{labels[row.result]}</div>
    </article>)}
  </section>;
}
