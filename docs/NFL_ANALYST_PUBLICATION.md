# NFL Analyst Picks — site-only editorial release

The production deployment inspected on November 30 was Vercel project `ezpz-public`, GitHub `ezpzpicks/ezpz-public`, branch `main`, base `af80d821e84b41a7fd7a66366f8260194818513c`. Existing More navigation already has one NFL Player Props item. The public entry is `/?sport=NFL&tab=Player+Props`; pass `date=YYYY-MM-DD` for an Eastern game date. The existing `data/manual-ezpz-picks.json`, `lib/manualEzpzPicks.ts`, and `/api/ezpz-picks` serve official selections with social posting eligibility and team-score results. Their delegation/settlement contracts do not describe these player props. This feature uses the same reviewed Git publication pattern with a distinct ledger and read-only route. There is no remote write endpoint or new permission.

## First release

Ship the redesign with the new findings ledger empty. Preserve any deployed selections and results. Recheck the live production SHA and reconcile intervening changes before release. The existing official-launch workflow's path filters do not cover the new analyst ledger. Run the analyst checks explicitly. Use the ordinary repository review and Vercel production promotion path. Verify the GET and the phone page after promotion. No branch protection, deployment gate, cron, webhook, trading or social integration was changed. This checkout does not prove that the releasing identity has access to merge or promote.

## Editorial append

The selection ledger accepts explicitly site-authorized, manually reviewed, qualified exact-line picks. Keep the working watchlist and private notes outside this public repository. Publish only individually reviewed watch findings using the separate process below. Review author identity, dated source content, sample, credited stat definition, official schedule and roster identity. Numeric validation cannot authenticate an analyst's evidence or sportsbook quote. The exact market and side must still be available at review and at release. Use a conservative expiration backed by the observed quote's validity; reverify a fresh line when needed. A quote reference is required even if no odds are attributed. Allowlisted market labels appear in lib/nflAnalystLedger.ts.

1. Start from the current released main. Prepare one selection event using the Selection contract in lib/nflAnalystLedger.ts. Use a canonical nflverse event ID and GSIS player ID; copy the independent quote contract with the same event, player, team, kickoff, market, side and numeric threshold. Supply the public line reference/time, expiry, signed American odds and named book when available, public scouting reference/time and numeric sample, a concise rationale, named reviewer and truthful review time. The analyst is ChatGPT. Reconcile the source documents manually. Tests show the complete shape using fictitious data.
2. With Node 24, run `node scripts/append-nfl-analyst.mjs /path/to/reviewed-event.json`. The local command verifies and atomically appends a single event under an exclusive lock. A duplicate or opposite side on the same game/player/market, changed existing event, stale quote, late selection, unsupported field, or mismatched quote is rejected. If a crashed writer left a lock, verify no writer is active and inspect the committed ledger before clearing it.
3. Review the one-event Git diff. Extract the deployed ledger with `git show DEPLOYED_SHA:data/nfl-analyst-ledger.json > /tmp/deployed-nfl-analyst.json`. Run `node scripts/check-nfl-analyst-append.mjs /tmp/deployed-nfl-analyst.json data/nfl-analyst-ledger.json` **immediately before promotion**. Serialize releases and compare against the then-live commit. A normal static Git deployment cannot independently attest to its first public visibility or prevent an operator from bypassing the CLI. Skip promotion if kickoff or expiry can arrive before the site serves the row. The Git-reviewed ledger method needs adequate release lead time.
4. Through the authorized site release path, publish the reviewed ledger change. Read back `GET /api/nfl-analyst-picks?date=YYYY-MM-DD` and verify the selection ID, official date/game, player, exact market/side/line, attributed odds if any, both source timestamps and reviewer. Open NFL → More → Player Props and verify the same card. The dated pick persists after kickoff as Awaiting result, with its recorded quote. No later line movement changes it.
5. Append a new result event against the same ID, event, player and market only after a verified final player statistic is available. Record source, final status, author and timestamp. A confirmed no-action settlement takes a null actual and an explicit documented void reason. A numeric zero is an actual. Equality pushes. No inferred DNP, synthetic odds, ROI or net units. This first version accepts one final settlement per contract; adjudicate corrections separately before extending the ledger.

## Curated matchup finding

Use the Finding type in lib/nflEditorialFindings.ts. First identify a pregame defensive weakness against the same position, play type or threshold; then document why the opposing player's role can benefit. The defense and usage blocks each require one to three concise metrics, each with its measured value and sample, plus a dated public source for the block. A league rank must include its actual comparison count. Preserve denominators, scope and statistic definitions. Where sources differ, select compatible metrics supported by the cited reference. Explain the largest caveat. Sources, timestamps and truthful comparisons require editorial verification.

Assign a qualitative A+ through C grade from the supported list. Strong means the documented role and defensive weakness align. Conditional identifies a meaningful dependency. These are editorial judgments about matchup fit. Assign rank 1–12 within the game; only publish findings worth calling out. Do not fill unused ranks. Each reviewed finding needs a unique finding ID and canonical event, team, player and market, a review time before kickoff, and a reviewer. It contains no side, quote, odds, result or private fields.

Use the same local append command with kind `finding`. It selects data/nfl-editorial-findings.json; picks and results continue to use their original ledger. Compare each changed ledger to its deployed prefix immediately before publication. For a findings comparison pass `finding` as the third argument to scripts/check-nfl-analyst-append.mjs. Verify the dated GET and the ranked mobile view after approval. A finding alone displays Watch / No confirmed line and never enters pick or result totals. If a reviewed line arrives, append a selection using the existing process. Exact event + player ID + market links the records on the page. They appear once and only the selection can settle. Add the finding alongside a new pick when showing its matchup grade. A historical pick without scouting metadata retains its recorded evidence with no inferred letter grade.

## Images and tests

Ryan authorized reuse of ESPN NFL player headshots. The read route uses the football site's team roster cache, exact normalized full name and a unique ESPN athlete ID. Only the established HTTPS ESPN NFL player-image path matching that athlete ID is accepted. No portraits are copied. An absent/ambiguous match, unrecognized host, lookup failure or broken image falls back to initials (or an already-approved local portrait). Empty dates initiate no roster requests.

Run Node 24 tests for nfl-editorial-findings, nfl-analyst-ledger, nfl-player-props, manual-ezpz-approval and manual-ezpz-settlement, the TypeScript check and the production build. Run tests/nfl-analyst-phone.py with Playwright; set CHROMIUM_PATH if necessary. The temporary site uses synthetic findings and a synthetic no-price pick, and only the temporary copy redirects ESPN to a local roster fixture. It checks navigation, keyboard controls, empty dates, exact-line linkage, evidence tables, mobile width, absence of model requests, portrait failure and cache reuse.

## Authorized practice replay for Sunday, November 29, 2026

The sole retrospective exception is a complete ten-game review of this Eastern slate. The historical read route is `/api/nfl-analyst-picks?date=2026-11-29`; the public page link is `/?sport=NFL&tab=Player+Props&date=2026-11-29`. Ordinary selections and future findings keep their original pregame checks. The separate archive accepts a single immutable reviewed report. No market line, odds, projection, side, result or private field is accepted on a practice angle. `market` describes the angle's stat family; it never signifies an observed line.

The exact schema and schedule are in lib/nflPracticeReplay.ts. Submit a single report object or a one-element report array. Report fields are mode (retrospective-practice-replay), date, generatedAt (actual generation time), reviewer, historyThroughWeek (11), targetGamesExcluded (true), and games. Include each of the ten scheduled event IDs once, its exact kickoff, and findings. When findings is empty, supply passReason with a public evidence-specific explanation; otherwise omit passReason. Each finding contains playerId, player, team, market, angle, grade, support, rank, why, caveat, defense and usage. The two evidence blocks contain source (HTTPS), asOf (pregame cutoff), retrievedAt (actual retrieval, which may be later), and one to three metrics with label, value, sample and optional rank plus outOf. A reviewer must audit the underlying pregame-only calculation: timestamps and the report attestation alone cannot detect retrospective text or mislabeled stats.

**Release sequence**

1. Promote the verified code with data/nfl-practice-replays.json still containing an empty array. Verify that the dated route returns replay null before the data release.
2. In a clean checkout of that released revision run `node scripts/append-nfl-analyst.mjs /path/to/publish-replay.json`. The only data diff should be data/nfl-practice-replays.json. The reviewed real payload and private supporting work are outside this feature commit.
3. Extract the released archive using `git show DEPLOYED_SHA:data/nfl-practice-replays.json > /tmp/deployed-nfl-practice.json`. Run `node scripts/check-nfl-analyst-append.mjs /tmp/deployed-nfl-practice.json data/nfl-practice-replays.json practice`. Compare the proposed archive with the approved source, reviewing game IDs, evidence timing and total published angles.
4. After authorized promotion of that single ledger diff, GET the dated endpoint. Verify the full replay matches the supplied review (including generatedAt, reviewer, all ten event IDs and all 25 angles for the supplied payload). The existing picks and live finding records should be identical before and after. On the dated public page confirm the retrospective label and generation time, ten game groups, ranks, grades, caveats, sources, player-usage and defense tables, and absence of result grading for the replay.
5. The phone/browser test accepts `PRACTICE_FIXTURE_PATH=/absolute/path/to/publish-replay.json` and `CHROMIUM_PATH=/path/to/chromium` for readback in a disposable site copy. Run tests/nfl-practice-replay.test.mjs for coverage, exclusion attestations, evidence dates and immutable historical scope.

## Hourly source observations

Use data/nfl-prop-observations.json for additional observations on an already reviewed game or exact player-market angle. The app reads this ledger. Hourly research and publishing run separately. Never add weather or markets to the retrospective archive. Append one JSON object with Node 24:

    node scripts/nfl-prop-observation.mjs append /path/to/observation.json
    node scripts/nfl-prop-observation.mjs check /path/to/deployed-observations.json data/nfl-prop-observations.json

Use [] as the deployed prefix for the first release if that file is absent at the deployed SHA. Serialize promotions and run the prefix comparison immediately before publishing. Check the dated GET's observations array and the mobile card. Existing selections, results, findings and practice archives stay separate.

Common fields: kind, eventId, kickoff, source (public HTTPS), observedAt (review time), and receipt (stable identifier of the original capture). Reuse the same ID for the same cached content. No observation means no row; never carry a quote forward as an hourly check.

Weather fields: venue, roof (outdoor/open/closed/dome/unknown), issuedAt, validFrom and validUntil. The forecast interval must contain kickoff. Optional temperatureF, windMph, gustMph and precipPct must come from that interval. Any impact statement requires impactSource. The reviewer verifies venue, roof and units. Closed roofs and domes hide outdoor values. Only the latest qualifying forecast is displayed.

Market fields: playerId (GSIS), market, book, designation (main), status (verified-main/reported-main/closed/unavailable), optional thesis (Over/Under), optional capturedAt, and threshold only for available main quotes. Optional overOdds and underOdds must be signed American prices from that source. If the main designation or book attribution is uncertain, withhold the threshold. Label aggregator reports as reported. A repeated cached capture cannot corroborate. Compare verified main thresholds within a book only. A closure or outage resets the baseline. Green agrees with the thesis, red opposes; odds changes alone never trigger an arrow. Market observations do not promote a watch.

### Official NFL Out withdrawals

From the exact production prefix with Node 24 and project dependencies installed, run:

```sh
node scripts/nfl-withdrawal.mjs append EVENT_ID GSIS_ID
```

Use the canonical scouting event and GSIS ID. The command derives the league’s weekly report URL. It checks the ordered matchup, Eastern game date and kickoff time, team table, unique full player name, NFL profile link and explicit **Out** in the Game Status column. The reviewed finding binds this identity to the GSIS ID. If the report is unavailable, ambiguous, or lists only a practice designation or uncertain game status, hold the withdrawal. A team article or screenshot alone is outside this command’s supported evidence.

Publish only the appended record in `data/nfl-prop-withdrawals.json` through a serialized PR. CI verifies the deployed prefix and independently reads the official report. Check the READY dated preview, then immediately before expected-head merge run:

```sh
node scripts/nfl-withdrawal.mjs check EVENT_ID GSIS_ID
```

Verify the dated production API and NFL → More → Player Props. The live scouting finding and its attached quotes are suppressed for this event. Weather, separate official selections and settlement, and archived practice replays retain their own records. Reinstatement requires manual review of an official correction and a separately reviewed append-only change. Retain the original withdrawal.
