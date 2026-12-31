import { AsyncLocalStorage } from "node:async_hooks";

export type TursoSport = "MLB" | "NFL" | "NCAAF" | "NCAAM" | "NBA";
export type TursoRow = Record<string, string>;
export type TursoIndexedRow = { index: number; row: TursoRow };
export type TursoDatasetState = {
  rows: TursoIndexedRow[];
  headers: string[];
  rowCount: number | null;
};

type PipelineResult = {
  type?: string;
  response?: {
    type?: string;
    result?: {
      cols?: Array<{ name?: string }>;
      rows?: Array<Array<{ type?: string; value?: string }>>;
      affected_row_count?: number;
    };
  };
};

type PipelineRequest =
  | { type: "execute"; stmt: { sql: string; args: never[] } }
  | { type: "sequence"; sql: string }
  | { type: "close" };

const URL_ENV_NAMES = [
  "TURSO_DATABASE_URL",
  "TURSO_URL",
  "turso_TURSO_DATABASE_URL",
  "DATABASE_URL",
];
const TOKEN_ENV_NAMES = [
  "TURSO_AUTH_TOKEN",
  "TURSO_DATABASE_AUTH_TOKEN",
  "turso_TURSO_AUTH_TOKEN",
  "TURSO_TOKEN",
  "DATABASE_AUTH_TOKEN",
];

const TURSO_READ_SCOPE = new AsyncLocalStorage<Map<string, TursoIndexedRow[]>>();

function firstEnv(names: string[]) {
  for (const name of names) {
    const value = String(process.env[name] || "").trim();
    if (value) return value;
  }
  return "";
}

function endpoint(value: string) {
  if (value.startsWith("libsql://")) return `https://${value.slice("libsql://".length)}`;
  if (value.startsWith("https://") || value.startsWith("http://")) return value;
  return value ? `https://${value}` : "";
}

function sqlText(value: unknown) {
  if (value == null) return "NULL";
  return `'${String(value).replaceAll("'", "''")}'`;
}

function firstRowValue(row: TursoRow, names: string[]) {
  for (const name of names) {
    const value = row?.[name];
    if (value != null && String(value).trim()) return String(value).trim();
  }
  return "";
}

function metadata(row: TursoRow) {
  return {
    dateKey: firstRowValue(row, ["Date", "date", "Record Date"]),
    gameKey: firstRowValue(row, ["Game Key", "gameKey", "Game ID", "gameId"]),
    game: firstRowValue(row, ["Game", "game", "Game Label"]),
    market: firstRowValue(row, ["Market", "market", "Bet Type", "Play Type"]),
    selection: firstRowValue(row, ["Selection", "selection", "Play", "Side"]),
    result: firstRowValue(row, ["Result", "result", "Status"]),
    snapshotTime: firstRowValue(row, ["Snapshot Time ET", "snapshotTime", "Locked At", "Result Updated"]),
  };
}

function hashText(input: string) {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function logTursoIo(event: Record<string, unknown>) {
  // These are application records, not Turso's billed scans/index writes.
  const { rowsRead, rowsWritten, rowsDeleted, ...details } = event;
  console.info("[turso-io]", JSON.stringify({ ...details, accounting: "logical-records",
    logicalRowsRead: rowsRead, logicalRowsWritten: rowsWritten, logicalRowsDeleted: rowsDeleted }));
}

function dataCacheKey(sport: TursoSport, dataset: string) {
  return `${sport}\u0000${dataset}`;
}

function cloneIndexedRows(rows: TursoIndexedRow[]) {
  return rows.map((item) => ({ index: item.index, row: { ...item.row } }));
}

function getScopedRows(sport: TursoSport, dataset: string) {
  const rows = TURSO_READ_SCOPE.getStore()?.get(dataCacheKey(sport, dataset));
  return rows ? cloneIndexedRows(rows) : null;
}

function setScopedRows(sport: TursoSport, dataset: string, rows: TursoIndexedRow[]) {
  TURSO_READ_SCOPE.getStore()?.set(dataCacheKey(sport, dataset), cloneIndexedRows(rows));
}

function invalidateScopedRows(sport: TursoSport, dataset: string) {
  TURSO_READ_SCOPE.getStore()?.delete(dataCacheKey(sport, dataset));
}

export async function withTursoReadCache<T>(fn: () => Promise<T>): Promise<T> {
  if (TURSO_READ_SCOPE.getStore()) return fn();
  return TURSO_READ_SCOPE.run(new Map<string, TursoIndexedRow[]>(), fn);
}

/** Read-after-write consistency for bounded custom dataset transactions. */
export function invalidateTursoDatasetReadCache(sport: TursoSport, dataset: string) {
  invalidateScopedRows(sport, dataset);
}

export function isTursoConfigured() {
  return Boolean(firstEnv(URL_ENV_NAMES) && firstEnv(TOKEN_ENV_NAMES));
}

async function pipeline(sqlStatements: string[], atomic = false, signal?: AbortSignal) {
  const rawUrl = firstEnv(URL_ENV_NAMES);
  const token = firstEnv(TOKEN_ENV_NAMES);
  if (!rawUrl || !token) throw new Error("Turso is not configured.");
  const base = endpoint(rawUrl).replace(/\/$/, "");
  // Hrana sequences stop on the first SQL error. A normal execute pipeline
  // continues to COMMIT after an error, which can persist an incomplete batch.
  // Closing the stream rolls back a sequence that did not reach COMMIT.
  const requests: PipelineRequest[] = atomic
    ? [{ type: "sequence", sql: ["BEGIN IMMEDIATE", ...sqlStatements, "COMMIT"].join(";\n") }]
    : sqlStatements.map((sql) => ({
        type: "execute" as const,
        stmt: { sql, args: [] as never[] },
      }));
  requests.push({ type: "close" });
  const response = await fetch(`${base}/v2/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      // Each Hrana pipeline closes its stream. Also close the HTTP connection
      // so a later stage cannot reuse a socket the remote end already closed.
      Connection: "close",
    },
    body: JSON.stringify({ requests }),
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Turso request failed (${response.status}): ${text.slice(0, 600)}`);
  }
  const json = JSON.parse(text) as { results?: PipelineResult[] };
  for (const result of json.results || []) {
    if (result?.type === "error" || result?.response?.type === "error") {
      throw new Error(`Turso statement failed: ${JSON.stringify(result).slice(0, 800)}`);
    }
  }
  return json.results || [];
}

function decodeValue(value: { type?: string; value?: string } | undefined) {
  if (!value || value.type === "null") return "";
  return String(value.value ?? "");
}

function queryRows(result: PipelineResult | undefined) {
  const data = result?.response?.result;
  const columns = (data?.cols || []).map((column) => String(column?.name || ""));
  return (data?.rows || []).map((row) => {
    const object: Record<string, string> = {};
    columns.forEach((column, index) => {
      if (column) object[column] = decodeValue(row[index]);
    });
    return object;
  });
}

/** Server-only statements for small durable integration tables, separate from sports datasets. */
export async function runTursoSql(statements: string[], signal?: AbortSignal): Promise<TursoRow[][]> {
  return (await pipeline(statements, false, signal)).map(queryRows);
}

/** Atomic server-side writes; a failed statement rolls the whole stream back. */
export async function runTursoAtomicSql(statements: string[], signal?: AbortSignal): Promise<void> {
  if (statements.length) await pipeline(statements, true, signal);
}

function comparableRow(value: unknown): TursoRow {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: TursoRow = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const item = (value as Record<string, unknown>)[key];
    result[key] = item == null ? "" : String(item);
  }
  return result;
}

function parsePayload(value: string): TursoRow {
  try {
    return comparableRow(JSON.parse(value || "{}"));
  } catch {
    return {};
  }
}

function sameRow(left: unknown, right: unknown) {
  return JSON.stringify(comparableRow(left)) === JSON.stringify(comparableRow(right));
}

function parseHeaders(value: string | undefined) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    return [];
  }
}

function indexedRowsFromResult(result: PipelineResult | undefined) {
  const rows: TursoIndexedRow[] = [];
  for (const record of queryRows(result)) {
    const index = Number(record.row_index || 0);
    if (!Number.isFinite(index) || index <= 0) continue;
    rows.push({ index, row: parsePayload(record.payload_json || "{}") });
  }
  return rows;
}

function projectColumns(row: TursoRow, columns?: string[]) {
  const projected = { ...row };
  for (const column of columns || []) {
    if (projected[column] === undefined) projected[column] = "";
  }
  return projected;
}

async function readIndexedDataset(sport: TursoSport, dataset: string, dateKeys?: string[]) {
  const dateFilter = dateKeys ? ` AND date_key IN (${dateKeys.map(sqlText).join(",")})` : "";
  const where = `sport=${sqlText(sport)} AND dataset=${sqlText(dataset)}${dateFilter}`;
  // ORDER BY/LIMIT and the pagination cursor otherwise make SQLite prefer the
  // row-position index. That scans the whole archive (including its large chart
  // payloads) even when the requested day has no rows. This existing date index
  // bounds the read to the selected dates before sorting/paging the matches.
  const source = dateKeys ? "dataset_rows INDEXED BY idx_dataset_rows_date" : "dataset_rows";
  // A saved football chart row can exceed 150 KB. Read bounded pages rather
  // than asking Hrana to serialize the entire growing archive in one response.
  if (dataset !== "weekly_market_trends") {
    const results = await pipeline([`SELECT row_index,payload_json FROM ${source} WHERE ${where} ORDER BY row_index ASC`]);
    return indexedRowsFromResult(results[0]);
  }
  const rows: TursoIndexedRow[] = [];
  let lastIndex = 0;
  while (true) {
    const results = await pipeline([
      `SELECT row_index,payload_json FROM ${source} WHERE ${where} AND row_index>${lastIndex} ORDER BY row_index ASC LIMIT 32`,
    ]);
    const page = indexedRowsFromResult(results[0]);
    rows.push(...page);
    if (page.length < 32) return rows;
    lastIndex = page[page.length - 1].index;
  }
}

export async function readTursoDataset(
  sport: TursoSport,
  dataset: string,
  columns?: string[],
): Promise<TursoRow[]> {
  let indexed = getScopedRows(sport, dataset);
  let rowsRead = 0;
  if (!indexed) {
    indexed = await readIndexedDataset(sport, dataset);
    rowsRead = indexed.length;
    setScopedRows(sport, dataset, indexed);
  }
  const records = indexed.map((item) => projectColumns(item.row, columns));
  logTursoIo({
    op: "read",
    sport,
    dataset,
    rowsRead,
    rowsReturned: records.length,
    cacheHit: rowsRead === 0,
    rowsWritten: 0,
    rowsDeleted: 0,
  });
  return records;
}

export async function readTursoDatasetByDateKeys(
  sport: TursoSport,
  dataset: string,
  dateKeys: string[],
  columns?: string[],
): Promise<TursoRow[]> {
  const normalizedDateKeys = [...new Set(dateKeys.map((value) => String(value || "").trim()).filter(Boolean))];
  if (!normalizedDateKeys.length) return [];

  const scoped = getScopedRows(sport, dataset);
  let indexed: TursoIndexedRow[];
  let rowsRead = 0;
  if (scoped) {
    const allowed = new Set(normalizedDateKeys);
    indexed = scoped.filter((item) => allowed.has(firstRowValue(item.row, ["Date", "date", "Record Date"])));
  } else {
    indexed = await readIndexedDataset(sport, dataset, normalizedDateKeys);
    rowsRead = indexed.length;
  }

  const records = indexed.map((item) => projectColumns(item.row, columns));
  logTursoIo({
    op: "date-read",
    sport,
    dataset,
    dateKeys: normalizedDateKeys,
    rowsRead,
    rowsReturned: records.length,
    cacheHit: Boolean(scoped),
    rowsWritten: 0,
    rowsDeleted: 0,
  });
  return records;
}

export async function readTursoDatasetState(
  sport: TursoSport,
  dataset: string,
  columns?: string[],
): Promise<TursoDatasetState> {
  let indexed = getScopedRows(sport, dataset);
  let dataRowsRead = 0;
  let manifestResult: PipelineResult | undefined;

  if (indexed) {
    const manifestResults = await pipeline([
      `SELECT headers_json,row_count FROM dataset_manifest WHERE sport=${sqlText(sport)} AND dataset=${sqlText(dataset)} LIMIT 1`,
    ]);
    manifestResult = manifestResults[0];
  } else {
    const results = await pipeline([
      `SELECT row_index,payload_json FROM dataset_rows WHERE sport=${sqlText(sport)} AND dataset=${sqlText(dataset)} ORDER BY row_index ASC`,
      `SELECT headers_json,row_count FROM dataset_manifest WHERE sport=${sqlText(sport)} AND dataset=${sqlText(dataset)} LIMIT 1`,
    ]);
    indexed = indexedRowsFromResult(results[0]);
    dataRowsRead = indexed.length;
    setScopedRows(sport, dataset, indexed);
    manifestResult = results[1];
  }

  const rows = indexed.map((item) => ({ index: item.index, row: projectColumns(item.row, columns) }));
  const manifestRows = queryRows(manifestResult);
  const manifest = manifestRows[0];
  const state = {
    rows,
    headers: parseHeaders(manifest?.headers_json),
    rowCount: manifest ? Number(manifest.row_count || 0) : null,
  };
  logTursoIo({
    op: "state-read",
    sport,
    dataset,
    rowsRead: dataRowsRead + manifestRows.length,
    dataRowsRead,
    rowsReturned: rows.length,
    cacheHit: dataRowsRead === 0,
    rowsWritten: 0,
    rowsDeleted: 0,
  });
  return state;
}

export async function ensureTursoDataset(
  sport: TursoSport,
  dataset: string,
  headers: string[] = [],
) {
  const targetHeaders = headers.map((value) => String(value));
  const results = await pipeline([
    `SELECT headers_json,row_count FROM dataset_manifest WHERE sport=${sqlText(sport)} AND dataset=${sqlText(dataset)} LIMIT 1`,
  ]);
  const manifestRows = queryRows(results[0]);
  const manifest = manifestRows[0];
  if (manifest) {
    const currentHeaders = parseHeaders(manifest.headers_json);
    if (JSON.stringify(currentHeaders) === JSON.stringify(targetHeaders)) {
      logTursoIo({ op: "ensure", sport, dataset, rowsRead: manifestRows.length, rowsWritten: 0, rowsDeleted: 0 });
      return;
    }
    const savedAt = new Date().toISOString();
    await pipeline([
      `UPDATE dataset_manifest SET headers_json=${sqlText(JSON.stringify(targetHeaders))}, imported_at=${sqlText(savedAt)} WHERE sport=${sqlText(sport)} AND dataset=${sqlText(dataset)}`,
    ]);
    logTursoIo({ op: "ensure", sport, dataset, rowsRead: manifestRows.length, rowsWritten: 1, rowsDeleted: 0 });
    return;
  }

  const countResults = await pipeline([
    `SELECT COUNT(*) AS row_count FROM dataset_rows WHERE sport=${sqlText(sport)} AND dataset=${sqlText(dataset)}`,
  ]);
  const countRows = queryRows(countResults[0]);
  const rowCount = Number(countRows[0]?.row_count || 0);
  const savedAt = new Date().toISOString();
  await pipeline([
    `INSERT OR REPLACE INTO dataset_manifest (sport,dataset,source_workbook,source_worksheet,headers_json,row_count,imported_at,source_kind) VALUES (${sqlText(sport)},${sqlText(dataset)},'turso-native',${sqlText(dataset)},${sqlText(JSON.stringify(targetHeaders))},${rowCount},${sqlText(savedAt)},'turso')`,
  ]);
  logTursoIo({ op: "ensure", sport, dataset, rowsRead: manifestRows.length + countRows.length, rowsWritten: 1, rowsDeleted: 0 });
}

function rowTuple(sport: TursoSport, dataset: string, row: TursoRow, index: number, savedAt: string) {
  const payload = JSON.stringify(row);
  const info = metadata(row);
  return `(${sqlText(sport)},${sqlText(dataset)},${index},${sqlText(payload)},${sqlText(hashText(payload))},${sqlText(info.dateKey)},${sqlText(info.gameKey)},${sqlText(info.game)},${sqlText(info.market)},${sqlText(info.selection)},${sqlText(info.result)},${sqlText(info.snapshotTime)},${sqlText(savedAt)})`;
}

function insertStatements(
  sport: TursoSport,
  dataset: string,
  indexedRows: Array<{ index: number; row: TursoRow }>,
  savedAt: string,
  append = false,
  updateColumns?: string[],
) {
  if (!indexedRows.length) return [];
  const columns = "sport,dataset,row_index,payload_json,source_hash,date_key,game_key,game,market,selection,result,snapshot_time,imported_at";
  // Allocate positions while holding the database write lock, never from a
  // request-local cache or a MAX read performed before the transaction.
  const prefix = append
    ? `WITH append_base AS MATERIALIZED (SELECT COALESCE(MAX(row_index),0) AS max_row FROM dataset_rows WHERE sport=${sqlText(sport)} AND dataset=${sqlText(dataset)}), incoming(${columns}) AS (VALUES `
    : `INSERT INTO dataset_rows (${columns}) VALUES `;
  const suffix = append
    ? `) INSERT INTO dataset_rows (${columns}) SELECT sport,dataset,append_base.max_row+row_index,payload_json,source_hash,date_key,game_key,game,market,selection,result,snapshot_time,imported_at FROM incoming CROSS JOIN append_base`
    : ` ON CONFLICT(sport,dataset,row_index) DO UPDATE SET ${["payload_json", "source_hash", "imported_at", ...(updateColumns || ["date_key", "game_key", "game", "market", "selection", "result", "snapshot_time"])].map(column => `${column}=excluded.${column}`).join(",")}`;
  const statements: string[] = [];
  let tuples: string[] = [];
  let chars = prefix.length;
  const flush = () => {
    if (!tuples.length) return;
    statements.push(prefix + tuples.join(",") + suffix);
    tuples = [];
    chars = prefix.length;
  };
  for (const item of indexedRows) {
    let tuple = rowTuple(sport, dataset, item.row, append ? tuples.length + 1 : item.index, savedAt);
    if (tuples.length && (tuples.length >= 100 || chars + tuple.length > 350_000)) {
      flush();
      if (append) tuple = rowTuple(sport, dataset, item.row, 1, savedAt);
    }
    tuples.push(tuple);
    chars += tuple.length + 1;
  }
  flush();
  return statements;
}

function syncStatements(sport: TursoSport, dataset: string,
  changed: Array<{ index: number; row: TursoRow }>, current: Map<number, TursoRow>, savedAt: string) {
  const columns = { dateKey: "date_key", gameKey: "game_key", game: "game", market: "market",
    selection: "selection", result: "result", snapshotTime: "snapshot_time" } as const;
  const groups = new Map<string, { columns: string[]; rows: typeof changed }>();
  for (const item of changed) {
    const previous = current.get(item.index), before = previous ? metadata(previous) : null, after = metadata(item.row);
    // SQLite only maintains indexes for columns named in UPDATE. Most polls
    // change payload/freshness, not game identity, market or selection.
    const updates = (Object.keys(columns) as Array<keyof typeof columns>)
      .filter(key => !before || before[key] !== after[key]).map(key => columns[key]);
    const key = updates.join(","), group = groups.get(key) || { columns: updates, rows: [] };
    group.rows.push(item); groups.set(key, group);
  }
  return [...groups.values()].flatMap(group => insertStatements(sport, dataset, group.rows, savedAt, false, group.columns));
}

export async function replaceTursoDataset(
  sport: TursoSport,
  dataset: string,
  rows: TursoRow[],
  headers?: string[],
  currentState?: TursoDatasetState,
) {
  const state = currentState || (await readTursoDatasetState(sport, dataset));
  const current = new Map<number, TursoRow>();
  for (const item of state.rows) current.set(item.index, item.row);

  const targetHeaders = headers === undefined ? state.headers : headers.map((value) => String(value));
  const changed: Array<{ index: number; row: TursoRow }> = [];
  rows.forEach((row, offset) => {
    const index = offset + 1;
    if (!sameRow(current.get(index) || {}, row)) changed.push({ index, row });
  });

  let maxExistingIndex = 0;
  for (const index of current.keys()) maxExistingIndex = Math.max(maxExistingIndex, index);
  const trailingIndexes = [...current.keys()].filter((index) => index > rows.length);
  const hasTrailingRows = trailingIndexes.length > 0;
  const manifestChanged =
    JSON.stringify(state.headers) !== JSON.stringify(targetHeaders) || state.rowCount !== rows.length;

  if (!changed.length && !hasTrailingRows && !manifestChanged) {
    logTursoIo({ op: "sync", sport, dataset, rowsRead: 0, rowsTarget: rows.length, rowsWritten: 0, rowsDeleted: 0, changedRows: 0 });
    return;
  }

  const savedAt = new Date().toISOString();
  const statements = syncStatements(sport, dataset, changed, current, savedAt);
  if (hasTrailingRows) {
    statements.push(
      `DELETE FROM dataset_rows WHERE sport=${sqlText(sport)} AND dataset=${sqlText(dataset)} AND row_index>${rows.length}`,
    );
  }
  statements.push(
    `INSERT OR REPLACE INTO dataset_manifest (sport,dataset,source_workbook,source_worksheet,headers_json,row_count,imported_at,source_kind) VALUES (${sqlText(sport)},${sqlText(dataset)},'turso-native',${sqlText(dataset)},${sqlText(JSON.stringify(targetHeaders))},${rows.length},${sqlText(savedAt)},'turso')`,
  );
  await pipeline(statements, true);
  setScopedRows(
    sport,
    dataset,
    rows.map((row, offset) => ({ index: offset + 1, row: comparableRow(row) })),
  );
  logTursoIo({
    op: "sync",
    sport,
    dataset,
    rowsRead: 0,
    rowsTarget: rows.length,
    rowsWritten: changed.length + 1,
    rowsDeleted: trailingIndexes.length,
    changedRows: changed.length,
    manifestWrite: 1,
    maxExistingIndex,
  });
}

export async function appendTursoDataset(
  sport: TursoSport,
  dataset: string,
  rows: TursoRow[],
  headers: string[] = [],
) {
  if (!rows.length) return;

  const savedAt = new Date().toISOString();
  const selector = `sport=${sqlText(sport)} AND dataset=${sqlText(dataset)}`;
  const headersSql = headers.length
    ? sqlText(JSON.stringify(headers.map(String)))
    : `COALESCE((SELECT headers_json FROM dataset_manifest WHERE ${selector}),'[]')`;
  const indexed = rows.map((row, offset) => ({ index: offset + 1, row }));
  const statements = [
    ...insertStatements(sport, dataset, indexed, savedAt, true),
    // COALESCE short-circuits the archive scan when its manifest already exists.
    // The fallback recovers an absent manifest after the inserts; both paths
    // run under the same write lock as row allocation and the append itself.
    `INSERT OR REPLACE INTO dataset_manifest (sport,dataset,source_workbook,source_worksheet,headers_json,row_count,imported_at,source_kind) VALUES (${sqlText(sport)},${sqlText(dataset)},'turso-native',${sqlText(dataset)},${headersSql},COALESCE((SELECT row_count+${rows.length} FROM dataset_manifest WHERE ${selector}),(SELECT COUNT(*) FROM dataset_rows WHERE ${selector})),${sqlText(savedAt)},'turso')`,
  ];
  try {
    await pipeline(statements, true);
  } finally {
    // Another instance may have appended since our last read. Extending the
    // old cache would hide those rows even after a successful atomic append.
    invalidateScopedRows(sport, dataset);
  }

  logTursoIo({
    op: "append",
    sport,
    dataset,
    rowsRead: 0,
    rowsWritten: rows.length + 1,
    rowsDeleted: 0,
    appendedRows: rows.length,
    cacheExtended: false,
    atomic: true,
  });
}


export type TursoDatasetPatch = {
  match: TursoRow;
  fields: TursoRow;
};

/**
 * Patch selected JSON fields on existing dataset rows without replacing the dataset.
 *
 * Public-data refreshes run concurrently with builder saves. Replacing a whole
 * dataset from an earlier read can erase a builder row that was committed after
 * that read. This helper uses the denormalized identity columns on dataset_rows
 * and SQLite json_patch() so unrelated fields written by another process survive.
 */
export async function patchTursoDatasetRows(
  sport: TursoSport,
  dataset: string,
  patches: TursoDatasetPatch[],
) {
  if (!patches.length) return;

  const savedAt = new Date().toISOString();
  const statements = ["BEGIN IMMEDIATE"];

  for (const patch of patches) {
    const info = metadata(comparableRow(patch.match));
    const fields = comparableRow(patch.fields);
    if (!Object.keys(fields).length) continue;

    const selectors: string[] = [
      `sport=${sqlText(sport)}`,
      `dataset=${sqlText(dataset)}`,
    ];

    if (info.dateKey) selectors.push(`date_key=${sqlText(info.dateKey)}`);
    if (info.gameKey) {
      selectors.push(`game_key=${sqlText(info.gameKey)}`);
    } else if (info.game) {
      selectors.push(`game=${sqlText(info.game)}`);
    }
    if (info.market) selectors.push(`market=${sqlText(info.market)}`);
    if (info.selection) selectors.push(`selection=${sqlText(info.selection)}`);

    // Date + game identity is required. Never fall back to a stale positional
    // row number because a builder save can remove/re-append a shell row.
    if (!info.dateKey || (!info.gameKey && !info.game)) {
      throw new Error(
        `Cannot patch ${sport}/${dataset} row without stable date/game identity.`,
      );
    }

    const patchJson = JSON.stringify(fields);
    statements.push(
      `UPDATE dataset_rows SET payload_json=json_patch(CASE WHEN json_valid(payload_json) THEN payload_json ELSE '{}' END,${sqlText(patchJson)}),source_hash='',imported_at=${sqlText(savedAt)} WHERE ${selectors.join(" AND ")}`,
    );
  }

  statements.push("COMMIT");
  if (statements.length <= 2) return;
  await pipeline(statements);
  invalidateScopedRows(sport, dataset);
  logTursoIo({
    op: "patch",
    sport,
    dataset,
    rowsRead: 0,
    rowsWritten: statements.length - 2,
    rowsDeleted: 0,
    requestedPatches: patches.length,
  });
}

export async function tursoDatasetCount(sport: TursoSport, dataset: string) {
  const results = await pipeline([
    `SELECT COUNT(*) AS row_count FROM dataset_rows WHERE sport=${sqlText(sport)} AND dataset=${sqlText(dataset)}`,
  ]);
  const rows = queryRows(results[0]);
  const count = Number(rows[0]?.row_count || 0);
  logTursoIo({ op: "count", sport, dataset, rowsRead: rows.length, rowsWritten: 0, rowsDeleted: 0 });
  return count;
}

/** Upsert an active date window without loading, renumbering, or serializing
 * historical rows. Exact prior market identity and saved update timestamp are
 * verified inside the transaction, so concurrent changes fail and retry. */
export async function upsertTursoDatasetByDateKeys(
  sport: TursoSport, dataset: string, dateKeys: string[], incoming: TursoRow[],
  keyFor: (row: TursoRow) => string,
  merge: (previous: TursoRow | undefined, candidate: TursoRow) => TursoRow,
  headers: string[],
) {
  const dates = [...new Set(dateKeys)];
  if (!incoming.length) return;
  if (!dates.length || incoming.some(row => !dates.includes(metadata(row).dateKey))) {
    throw new Error("Date-scoped upsert received a row outside its allowed dates");
  }
  const stored = await readIndexedDataset(sport, dataset, dates);
  const indexed = new Map<string, TursoIndexedRow>();
  for (const item of stored) {
    const key = keyFor(item.row);
    if (key) indexed.set(key, item);
  }
  const updates = new Map<string, TursoRow>();
  for (const row of incoming) {
    const key = keyFor(row);
    if (!key) throw new Error("Date-scoped upsert received an unidentified market");
    updates.set(key, merge(updates.get(key) || indexed.get(key)?.row, row));
  }
  const savedAt = new Date().toISOString();
  const selector = `sport=${sqlText(sport)} AND dataset=${sqlText(dataset)}`;
  const statements: string[] = [];
  const additions: TursoRow[] = [];
  const identity = (row: TursoRow) => {
    const info = metadata(row);
    if (!info.dateKey || !info.gameKey || !info.market || !info.selection) {
      throw new Error("Date-scoped market row lacks exact identity");
    }
    return `date_key=${sqlText(info.dateKey)} AND game_key=${sqlText(info.gameKey)} AND market=${sqlText(info.market)} AND selection=${sqlText(info.selection)}`;
  };
  // A failed assertion aborts the atomic Hrana sequence rather than reporting
  // success after silently overwriting a changed or shifted row.
  const assertChanged = "SELECT CASE WHEN changes()=1 THEN 1 ELSE json_extract('invalid concurrent market row', '$') END";
  for (const [key, row] of updates) {
    const prior = indexed.get(key);
    if (!prior) { additions.push(row); continue; }
    if (sameRow(prior.row, row)) continue;
    const info = metadata(row), payload = JSON.stringify(row);
    statements.push(`UPDATE dataset_rows SET payload_json=${sqlText(payload)},source_hash=${sqlText(hashText(payload))},date_key=${sqlText(info.dateKey)},game_key=${sqlText(info.gameKey)},game=${sqlText(info.game)},market=${sqlText(info.market)},selection=${sqlText(info.selection)},result=${sqlText(info.result)},snapshot_time=${sqlText(info.snapshotTime)},imported_at=${sqlText(savedAt)} WHERE ${selector} AND row_index=${prior.index} AND ${identity(prior.row)} AND coalesce(json_extract(payload_json,'$."Updated At"'),'')=${sqlText(prior.row["Updated At"] || "")} AND coalesce(json_extract(payload_json,'$."Snapshot Status"'),'')=${sqlText(prior.row["Snapshot Status"] || "")}`);
    statements.push(assertChanged);
  }
  for (const row of additions) {
    // Check the exact incoming side under the same write lock before appending.
    statements.push(`SELECT CASE WHEN EXISTS(SELECT 1 FROM dataset_rows WHERE ${selector} AND ${identity(row)}) THEN json_extract('duplicate concurrent market row', '$') ELSE 1 END`);
    statements.push(...insertStatements(sport, dataset, [{index:1,row}], savedAt, true));
    statements.push(assertChanged);
  }
  if (!statements.length) return;
  statements.push(`INSERT OR REPLACE INTO dataset_manifest (sport,dataset,source_workbook,source_worksheet,headers_json,row_count,imported_at,source_kind) VALUES (${sqlText(sport)},${sqlText(dataset)},'turso-native',${sqlText(dataset)},${sqlText(JSON.stringify(headers))},COALESCE((SELECT row_count+${additions.length} FROM dataset_manifest WHERE ${selector}),(SELECT COUNT(*) FROM dataset_rows WHERE ${selector})),${sqlText(savedAt)},'turso')`);
  try { await pipeline(statements, true); }
  finally { invalidateScopedRows(sport, dataset); }
  logTursoIo({op:"date-scoped-upsert",sport,dataset,dateKeys:dates,rowsRead:stored.length,rowsWritten:updates.size+1,rowsDeleted:0,atomic:true});
}
