import { verifiedNcaamFrozenMarket } from "./ncaamFrozenMarket";
import { ncaamDate } from "./ncaamMarketCore";
import { runTursoSql, type TursoRow } from "./tursoStore";
import { readNcaamProgressivePack } from "./ncaamProgressiveConfig";
import type { VenueFinal } from "./ncaamProgressive";

const sql = (s:string) => "'" + s.replaceAll("'","''") + "'";
const seasonStart = (day:string) => (Number(day.slice(0,4)) - Number(day.slice(5,7)<"07")) + "-07-01";

/** Read verified finals for today's participants once per collector or board read. */
export async function readNcaamVenueHistory(date:string, games:TursoRow[], now:number, totalsSeed?: {seedThrough:string; finals:VenueFinal[]}):Promise<VenueFinal[]> {
  const ids = [...new Set(games.flatMap(g=>[g["Home Team ID"],g["Away Team ID"]]).filter(id=>/^\d+$/.test(id)))];
  if (!ids.length) return [];
  const pack=totalsSeed ?? readNcaamProgressivePack();
  const sameSeason = seasonStart(date)===seasonStart(pack.seedThrough);
  const historyFrom = sameSeason ? pack.seedThrough : seasonStart(date);
  const teamIds=ids.map(sql).join(",");
  const [rows] = await runTursoSql([`WITH eligible AS (
      SELECT s.date_key,s.game_key,s.payload_json,count(*) OVER (PARTITION BY s.date_key,s.game_key) AS n
      FROM dataset_rows s WHERE s.sport='NCAAM' AND s.dataset='schedule'
        AND s.date_key BETWEEN ${sql(historyFrom)} AND ${sql(date)}
        AND (json_extract(s.payload_json,'$."Home Team ID"') IN (${teamIds})
          OR json_extract(s.payload_json,'$."Away Team ID"') IN (${teamIds})))
    SELECT e.date_key,e.game_key,e.payload_json AS schedule,
      json_set(q.payload_json,'$."Details JSON"', json_object(
        'policy', json_extract(q.payload_json,'$."Details JSON".policy'),
        'movementHistory',json_array(json_extract(q.payload_json,'$."Details JSON".movementHistory[#-1]'))
      )) AS quote
    FROM eligible e JOIN dataset_rows q ON q.sport='NCAAM' AND q.dataset='public_split_snapshots'
      AND q.date_key=e.date_key AND q.game_key=e.game_key
    WHERE e.n=1 AND (SELECT COUNT(*) FROM dataset_rows s WHERE s.sport='NCAAM'
      AND s.dataset='schedule' AND s.date_key=e.date_key AND s.game_key=e.game_key)=1
      AND json_extract(e.payload_json,'$.Status')='STATUS_FINAL'
      AND json_extract(e.payload_json,'$.Completed')='TRUE'
      AND lower(json_extract(e.payload_json,'$."Neutral Site"'))='false'
    ORDER BY e.date_key,e.game_key,q.row_index`]);
  const grouped = new Map<string,{game:TursoRow;rows:TursoRow[]}>();
  for (const r of rows) {
    try {
      const key=r.date_key+"|"+r.game_key;
      if (!grouped.has(key)) grouped.set(key,{game:JSON.parse(r.schedule),rows:[]});
      grouped.get(key)!.rows.push(JSON.parse(r.quote));
    } catch { /* Never treat a malformed quote as verified. */ }
  }
  const live = [...grouped.values()].flatMap(({game:g,rows}) => {
    const q=verifiedNcaamFrozenMarket(g,rows);
    const tip=Date.parse(g["Game Time"]),available=Date.parse(g["Result Updated"]);
    if (!q || g.Date!==ncaamDate(tip) || q.quoted>tip-900_000 || (!totalsSeed && q.homeSpread===0) ||
        !(tip<available && available<=now) || g["Home Score"]===g["Away Score"] ||
        ![g["Home Score"],g["Away Score"]].every(v=>/^\d+$/.test(v) && +v>0)) return [];
    return [{id:g["Game ID"],tip,available,homeId:g["Home Team ID"],awayId:g["Away Team ID"],
      spread:+g["Home Score"]-Number(g["Away Score"])+q.homeSpread,
      total:+g["Home Score"]+Number(g["Away Score"])-q.total}];
  });
  const seed = sameSeason ? pack.finals.filter(f=>f.available<=now && (ids.includes(f.homeId)||ids.includes(f.awayId))) : [];
  const seen=new Map(seed.map(f=>[f.id,f]));
  for (const f of live) if (!seen.has(f.id)) seen.set(f.id,f);
  return [...seen.values()].sort((a,b)=>a.tip-b.tip || a.available-b.available || a.id.localeCompare(b.id));
}
