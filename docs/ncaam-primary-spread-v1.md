# NCAAM spread probabilities v1

## Scope and provenance

Only the NCAAM collector in ezpz-public owns these decisions. The admin builder, base projection, hybrid tracking, independent total, official selections, posting jobs and schedules are unchanged. The public pages are read-only. There is no new migration, cron, external data source or dependency.

The Dec 12 EZPZ_Projection_Kit.zip has SHA-256 `aafb03df51a9062ab82f75cf23ed2b86529adc9cc10c794d742acae8ef83fa5f`. EZPZ_Projections.py has SHA-256 `4da3ef2158a3aa553f41e6a319bbb39018e67956a9c7fe8e0c5f497717d07c12`. The config contains the exact ordered market and combined spread coefficients and sigma from the scorer. No fitting step runs. The TypeScript implementation uses the existing v3 paired market flow, including ticket pressure, opposing-price damping, confirmation and recency. Conference-game status comes from ESPN's competition flag. That flag does not enter the upstream hybrid fingerprint.

The two logistic outputs are home cover probabilities. Each must independently favor the same team at 55% or higher and that team's spread handle must be strictly below 50%. Watch requires both at least 54.5%, all other filters and no Primary. Watch has no grade or record. For display, average the two home probabilities and compute home margin as sigma times the normal quantile minus the signed home handicap. Split the posted total using that margin. Independent total projections and total grades retain their original lines and logic. The score is an illustration. No moneyline or new total grade follows from it.

## Activation and rollback for the release owner

1. Verify the release in ezpz-public. The flag defaults to off. The regular collector must run under `VERCEL_ENV=production` with both `NCAAM_CONFERENCE_HYBRID_DISABLED` and `NCAAM_PUBLIC_HYBRID_GRADES_DISABLED` unset or `0`. These existing paths still supply model inputs and totals.
2. To target the Dec 13, 2026 Eastern slate, release with server-side `NCAAM_PRIMARY_SPREAD_ENABLED=1` before the first normal collection for that slate, with more than 20 minutes until the first tip. Midnight ET (`2026-12-13T05:00:00.000Z`) is the earliest allowed cutover. The first enabled production collection for Dec 13 ET or later at or after that instant permanently records the actual database UTC clock. A delayed rollout never backdates activation. The marker is insert-only. Preview deployments and page reads cannot activate or enroll.
3. Confirm one marker with the read-only query below. Check `/api/sport-public-data?sport=NCAAM&date=2026-12-13` and `/api/ncaam-public-data?date=2026-12-13` for the same games. Inspect `ncaamMarket.primarySpreads` for ordered identities, quote, forecast and seal timestamps, model outputs, price basis, grade and reason. Check `primarySpreadRecords` separately from flip records. Watch collector logs tagged `[ncaam-primary-spread-v1]` and `marketTracking.spreadDiagnostics`.
4. To pause enrollment, unset the flag or set it to `0` and release that configuration. Before the marker this leaves the original policy in place. After the marker, enrolled games finish under v1, saved grades and records remain visible, and unassigned spreads remain ungraded. No hybrid spread grades resume. Re-enabling can enroll only still-eligible future games. Keep the reader and cutover guard deployed. Do not delete the marker, backfill, or rewrite receipts.

```sql
SELECT snapshot_time AS cutover_utc FROM dataset_rows
WHERE sport='NCAAM' AND dataset='ncaam_primary_spreads_v1'
  AND row_index=0 AND market='Activation';
```

## Policy boundary and evidence

The cutover retires spread flips for all new decisions, independent of enrollment. Pre-cutover published grades and records stay on v2, including earlier games on the release date. No new v2 spread can seal or publish at or after the marker. A total previously sealed alongside a spread can still publish from the exact paired evidence. This applies even if the first tick falls between T−15 and the old provisional display deadline of T−7. A game already past that deadline before activation keeps its historical display. Both pending and final views suppress legacy spreads for new decisions. A missed enrollment or missing lock leaves the spread unavailable.

The existing `dataset_rows` table holds insert-only v1 receipts. An Enrolled row reserves a scheduled D1 game before T−20 with no previous flip receipt or final archive. A Locked row requires the exact committed tracked forecast and all four archived ScoresAndOdds sides, matched baseline, ordered schedule, ESPN evidence and valid history. Both the collector and database clocks must allow the lock between T−20 and T−15. Reads expose only a preview before T−15. A saved Primary appears at T−15. Market-only projections never qualify.

Price is optional and never enters the qualification or settlement rule. Astra spread tiles on Projections show the selected team, signed market line and absolute edge to two decimals. The UI displays “Graded Play” for the canonical Primary grade. NCAAM Projections omit total grade labels while Graded Plays retains the saved total grades. Graded Plays cards display the saved price with provenance when available and plain `-110` otherwise. The source and timestamp identify the spread line only. The display default never populates a missing price or provenance in storage, API responses or records.

Records settle the saved side at its saved line against a unique identity-matched ESPN final. A missing or inconsistent result stays pending. A zero differential is a push. Check the current UI at `/?sport=NCAAM&tab=Graded+Plays`, choose Projections, open Matchup details on mobile, then More → Records → Model and signal history.

## Offline verification

Use a clean checkout and Node 22.13+ or 24. The build runs existing source patch scripts, so use a disposable checkout. No production credentials are needed.

```sh
npm ci --no-audit --no-fund
npm run test:ncaam-selection
node --test --test-concurrency=3 tests/ncaam*.cjs tests/market-projection-ui.test.cjs tests/nba-signals-ui.test.cjs tests/football-signals-ui.test.cjs tests/matchup-context-ui.test.cjs tests/matchup-context.test.cjs tests/matchup-context-store.test.cjs tests/matchup-context-route.test.cjs tests/turso-history.cjs tests/ncaaf-edge-grades.test.cjs tests/ncaaf-play-mix.test.cjs
npx tsc --noEmit --incremental false
npm run build
```

For the optional browser smoke, use Python with Playwright and Chromium installed. The script starts the local production build, supplies responses from the actual board route tested with in-memory SQLite and blocks external requests. Use `--chromium /path/to/chromium` when providing an external executable.

```sh
boards=$(mktemp -d)
EZPZ_SMOKE_DIR="$boards" node --test tests/ncaam-primary-spread.test.cjs
python tests/ncaam-primary-browser.py "$boards"
```

The two original collector regression fixtures restore the tracker metadata, matchup proof and source fields from the corresponding original Dec 12 board. The public forecast overwrote the native quote clock. The test supplies the baseline capture time solely for that prerequisite and confirms the resulting tracked record IDs match the originals. The saved spread quotes, public split histories and expected probabilities are unchanged. The collector tests shift both games, histories and source clocks forward one day to exercise the Dec 13 ET boundary. The original Dec 12 slate is also tested with the flag enabled. Settlement and simultaneous legacy flip cases use synthetic test outcomes and lines. No replay writes to live storage.

Expected Winthrop +33.5 has 55.59% and 57.70% away cover, 11% of spread dollars, 43.35% blended home cover and Utah State 103.0 to Winthrop 71.5. Gonzaga +1.5 has 55.41% and 53.45% and receives no grade. Neither historical game can enroll through this release.

## Dec 12, 2026 Eastern replay on Projections

Select NCAAM → Projections → Dec 12. This one date shows retrospective spreads and illustrated points. A single slate disclosure explains that the blue “Graded Play” tiles show which frozen inputs would have qualified. These were never issued as Astra grades. No enrollment, publication, record, notification or editorial signal is created. Moving to Dec 13 returns to the existing prospective view. No flag or backfill is required.

The kit's final Dec 12 capture was read at 2026-12-13 02:41:27.985702 UTC. Its 91 games include 69 with a paired forecast, two market-only games (FIU and Elon), and 20 unavailable games (19 incomplete quartets and one invalid quartet). Each frozen pair has matching quote, forecast market, tracking decision and lock clocks by T−15. The fixture omits results and full market histories. It requires matching game key, date, ordered IDs and names, tip, neutral-site flag and schedule source. A missing match leaves the spread and illustration unavailable. Actual scores and independent totals continue to come from the selected board.

| Dec 12 qualifier | Event | Quote and forecast, UTC | Market / combined | Spread money | Fair spread | Away / home |
|---|---|---|---|---|---|---|
| Washington State +5.5 at UNLV | 401924915 | Dec 12 20:25:07.739 | 56.02% / 56.08% | 24% | +3.69 | 75.9 / 79.6 |
| Yale +8.5 at UC Santa Barbara | 401924747 | Dec 13 00:40:14.700 | 55.10% / 56.01% | 47% | +6.84 | 65.3 / 72.2 |
| Winthrop +33.5 at Utah State | 401925714 | Dec 13 02:41:03.055 | 55.59% / 57.70% | 11% | +31.51 | 71.5 / 103.0 |

### Offline reproduction

The script requires the exact original private kit. It verifies the ZIP and Python hashes listed above, runs the shipped scorer with previews disabled and prints the small display fixture. The optional original folder contains the unmodified HTTP bodies named in the kit's source hashes. The script checks those hashes and requires identical outputs. No build, collector or page request runs this script.

```sh
python scripts/replay-ncaam-2026-12-12.py "$KIT" > /tmp/astra-replay.json
cmp /tmp/astra-replay.json app/data/astra-2026-12-12.json
# Optional with the original HTTP bodies and a local production build
python scripts/replay-ncaam-2026-12-12.py "$KIT" --original "$CAPTURE" | cmp - app/data/astra-2026-12-12.json
boards=$(mktemp -d)
EZPZ_SMOKE_DIR="$boards" node --test tests/ncaam-primary-spread.test.cjs
python tests/ncaam-primary-browser.py "$boards" --dec12 "$CAPTURE/board.json"
```

### How the trend inputs enter Astra

The upstream tracker in `lib/ncaamMarketTracking.ts` still adds a signed hybrid adjustment to the base margin and separately adjusts the base total. For the Astra spread, `scoreSpread` in `lib/ncaamPrimarySpread.ts` and the kit's `score`, `combo` and `projection` use two logistic estimates. Both use line movement, ticket and handle levels and changes, pressure, divergence, confirmation, range and other market context. The combined estimate also uses the baseline relative to the line, team ratings and player inputs. It retains the signed hybrid adjustment divided by three as one feature, plus the direction of a crossing when the original absolute edge was at least one point. The derived home handicap is the posted home handicap minus sigma times the normal quantile of the blended home cover probability. The posted total splits the implied points. It does not replace the independently adjusted total or its original grade.
