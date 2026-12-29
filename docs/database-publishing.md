# Database-backed Work publishing (v1)

This release adds an append-only Turso journal independent of the website code.
Existing Git review ledgers stay as immutable historical seed data; **no**
historical record is rewritten, deleted, regraded, or seeded into a new era.
New entries are merged with exact original records on every public read.

## Release and access

- Initially deploy with `EZPZ_DB_PUBLISHING_ENABLED` unset: legacy read behavior,
  no writes. Exercise preview parity and existing public records first.
- A dedicated, randomly generated 32+ character server-only
  `EZPZ_PUBLISH_TOKEN` is required; never reuse a cron key or put this value in
  Git, publicly visible URLs, test logs, chat, or client-side code. Provision in
  production Vercel Secrets and an authorized publisher's protected credential store only. A mode-0600 credential file in the publisher's isolated private execution environment is acceptable when no secret manager is available; never place it in the repository or shared workspace.
  The API is disabled unless the production deployment has
  `EZPZ_DB_PUBLISHING_ENABLED=1`. No preview can write.
- Before enabling, confirm the intended production database and commit; keep
  `EZPZ_PUBLISH_WRITES_DISABLED=1` during read-parity verification. Enable the
  writer only after a clean read-only check. The database is existing Turso,
  and the new table is created idempotently. There is no data deletion, bulk
  copy, new service, or change to model qualifications.
- After the first accepted database write, **do not roll back to a
  Git-only reader or turn off the database read flag**, since that would hide
  accepted records. Pause writes with the separate writes-disabled flag and
  retain the DB-aware reader. Repair forward; preserve the journal.

## Authorized publisher contract

POST `/api/internal/publish-work-pick` with bearer token and
`{sport, requestId, payload}`. Use one stable unique requestId per exact
operation. A retry with the identical payload is idempotent; a conflicting or
uncertain write requires readback, not an overwrite. Validate Work provenance
from the original signed message yourself before submission. Structural
source/identity checks are not authentication of a ChatGPT message. Do not
submit an approval-denied or unsupported prior batch through this endpoint.
No automatic X or wagers.

- `manual-publish`: `{kind,workMessage,eventId,policy,pick}`. Existing reviewed
  approval row schema, exact numeric line, valid Work message URL, current
  saved qualified grade at matching date, game, ordered teams, side and line.
  Positive odds or negative price no worse than -140; known prices cannot
  be omitted. This route performs an independent canonical grade check.
- `prop-publish`: `{kind,workMessage,decidedAt,finding,quote,pin,official?}`
  for NBA. The NBA pin is date|eventId|playerId|market|receipt. For NFL omit
  pin, instead include the signed `selection`, `espnEventId`, and
  `espnPlayerId`. Use exact current existing editorial schemas; no guesses
  about membership or timestamps. The server validates the append,
  pregame game/player identity, original named-book quote, Work final
  decision, price, and exact optional official designation.
- `prop-designate`: `{kind,workMessage,official,espnEventId?,espnPlayerId?,currentPrice,priceBook,priceSource,priceObservedAt}`
  for a Work-selected ordinary prop already on the board. Must be the exact
  original pinned receipt; not a new prop or substitute line.
- `prop-confirm`: `{kind,id}` after an official prop submission. The server
  fetches the public production result and verifies exact contract,
  source, state and time (not a caller-supplied readback timestamp).
  A confirmed official listing remains visible after kickoff; an
  unconfirmed listing does not qualify for permanent official records.
- `manual-settle` (NFL only): `{kind,receipt}` for a uniquely identified,
  pending database-published full-game approval. Supply the original approved
  pick ID, ESPN game ID, date and scheduled start, ordered team names and actual
  final scores, observed final timestamp, exact ESPN summary URL, and exact
  official NFL gamebook PDF URL. Include `actualGameTime` only when the league
  documents a different kickoff within five minutes. The server re-fetches and
  confirms both independent sources, rejects conflicts or finished approvals,
  and appends a separate immutable final receipt. The existing settlement
  engine computes the W/L/P; the caller cannot set a result or change the
  original line, odds, sources, or approval. This does not create a new pick.
- `prop-settle`: `{kind,final}` for NBA, `{kind,final,result}` for NFL; reuse
  existing editorial and NFL analyst result schemas. Verify exact pinned
  receipt and authoritative final statistics; no post-tip pick creation or
  fabricated final. Unverified, inactive or unresolved cases remain pending
  rather than being incorrectly settled. Full-game official results normally use the verified saved schedule;
  the exact NFL manual-settle receipt is a separate, conflict-checked fallback
  for database-published approvals only.

Each successful write is validated first, committed atomically under a
compare-and-swap revision and database clock, and checked by persistent
request ID and digest. The public API returns the accepted record via the
same routes as before. Require readback of exact public ordinary/official
row before reporting publication. No changes to Work scheduling, model
criteria, odds cap, or X deduplication.

## Verification

Run `node --test tests/database-publishing.test.cjs` and the existing manual,
NBA scouting, NFL analyst, editorial settlements and official prop suites.
The new test uses only synthetic records and an isolated in-memory SQLite
database, never a live pick. Verify exact historical Dec. 22 Jenkins receipt,
settlement and official record count preserved. Do not create a fictitious
production test pick; the first genuine independently approved Work pick
is the end-to-end live test. Test unauthorized/disabled responses and read
parity first. Authenticated GET of the publishing endpoint reports readiness, write state and committed revisions without creating picks.
