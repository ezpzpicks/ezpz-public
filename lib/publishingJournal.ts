import { createHash } from "node:crypto";
import { runTursoSql, runTursoAtomicSql } from "./tursoStore";

export type PublicationSport = "NBA" | "NFL" | "NCAAM" | "NCAAF";
export type JournalRow = { revision:number; requestId:string; payload:Record<string,unknown>; committedAt:string };
const TABLE = "ezpz_publishing_journal_v1";
const sql = (v:string) => "'" + v.replaceAll("'","''") + "'";
const ddl = `CREATE TABLE IF NOT EXISTS ${TABLE} (
 sport TEXT NOT NULL, revision INTEGER NOT NULL, request_id TEXT NOT NULL,
 payload_json TEXT NOT NULL, payload_hash TEXT NOT NULL, committed_at TEXT NOT NULL,
 PRIMARY KEY(sport,revision), UNIQUE(sport,request_id))`;
export const publishingEnabled = () => typeof process !== "undefined" && process.env.EZPZ_DB_PUBLISHING_ENABLED === "1";
export function payloadDigest(payload:Record<string,unknown>) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
export function validRequestId(id:unknown): id is string {
  return typeof id==="string" && /^[A-Za-z0-9_-]{16,120}$/.test(id);
}
let schema:Promise<unknown>|undefined;
async function initialize() {
  if(!schema) schema=runTursoSql([ddl]).catch(error=>{schema=undefined;throw error;});
  await schema;
}
/** Legacy data remain immutable; an enabled database failure must never look like zero new picks. */
export async function readJournal(sport:PublicationSport): Promise<JournalRow[]> {
  if(!publishingEnabled()) return [];
  await initialize();
  const [rows]=await runTursoSql([`SELECT revision,request_id,payload_json,payload_hash,committed_at FROM ${TABLE} WHERE sport=${sql(sport)} ORDER BY revision`]);
  return rows.map((r,i)=>{
    const payload=JSON.parse(r.payload_json);
    if(Number(r.revision)!==i+1 || !validRequestId(r.request_id) || !payload || Array.isArray(payload)
      || typeof payload!=="object" || payloadDigest(payload)!==r.payload_hash ||
      !Number.isFinite(Date.parse(r.committed_at))) throw Error("Invalid publication journal.");
    return {revision:i+1,requestId:r.request_id,payload,committedAt:r.committed_at};
  });
}
/** CAS by revision: one concurrent writer wins, never overwrite or drop a record. */
export async function appendJournal(sport:PublicationSport, previous:JournalRow[],requestId:string,
  payload:Record<string,unknown>,before?:string) {
  if(!publishingEnabled() || !validRequestId(requestId)) throw Error("Publishing not enabled.");
  const prior=previous.find(r=>r.requestId===requestId);
  if(prior) {
    if(payloadDigest(prior.payload)!==payloadDigest(payload)) throw Error("Conflicting request ID.");
    return prior;
  }
  const revision=previous.length+1, hash=payloadDigest(payload);
  // SQL's time check closes the race between application validation and commit.
  const clock="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
  const deadline=before ? ` AND julianday(${clock})<julianday(${sql(before)})` : "";
  try {
    await runTursoAtomicSql([`INSERT INTO ${TABLE}(sport,revision,request_id,payload_json,payload_hash,committed_at)
      SELECT ${sql(sport)},${revision},${sql(requestId)},${sql(JSON.stringify(payload))},${sql(hash)},${clock}
      WHERE (SELECT COALESCE(MAX(revision),0) FROM ${TABLE} WHERE sport=${sql(sport)})=${revision-1}${deadline}`]);
  } catch {
    // An uncertain write is checked, not blindly repeated.
  }
  const rows=await readJournal(sport);
  const saved=rows.find(r=>r.requestId===requestId);
  if(!saved || payloadDigest(saved.payload)!==hash) throw Error("Publication conflict or deadline; re-read before retrying.");
  return saved;
}
