# NCAAM spread probabilities v1

## Scope and provenance

Only the NCAAM collector in ezpz-public owns these decisions. The admin builder, base projection, hybrid tracking, independent total, official selections, posting jobs and schedules are unchanged. The public pages are read-only. There is no new migration, cron, external data source or dependency.

The Dec 12 EZPZ_Projection_Kit.zip has SHA-256 `aafb03df51a9062ab82f75cf23ed2b86529adc9cc10c794d742acae8ef83fa5f`. EZPZ_Projections.py has SHA-256 `4da3ef2158a3aa553f41e6a319bbb39018e67956a9c7fe8e0c5f497717d07c12`. The config contains the exact ordered market and combined spread coefficients and sigma from the scorer. No fitting step runs. The TypeScript implementation uses the existing v3 paired market flow, including ticket pressure, opposing-price damping, confirmation and recency. Conference-game status comes from ESPN's competition flag. That flag does not enter the upstream hybrid fingerprint.

The two logistic outputs are home cover probabilities. Each must independently favor the same team at 55% or higher and that team's spread handle must be strictly below 50%. Watch requires both at least 54.5%, all other filters and no Primary. Watch has no grade or record. For display, average the two home probabilities and compute home margin as sigma times the normal quantile minus the signed home handicap. Split the posted total using that margin. Independent total projections and total grades retain their original lines and logic. The score is an illustration. No moneyline or new total grade follows from it.

## Activation and rollback for the release owner

1. Verify the PR and use a normal release of ezpz-public with the new flag unset. Existing games and history stay on their assigned policies. Verify the NCAAM collector actually runs under `VERCEL_ENV=production`. Existing hybrid tracking and publishing must be available. The disable switches `NCAAM_CONFERENCE_HYBRID_DISABLED` and `NCAAM_PUBLIC_HYBRID_GRADES_DISABLED` must not be set to `1`.
2. For rollout set the server-side production environment variable `NCAAM_PRIMARY_SPREAD_ENABLED=1` and release that configuration before the desired slate. The next ordinary production collection enrolls scheduled D1 games more than 20 minutes from tip with no previous flip receipt or final archive. No page read or preview deployment can enroll games. Games first encountered inside that window retain their previous policy. Do not backfill.
3. Inspect the actual date through `/api/sport-public-data?sport=NCAAM&date=YYYY-MM-DD` and `/api/ncaam-public-data?date=YYYY-MM-DD`. Check `ncaamMarket.primarySpreads` for ordered identities, quote, forecast and seal timestamps, model outputs, grade and reason. Check `primarySpreadRecords` separately from flip records. Watch collector logs tagged `[ncaam-primary-spread-v1]` and `marketTracking.spreadDiagnostics`.
4. To stop enrollment unset the flag or set it to `0` and release that configuration. Previously assigned games finish under v1. Keep the reader in place so locked projections and records remain visible. Removing code while games are enrolled would remove their display and could re-enable flip grading. Do not run SQL repairs or rewrite old receipts.

The existing dataset_rows table holds the insert-only `ncaam_primary_spreads_v1` dataset. An Enrolled row reserves a game before the freeze. A Locked row requires the exact committed tracked forecast and all four archived ScoresAndOdds sides, matched baseline, ordered schedule, ESPN evidence, valid history, selected-side price and provenance. The database clock must be at or before T−15. The existing freeze begins at T−20. A missed decision stays unavailable. Reads expose only a preview before T−15. The stored Primary becomes visible at T−15 without a later insert. Refresh cannot promote a provisional row. Market-only projections never qualify. Prices explicitly marked assumed by the source remain labeled. No missing price is filled in. The existing independent A/B total can still publish on the same game.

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

Only two games are included from the original captures. The fixtures restore the tracker metadata, matchup proof and source fields from the corresponding original Dec 12 board. The public forecast overwrote the native quote clock. The test supplies the baseline capture time solely for that prerequisite and confirms the resulting tracked record IDs match the originals. The saved spread quotes, public split histories and expected probabilities are unchanged. Settlement and simultaneous legacy flip cases use intentionally synthetic test outcomes and lines. No replay writes to live storage.

Expected Winthrop +33.5 has 55.59% and 57.70% away cover, 11% of spread dollars, 43.35% blended home cover and Utah State 103.0 to Winthrop 71.5. Gonzaga +1.5 has 55.41% and 53.45% and receives no grade. Neither historical game can enroll through this release.
