# NFL Astra • Sunday, December 13, 2026

**Release state** — off by default. The reviewed context is valid only for this Eastern date. Model grades and projected scores belong to the NFL Projections and Graded Plays views. The editorial process still owns official picks. No change to props, trackers, historical records, NCAAM, notification delivery, scheduling or settlement. Treat this as a prospective evaluation. A historical scorer replay establishes calculation parity only.

## Artifact and inference

The source is `EZPZ_NFL_Line_Research.zip` from the December 12 NFL line study, answer `e5fc0008-9960-56e5-b90a-c78f3b0dafbe`. The export checks the whole package and its manifest, then copies only the fits selected by `score.py`. There is no training path on the site.

| Input | SHA-256 |
|---|---|
| Study ZIP | `b0a5e4cb32173706a309468102bbccef45926d4a74b4b96d369fcfd54c86d51b` |
| data/nfl-astra-v1.json | `e1c1e3342ad4015f3a4af50a3e9ae7d04b20a301ce3f17be755ebfa9ab6555b6` |
| data/nfl-astra-week14.json | `3acfb7a0273c13d68d229086b104f7db7a53517df289a5c3ac4dbbd6c1a8465e` |
| tests/fixtures/nfl-astra-parity.json | `af2c8fff190c8d879c3edd474a7a4ff25d3fb529de8d8020ac0298ee28361295` |

The 2026 line priors use 2003–25 fits. Use `fixed_s.longname = all_cover` and `fixed_t.longname = key_cover` from the corresponding `long_fit` files. Each uses a quarter of the prior log odds plus four team adjustments (size, bands, curve, matchup) fit on 544 games in 2024–25. Average the four logits. Spread stops at this pool. Total adds only `fixed_t.flow.support` fit on the 101 eligible games through Week 8 of 2026. Earlier rolling fits belong to their historical folds. Neither the early test-fold fits nor the exploratory reversed rule are eligible for Sunday.

- Use the signed home handicap H and paired total T. Market margin is −H. Positive changes favor home or Over. Convert the home/Over conditional probability p to a signed points change via inverse normal CDF times the market-specific scale in the artifact. Projected margin and total start at −H and T. Home and away scores split total plus or minus margin.
- Spread qualifies at absolute unrounded change **≥ 1.5**. Total qualifies at **max(p, 1−p) ≥ 11/21** (0.5238095238095238 in JS). Equality qualifies on both. A displayed 52.38% alone cannot decide a total. Persist signed edges and display their magnitudes. Each qualifying market gets one Primary label. There are no other grade bands.
- A model tie at p = 0.5 selects no side. A tied result against the signed handicap or total is a push. At pick’em a tied score pushes. The frozen table supplies separate whole-number push mass by absolute line. Fractional lines use zero. Conditional win and loss probabilities are multiplied by one minus the push mass. No price enters inference. The study's −110 convention fixes the total gate and makes no assertion about available odds.

## Source contract

| Input | Construction and rejection conditions |
|---|---|
| Game | Join Eastern day, Week 14, regular season 2026, ordered teams, native nflverse ID, exact ESPN event, kickoff instant and neutral status. Recheck the ESPN scoreboard at sealing and publication. Reject swaps, duplicates, invalid times, in-progress games and conflicts. The Rams use LA in the native ID and LAR in the team field. ESPN WSH maps to WAS. |
| Rest, division and prior form | Pin [nflverse schedule](https://github.com/nflverse/nfldata/blob/master/data/games.csv) rest and division, cross-check rest with last completed game and neutral site with ESPN. Use all 193 completed rows of the package's `in/q.csv` through December 7. Exclude all Week 14 games, including Thursday. For each of the previous 3 and 8 games compute team-oriented margin, margin minus market, its sign, expected margin and absolute error. Use home minus away means for the first four and average the two mean absolute errors. Only the spread prior uses these lags. |
| Team components | Read a unique native `daily_slate` and its exact `nfl_auto_runs` receipt by game, date, policy, phase and build time. Check input digest agreement, version, raw model JSON, locked parameter hashes, week, neutral, rest difference/sum, overlapping feature values and weekly input cutoff December 10. Replay the original spread regression, total tree and total regression within 1e−8 on the original lines. Recompute all three on the synchronized quote, changing market margin, absolute line and total minus 45 together. No rounded slate projections enter the model. |
| Availability | Require a same-day builder, dated weekly input (≤36 h at build), ESPN depth (≤15 min), a named QB slot per team, and a native game quote (≤90 min). A final requires the pregame phase within 90 minutes of kickoff and both RotoWire inactive lists observed within 15 minutes of that build. The early phase can provide a pending card only. The receipt proves the QB used by the builder, not a guarantee of who takes the first snap. There is no extra QB, injury or weather coefficient. |
| Market | Require four ScoresAndOdds `weekly_market_trends` rows for one game, matching the public trend rows and weekly display. Use opposite signed spreads, identical positive totals, same time/status, shares from 0 to 100 paired within one point, and at least two four-way observations. Use native raw histories. Preserve the source odds separately from display odds. A blank tick stays null even when the legacy display shows −110. No substitute book, price signal, money cutoff or spread flow is used. |
| Total pressure | Reconstruct the ordered Over/Under pair path through the chosen observation, using the archive's 1.01 historical sum tolerance. Use Over line moves and changes in handle and tickets divided by 10. Apply the two-hour half-life from last split change, one-hour response until next split change, divergence weights, damping, immediate and delayed confirmation from `flow.py`. The six weights are 1, 2, 1, 0.5, 0.5 and 0.25. Preserve raw pressure and the one-point floor for nonzero moves at or above 1e−9. The five support inputs are raw/2, share gap/20, direction of agreement, sign after a crossing of the old twice-adjusted baseline, and baseline direction when backed by total movement. |
| Other transforms | `lib/nflAstra.ts` implements the archive's centered/scaled design, rest clipped to 4–14, division and week interactions, signed 2.5/3/3.5 and 6.5/7/7.5 flags and 10+ size. Team terms use scoring and home field, passing/rushing EPA, offensive pace, rest, division and 3/7 flags. The old 3.5/4 and 7 boundaries are feature inputs only. Clip design, team and support terms to ±3, ±2.5 and ±2 respectively. |

The upstream independent inputs are derived from [nflverse](https://github.com/nflverse/nflverse-data/releases/tag/pbp) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The committed context contains derived features. No outcomes appear in the parity cases.

## Sunday preflight

Read-only check around 11:34 p.m. ET December 12. The [ESPN day](https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=20261213&limit=1000) and the [dated slate](https://ezpzpicks.com/api/slate-history?sport=NFL&date=2026-12-13) showed 13 scheduled games and no native Sunday builds. The [weekly display](https://ezpzpicks.com/api/football-weekly-market?sport=NFL&week=Week%2014&compact=1) had 52 sides. Replaying public quote fields at their observation time gave 12 matching clocks and one conflict. This check cannot certify the underlying database rows, morning builds or final locks. All games require fresh receipts.

| ESPN | Away @ home | ET | Rest days away/home | Division | Weekly clock |
|---|---|---|---|---|---|
| 401873110 | ATL @ CLE | 1:00 pm | 7/7 | No | Agrees |
| 401873111 | CHI @ MIA | 1:00 pm | 7/7 | No | Agrees |
| 401873112 | DEN @ NYJ | 1:00 pm | 7/14 | No | Agrees |
| 401873113 | HOU @ WAS | 1:00 pm | 7/7 | No | Agrees |
| 401873114 | IND @ PHI | 1:00 pm | 14/7 | No | Agrees |
| 401873115 | NO @ CAR | 1:00 pm | 7/7 | Yes | Agrees |
| 401873116 | TB @ BAL | 1:00 pm | 7/14 | No | Agrees |
| 401873117 | TEN @ DET | 1:00 pm | 7/7 | No | Agrees |
| 401873119 | KC @ CIN | 1:00 pm | 10/7 | No | **4:25 pm conflict** |
| 401873118 | LAC @ LV | 4:05 pm | 7/14 | Yes | Agrees |
| 401873120 | LA @ SF | 4:25 pm | 10/7 | Yes | Agrees |
| 401873121 | NYG @ SEA | 4:25 pm | 7/6 | No | Agrees |
| 401873122 | BUF @ GB | 8:20 pm | 7/7 | No | Agrees |

The [league notice](https://media.nfl.com/news-and-releases/week-14-schedule-change--chiefs-bengals-to-1-p-m--et) moved KC at CIN to 18:00 UTC. This change and [admin draft #91](https://github.com/ezpzpicks/mlb-mobile-admin/pull/91) bind only that verified schedule change on new intake. Require refreshed four-side rows, the correct ESPN time and a corresponding native build before accepting either market. Never repair a saved grade by changing the time.

## Preview, reviewed activation and rollback

1. Review this branch on top of public #309 and the companion admin clock change. Leave the flag unset until review. A nonproduction preview may use `EZPZ_NFL_ASTRA_MODE=preview` with read-only access to the existing tables. The dated GET below does no writes. It requires the actual Eastern day and available fresh inputs for pending projections. Do not invoke authenticated crons for a preview. Use the offline browser fixtures below for earlier visual checks.
2. After approval, release the reviewed admin and site revisions through their normal channels, preferably before the 8 a.m. ET builder window. Use `EZPZ_NFL_ASTRA_MODE=live` only with `VERCEL_ENV=production` and the existing master disable `EZPZ_NFL_GRADED_PLAYS_DISABLED` unset or 0. Use the revision that contains the reviewed changes when inspecting readback. There is no manual activation endpoint. The normal authenticated NFL market discovery writes an activation on December 13. No cron or frequency changes.
3. Confirm the response date, deployment revision, policy `nfl-astra-line-v1-2026-12-13`, both hashes, activation time and `preview=false`. Inspect all 13 IDs, including 401873119. Confirm each build, quote and kickoff, pending expiry and any reasons in `unavailable`. Pending projections use the saved board and can expire or fall out of grade. No stale projection or legacy grade is used to fill a missing Astra decision. Recheck pregame phase and inactive evidence after T−90. An early pending row cannot become final on its own.
4. To roll back, unset the mode or set it to `off` on this revision and use the normal release mechanism. Unpublished games return to the legacy writer and display. The master switch `EZPZ_NFL_GRADED_PLAYS_DISABLED=1` pauses new grades. Existing published decisions stay pinned in their respective datasets. Keep the versioned reader for history. Do not delete rows, rewrite an activation, migrate old records, run a catch-up cron or backfill missed games. Later slates retain their existing behavior until a separate reviewed context is added.

### Dated readback

```sh
curl -fsS 'https://ezpzpicks.com/api/nfl-graded-plays?date=2026-12-13' |
  jq '{date,revision,policy,enabled,preview,activatedAt,hash,contextHash,
    pending:[.pendingAdjustedGrades[] | {gameId,nativeId,tipoff,confirmedAt,expiresAt,
      build:.evidence.builder,homeLine:.evidence.homeLine,total:.evidence.total,projections,markets}],
    locked:[.decisions[] | {gameId,policy,tipoff,confirmedAt,sealedAt,publishedAt,proof,markets}],
    unavailable}'
```

Use the corresponding preview host before release. Cross-check the dated slate, the saved NFL board and Projections and Graded Plays. Every locked row includes the original two projections, even when neither market qualified. Count `markets` for Primary labels. The dated readback can contain earlier legacy decisions, which have their original grades and no Astra projections. Empty results before the scheduled run prove no activation or grade by themselves.

### Pregame evidence

The existing public snapshot seals at T−21 through T−15. The independent market discovery validates that seal before refreshing, at T−15 through T−12. Both depend on database time. Sealing requires an observation inside the same window after activation and after the verified pregame build. Reject a changed source, missed window, stale or conflicting quote, stale availability, mismatched schedule, score or missing proof. Publication cannot take a later quote. A matching seal alone does not make a published decision.

| Kickoff ET | Games | Seal ET | Publish ET |
|---|---:|---|---|
| 1:00 pm | 9 | 12:39–12:45 pm | 12:45–12:48 pm |
| 4:05 pm | 1 | 3:44–3:50 pm | 3:50–3:53 pm |
| 4:25 pm | 2 | 4:04–4:10 pm | 4:10–4:13 pm |
| 8:20 pm | 1 | 7:59–8:05 pm | 8:05–8:08 pm |

Append only in `dataset_rows` under `NFL / nfl_astra_full_game_v1`. Unique event checks guard both directions against `nfl_public_full_game_grades_v1`. Pin the source row digests, native receipt hash, model and context hashes, team and market timestamps, both signed sides, raw and displayed price fields, chronological paired total path, feature vector, logits converted to points and both immutable decisions. Recheck source bytes at write time. Validate the sealed payload, hash, event, clock, path and recomputed decisions on read. The public response omits the full tick path. No grade writer runs in a public GET. No pick, record, player or posting system consumes a new decision automatically.

## Verification

With the exact archived inputs, export in a clean checkout using Python 3.12. The scoreboard JSON is the Dec 13 ESPN day linked above. The nflverse games CSV is the pinned input from the independent NFL study. A changed raw schedule file must fail the export. The derived files are committed, so deployment does not fetch these artifacts.

```sh
python scripts/export-nfl-astra.py /path/EZPZ_NFL_Line_Research.zip /path/espn.json /path/games.csv
git diff --exit-code -- data/nfl-astra-v1.json data/nfl-astra-week14.json tests/fixtures/nfl-astra-parity.json
npm ci --no-audit --no-fund
NFL_ASTRA_TEST_FIXTURE=/tmp/astra.json node --test tests/market-projection-nfl*.cjs
npx tsc --noEmit
npm run build
python tests/nfl-astra-browser.py /tmp/astra.json --chromium /path/to/chromium
```

Node 24 runs the SQLite and calculator tests. The browser test requires Python Playwright and uses a loopback production build with requests intercepted. It checks both, neither and single-market qualifying states, a smaller total edge, details access, pending expiry, mismatched identity, tampered hash and overflow at 390 and 1280 pixels. The replay tests check all 73 paired examples (146 outputs) against the ZIP's frozen scorer. Do not treat test fixtures or a prior research record as published Sunday history.

## Daily context preflight

Run `python3 scripts/nfl_astra_context.py /path/to/EZPZ_NFL_Line_Research.zip` for a read-only check of the current Eastern date. It reads the dated ESPN scoreboard and nflverse schedule, validates event ID, ordered teams, kickoff, regular-season week, neutral site, division and rest, and computes the original 3- and 8-game lag inputs. Its JSON output includes the observation clock and SHA-256 of each schedule response. Empty days and completed slates yield a null context. Coverage or clock conflicts raise an error. Run `python3 tests/nfl-astra-context.py` for the date, rollover and exclusion regressions.

This is an operator preflight. The runtime recognizes the immutable December 13 pilot and December 14 PIT–JAX contexts. The research ZIP authenticates history through December 7 for Week 14. Later weeks require all intervening completed games with their original synchronized pregame market margin. The preflight checks every historical event and final against the season schedule and holds an incomplete history. The schedule's spread column can differ from that pregame market. The source-file digests in stdout identify the inputs inspected; publication still requires a frozen, verified context, the native builder receipt and paired market evidence under the existing deadlines.

### December 14 controlled release

The existing NFL snapshot and market-discovery schedules select the Eastern date independently for every invocation. The registered Monday artifact pins the original study history, the 20:12:21 UTC fixture review, both schedule digests, and the native Week 14 component cutoff of December 10. Activation is written on the database clock after release and binds the date and context hash. A pending quote must follow activation. A pre-existing legacy decision closes its game. The former December 13 activation representation remains readable exactly as issued.

Release with the existing production Astra live mode. Inspect the dated NFL graded-plays API for the new revision, December 14 date, matching context hash and actual activation time. The authenticated preview supports the existing preview mode only. Wait for the ordinary refresh and verify both spread and total against a fresh matching receipt. The Pittsburgh game starts at 8:15 p.m. Eastern; a late deployment cannot backfill activation, seal or publication. The service may legitimately return an unavailable reason even with the correct context. The unchanged master pause and live-mode rollback still apply.

On unregistered dates after the pilot, live mode holds new model decisions; existing published records remain accessible. There are no activation or grade writes for those dates. The original point regression and total tree alone cannot certify Astra probabilities. Automatic weekly context ingestion, including freezing original market margins for all games regardless of grade eligibility, is tracked in [issue 353](https://github.com/ezpzpicks/ezpz-public/issues/353).
