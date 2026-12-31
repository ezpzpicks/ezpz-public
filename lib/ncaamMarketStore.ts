import { readTursoDatasetByDateKeys, runTursoAtomicSql, runTursoSql, invalidateTursoDatasetReadCache, type TursoRow } from "./tursoStore";
import { NCAAM_SCOREBOARD_LINES } from "./ncaamLineFallbackView";
import { ncaamRowKey } from "./ncaamMarketCore";
import { ncaamDivisionOneSchedule } from "./ncaamDivisionOne";
import { verifiedNcaamFrozenMarket } from "./ncaamFrozenMarket";
import { gradeWindow } from "./ncaamPublicGrades";

const isSavedFinal = (row?: TursoRow) => row?.Status === "STATUS_FINAL" && row.Completed === "TRUE";

const q = (value: unknown) => `'${String(value ?? "").replaceAll("'", "''")}'`;
const dbClock = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const rowGameId = `CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$."Game ID"') END`;
const canonical = (row: TursoRow) => JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a],[b]) => a.localeCompare(b))));

/** Date-indexed, atomic upserts. Unrelated dates and builder rows stay intact. */
export async function saveNcaamMarketRows(dataset: string, rows: TursoRow[], history = false) {
  if (!rows.length) return;
  const dates = [...new Set(rows.map(r => r.Date))];
  const existing = await readTursoDatasetByDateKeys("NCAAM", dataset, dates);
  const key = (r: TursoRow) => ncaamRowKey(r) + (history ? `|${r["Snapshot Time ET"]}` : "");
  const before = new Map(existing.map(r => [key(r), canonical(r)]));
  const previousRows = new Map(existing.map(r => [key(r), r]));
  const schedule = dataset === "schedule" || dataset === "posted_games";
  const changed = rows.filter(r => before.get(key(r)) !== canonical(r)
    && !(schedule && isSavedFinal(previousRows.get(key(r))) && !isSavedFinal(r)));
  if (!changed.length) return;
  const statements: string[] = [];
  for (const row of changed) {
    const identity = `sport='NCAAM' AND dataset=${q(dataset)} AND date_key=${q(row.Date)} AND game_key=${q(row["Game Key"] || row["Game ID"])} AND market=${q(row.Market)} AND selection=${q(row.Selection)}`
      + (history ? ` AND snapshot_time=${q(row["Snapshot Time ET"])}` : "");
    const saved = new Date().toISOString(), payload = canonical(row);
    const values = ["'NCAAM'", q(dataset), `(SELECT COALESCE(MAX(row_index),0)+1 FROM dataset_rows WHERE sport='NCAAM' AND dataset=${q(dataset)})`,
      q(payload), "''", q(row.Date), q(row["Game Key"] || row["Game ID"]), q(row.Game), q(row.Market), q(row.Selection),
      q(row.Result || row.Status), q(row["Snapshot Time ET"]), q(saved)];
    // A concurrent tick may have frozen this game after the caller read it.
    const revisionGuard = (dataset==="weekly_market_trends" || dataset===NCAAM_SCOREBOARD_LINES) ? ` AND NOT EXISTS (SELECT 1 FROM dataset_rows AS s
      WHERE s.sport='NCAAM' AND s.dataset='schedule' AND s.date_key=${q(row.Date)} AND s.game_key=${q(row["Game Key"])}
      AND (COALESCE(json_extract(s.payload_json,'$."Fixture Revision"'),'')<>${q(row["Fixture Revision"])}
      OR julianday(json_extract(s.payload_json,'$."Game Time"'))<>julianday(${q(row["Game Time"])})))` : "";
    const scheduleGuard = schedule ? ` AND NOT EXISTS (SELECT 1 FROM dataset_rows AS s WHERE s.sport='NCAAM' AND s.dataset='schedule'
      AND s.date_key=${q(row.Date)} AND s.game_key=${q(row["Game Key"])}
      AND (COALESCE(json_extract(s.payload_json,'$."Fixture Revision"'),'')<>${q(row["Fixture Revision"])}
        OR (COALESCE(json_extract(s.payload_json,'$."Schedule Observed At"'),'')<>'' AND ${q(row["Schedule Observed At"])}<>'' AND
           julianday(json_extract(s.payload_json,'$."Schedule Observed At"'))>julianday(${q(row["Schedule Observed At"])}))))` : "";
    // An old Eastern-date tombstone can only reopen via the independently
    // witnessed generation transaction, never an in-flight ordinary writer.
    const retiredGuard = ["schedule","posted_games","weekly_market_trends",NCAAM_SCOREBOARD_LINES].includes(dataset)
      ? ` AND NOT EXISTS (SELECT 1 FROM dataset_rows AS s WHERE s.sport='NCAAM' AND s.dataset='schedule'
      AND s.date_key=${q(row.Date)} AND s.game_key=${q(row["Game Key"])}
      AND COALESCE(json_extract(s.payload_json,'$."Rescheduled To"'),'')<>'')` : "";
    const weeklyGuard = dataset === "weekly_market_trends" ? ` AND julianday(${dbClock}) < julianday(${q(row["Game Time"])})
      AND NOT EXISTS (SELECT 1 FROM dataset_rows WHERE sport='NCAAM' AND dataset='weekly_market_trends'
        AND date_key=${q(row.Date)} AND game_key=${q(row["Game Key"])}
        AND json_extract(payload_json,'$."Snapshot Status"')='FINAL_PREGAME'
        AND COALESCE(json_extract(payload_json,'$."Frozen At"'),'')<>${q(row["Frozen At"])})` : "";
    const quoteGuard = dataset === NCAAM_SCOREBOARD_LINES ? ` AND julianday(${dbClock}) < julianday(${q(row["Game Time"])})` : "";
    statements.push(`INSERT INTO dataset_rows (sport,dataset,row_index,payload_json,source_hash,date_key,game_key,game,market,selection,result,snapshot_time,imported_at) SELECT ${values.join(",")} WHERE NOT EXISTS (SELECT 1 FROM dataset_rows WHERE ${identity})${weeklyGuard}${quoteGuard}${revisionGuard}${scheduleGuard}${retiredGuard}`);
    // Keep stable indexed identity columns out of ordinary freshness updates.
    const old = previousRows.get(key(row));
    const resultUpdate = (old?.Result || old?.Status || "") !== (row.Result || row.Status || "") ? `,result=${q(row.Result || row.Status)}` : "";
    // Also guard under the write lock: a parallel tick may have saved the
    // verified final after the initial lookup above.
    const preserveFinal = schedule && !isSavedFinal(row)
      ? ` AND NOT (COALESCE(json_extract(payload_json,'$.Status'),'')='STATUS_FINAL' AND COALESCE(json_extract(payload_json,'$.Completed'),'')='TRUE')` : "";
    const preserveFrozen = weeklyGuard ? ` AND COALESCE(json_extract(payload_json,'$."Snapshot Status"'),'')<>'FINAL_PREGAME'` : "";
    statements.push(`UPDATE dataset_rows SET payload_json=${q(payload)},source_hash='',imported_at=${q(saved)}${resultUpdate} WHERE ${identity} AND payload_json!=${q(payload)}${preserveFinal}${weeklyGuard}${preserveFrozen}${quoteGuard}${revisionGuard}${scheduleGuard}${retiredGuard}`);
  }
  const headers = [...new Set(rows.flatMap(Object.keys))];
  // These append/upsert-only datasets allocate contiguous positions under the
  // write lock. MAX uses the primary index, rather than COUNTing season archives.
  statements.push(`INSERT INTO dataset_manifest (sport,dataset,source_workbook,source_worksheet,headers_json,row_count,imported_at,source_kind) VALUES ('NCAAM',${q(dataset)},'turso-native',${q(dataset)},${q(JSON.stringify(headers))},(SELECT COALESCE(MAX(row_index),0) FROM dataset_rows WHERE sport='NCAAM' AND dataset=${q(dataset)}),${q(new Date().toISOString())},'turso') ON CONFLICT(sport,dataset) DO UPDATE SET headers_json=excluded.headers_json,row_count=excluded.row_count,imported_at=excluded.imported_at`);
  try { await runTursoAtomicSql(statements); }
  finally { invalidateTursoDatasetReadCache("NCAAM", dataset); }
}

/** Copy only the authoritative pregame freeze. An interrupted tick can retry
 * from the weekly rows even if today's provider response is unavailable. */
export async function archiveNcaamFinalMarkets(date: string, schedule: TursoRow[], now = Date.now()) {
  const due = ncaamDivisionOneSchedule(schedule).filter(game => {
    const { earliestFinal, deadline } = gradeWindow(game["Game Time"]);
    return game.Date === date && game.Status === "STATUS_SCHEDULED" && game.Completed === "FALSE"
      && now >= earliestFinal && now <= deadline && schedule.filter(g => g["Game ID"] === game["Game ID"]).length === 1;
  });
  if (!due.length) return;
  const keys = due.map(game => q(game["Game Key"])).join(",");
  const ids = due.map(game => q(game["Game ID"])).join(",");
  const archive = "public_split_snapshots";
  const dateScope = `sport='NCAAM' AND date_key=${q(date)}`;
  const [rows] = await runTursoSql([`SELECT dataset,game_key,market,selection,payload_json,${rowGameId} AS game_id FROM dataset_rows
    WHERE ${dateScope} AND dataset IN ('weekly_market_trends','${archive}')
    AND (game_key IN (${keys}) OR ${rowGameId} IN (${ids}))`]);
  const statements: string[] = [];
  for (const game of due) {
    const key = game["Game Key"], id = game["Game ID"];
    const eventRows = rows.filter(row => row.game_key === key || row.game_id === id);
    if (eventRows.length !== 4 || eventRows.some(row => row.dataset !== "weekly_market_trends" || row.game_key !== key)) continue;
    let source: TursoRow[];
    try { source = eventRows.map(row => JSON.parse(row.payload_json)); } catch { continue; }
    if (source.some((row, i) => !row || row.Market !== eventRows[i].market || row.Selection !== eventRows[i].selection)) continue;
    const frozen = verifiedNcaamFrozenMarket(game, source);
    if (!frozen || frozen.quoted > now) continue;
    const { quoteAt } = frozen;
    const deadline = new Date(gradeWindow(game["Game Time"]).deadline).toISOString();
    const scope = `${dateScope} AND (game_key=${q(key)} OR ${rowGameId}=${q(id)})`;
    const weekly = `${scope} AND dataset='weekly_market_trends'`;
    const originals = eventRows.map(row => q(row.payload_json)).join(",");
    const archiveRows: TursoRow[] = source.map(row => ({...row, "Snapshot Time ET": quoteAt}));
    const values = archiveRows.map((row, i) => `(${i + 1},${q(canonical(row))},${q(row.Market)},${q(row.Selection)})`).join(",");
    const savedSchedule = `${scope} AND dataset='schedule'`;
    const active = `SELECT 1 FROM dataset_rows WHERE ${savedSchedule} AND game_key=${q(key)}
      AND json_extract(payload_json,'$.Status')='STATUS_SCHEDULED' AND json_extract(payload_json,'$.Completed')='FALSE'
      AND julianday(json_extract(payload_json,'$."Game Time"'))=julianday(${q(game["Game Time"])})
      AND json_extract(payload_json,'$.Source')=${q(game.Source)}
      AND json_extract(payload_json,'$."Game ID"')=${q(id)}
      AND json_extract(payload_json,'$."Away Team"')=${q(game["Away Team"])}
      AND json_extract(payload_json,'$."Home Team"')=${q(game["Home Team"])}
      AND COALESCE(json_extract(payload_json,'$."Fixture Revision"'),'')=${q(game["Fixture Revision"])}
      AND json_extract(payload_json,'$."Away Team ID"')=${q(game["Away Team ID"])}
      AND json_extract(payload_json,'$."Home Team ID"')=${q(game["Home Team ID"])}`;
    const archiveScope = `sport='NCAAM' AND dataset='${archive}'`;
    const lastIndex = `SELECT COALESCE(MAX(row_index),0) FROM dataset_rows WHERE ${archiveScope}`;
    // A single insert copies all four under the write lock. Recheck both the
    // clock and the exact source payloads there, and let any existing archive
    // for the event block the entire insert.
    statements.push(`WITH quartet(slot,payload,market,selection) AS (VALUES ${values})
      INSERT INTO dataset_rows (sport,dataset,row_index,payload_json,source_hash,date_key,game_key,game,market,selection,result,snapshot_time,imported_at)
      SELECT 'NCAAM','${archive}',(${lastIndex})+slot,payload,'',${q(date)},${q(key)},${q(game.Game)},market,selection,'',${q(quoteAt)},${dbClock}
      FROM quartet WHERE ${dbClock} BETWEEN ${q(quoteAt)} AND ${q(deadline)}
      AND NOT EXISTS (SELECT 1 FROM dataset_rows WHERE ${scope} AND dataset='${archive}')
      AND (SELECT COUNT(*) FROM dataset_rows WHERE ${weekly})=4
      AND (SELECT COUNT(DISTINCT payload_json) FROM dataset_rows WHERE ${weekly} AND game_key=${q(key)}
        AND payload_json IN (${originals}) AND market=json_extract(payload_json,'$.Market')
        AND selection=json_extract(payload_json,'$.Selection'))=4
      AND (SELECT COUNT(*) FROM dataset_rows WHERE ${savedSchedule})=1
      AND EXISTS (${active})`);
    const headers = JSON.stringify(Object.keys(archiveRows[0]).sort());
    statements.push(`INSERT INTO dataset_manifest (sport,dataset,source_workbook,source_worksheet,headers_json,row_count,imported_at,source_kind)
      SELECT 'NCAAM','${archive}','turso-native','${archive}',${q(headers)},(${lastIndex}),${dbClock},'turso' WHERE changes()>0
      ON CONFLICT(sport,dataset) DO UPDATE SET row_count=excluded.row_count,headers_json=excluded.headers_json,imported_at=excluded.imported_at`);
  }
  if (statements.length) {
    try { await runTursoAtomicSql(statements); }
    finally { invalidateTursoDatasetReadCache("NCAAM", archive); }
  }
}
