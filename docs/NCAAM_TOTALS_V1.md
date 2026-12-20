# NCAAM totals v1: prospective Graded Plays

The production scheduled NCAAM collector evaluates same-quote final paired totals
from the existing evidence pipeline. It requires the complete market quartet,
at least an hour of paired history, the original saved pregame baseline, and
same-season venue results that were available at the quote. The frozen quote
must be T−20 through T−15; the durable decision uses the database clock and is
written from T−15 strictly before tip. A stale or missing input is never a pass
and cannot produce a grade.

B or higher appears in Projections, Graded Plays, and Records after the exact
decision is sealed. B−, passes and missing inputs are not public grades.
Historical picks aren't regenerated. Spreads, team score display, the legacy
totals projection when no graded receipt exists, and official EZPZ publishing
are independent. There is no 100-play wait, promotion timer or enrollment cap.

The fitted data is production-only. Configure the sensitive server environment
pack and Eastern first slate together. No fit or historical seed belongs in Git,
the public payload, or analytics logs. Current source and write clocks, proof
references, exact input grading, and the independently appended score settlement
are retained in the server ledger. The public read returns only the qualifying
display fields. Existing cron cadence is unchanged. Logs report record counts
and evidence failures but not private inputs.
