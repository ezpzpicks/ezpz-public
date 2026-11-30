type Subject = {eventId:string; playerId:string};
type Finding = Subject & {date:string; player:string; team:string; tip:string};
const subjectKey = (row:Subject) => row.eventId + "|" + row.playerId;

/** Apply official withdrawals only to the public NBA scouting projection. */
export function activeNbaScouting<F extends Finding,Q extends Subject>(
  findings:F[], quotes:Q[], withdrawals:unknown
) {
  if (!Array.isArray(withdrawals)) throw Error("Invalid NBA withdrawals");
  const hidden = new Set<string>();
  for (const row of withdrawals) {
    const finding = findings.find(f => f.eventId === row.eventId && f.playerId === row.playerId);
    const stamp = /^https:\/\/ak-static\.cms\.nba\.com\/referee\/injury\/Injury-Report_(\d{4}-\d{2}-\d{2})_(\d{2})_(\d{2})(AM|PM)\.pdf$/.exec(row.source);
    if (!finding || !stamp || row.sport !== "NBA" || row.status !== "Out" ||
        !["team","player","tip","date"].every(k=>row[k]===finding[k as keyof Finding]) ||
        !Number.isFinite(Date.parse(row.reviewedAt)) || Date.parse(row.reviewedAt)>=Date.parse(finding.tip) ||
        hidden.has(subjectKey(row))) throw Error("Invalid NBA withdrawal");
    hidden.add(subjectKey(row));
  }
  return {findings:findings.filter(f=>!hidden.has(subjectKey(f))), quotes:quotes.filter(q=>!hidden.has(subjectKey(q)))};
}
