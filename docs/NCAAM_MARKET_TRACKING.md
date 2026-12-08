# NCAAM market tracking

The v0.17 projection layer applies the approved balanced v3 market-flow rules to the captured v0.16 team baseline. Ordinary split pressure starts at 25% weight with a flat line, increases continuously to 62.5% at one supporting point and full weight at two points. Money/ticket divergence retains its 75% starting weight. Line movement remains independent. The one-point nonzero floor and four-point spread / six-point total caps remain fixed.

The existing authenticated basketball collector saves each changed forecast as an immutable row in `ncaam_market_projection_updates` after saving its paired line/split observations. No separate schedule or resource is added. Public reads remain read-only. A scoped cache is invalidated after dataset writes so the model uses this tick's observations immediately.

The first deployed collector tick inserts one immutable activation timestamp in `ncaam_market_projection_activation`. The graded ledger preserves every pre-activation A/B forecast at its captured side and quote. Later underlying-baseline A/B fields cannot become new graded bets. The new projection layer is always Ungraded; it cannot cast an A/B model signal. Full Slate displays the adjusted score, fair spread, total and market adjustment summary.

Each update saves its baseline record ID, original scoring proof, quote/split histories, parameters, contributions, input digest and publication time. Clock-only refreshes are idempotent. Histories are recomputed from the unadjusted baseline rather than compounding prior corrections. Paired observations must agree and precede tipoff. Missing splits are never invented: saved quotes from the same provider can supply line-only history, while a single observation leaves the baseline unchanged. The existing final pregame capture stops further revisions; no new forecast is created after tipoff.

The board and collector query only the latest tracked payload per game. Full earlier snapshots remain in storage for later grading analysis; they are not all shipped to the browser. Existing forecast rows, grade rows, manual EZPZ selections and historical betting results are not rewritten. No historical betting backtest or grading recalibration is performed by this rollout.

`lib/config/ncaam-market-tracking.json` mirrors the approved Python repository's `config/ncaam_market_tracking_live.json`. `lib/ncaamMarketTrackingPolicy.ts` is checked against those fixed parameters and 90 Python-generated rule examples. The test suite also executes the actual insert-only SQL against SQLite and checks duplicates, revisions, final capture, ledger preservation and model-vote suppression.

## Forward-only cap sizing

New eligible captures use adjustment sizing `uncapped-v1` for spreads and totals across NCAAM, NBA, NFL, and NCAAF. The existing feature weights, 1-point nonzero floor, timing/identity/eligibility rules, and positive team-score requirement do not change. The capped scorer remains in place to replay legacy rows and store a same-input comparator alongside each uncapped row. Model grade activation, previously saved final forecasts and historical records are unchanged. The first roll forward is the next eligible collector capture under the new build, not a replay of prior decisions.

To stop future uncapped captures, set the Vercel server environment variable `EZPZ_MARKET_PROJECTION_CAPS=on` and redeploy the compatible build. This records future updates under `rollback-capped-v1`, leaving stored uncapped and legacy final rows readable and frozen. Do not roll back to a binary predating mixed-policy reads after uncapped rows have been written. Neither setting changes MLB, props, grades, picks, or baseline models.

### November 25 total policy

The compatible reader accepts v0.17 and v0.18. On this release, only a new pregame capture whose market decision clock is at or after 2026-11-25 21:30 UTC (4:30 p.m. Eastern) may use v0.18. Previously frozen final observations stay immutable. No migration, refresh, replay or data rewrite is required. For v0.18 the current total adjustment is minus twice the same-input original adjustment. The original total and its signed adjustment, source contributions, decision line, edges and comparison sides are retained in market_tracking.original_total_shadow. To audit, use one frozen final per game, compare the two sides at the saved total line against the same final game total, count an exact market push separately, and abstain for a zero model edge. This is a forecast comparison only. No official pick or price return follows from it.

To roll back new captures, set NCAAM_TOTAL_REVERSAL_DISABLED=1 and deploy the same compatible release. Leave mixed-version readers in place. Previously published snapshots stay readable. Legacy totals remain subject to the November 25 presentation bridge. A rollback to a reader predating v0.18 is unsafe after the first new capture.

### November 25 spread policy

At or after 2026-11-25 21:45 UTC (4:45 p.m. Eastern), new eligible v0.19 captures apply minus twice the original sized spread adjustment to the native home margin. The total uses the same v0.18 formula. The collector retains original_spread_shadow in market_tracking, containing baseline, raw_adjustment, adjustment, projection (original home margin), contributions, home_line, edge, original_side and applied_side (+1 home, −1 away, 0 abstain), and discordant. Compare each side to the actual home scoring margin plus the exact home_line, counting a zero result as a push. The existing capped comparator remains the original-direction sizing comparator. All these comparisons are ungraded.

To roll back the spread writer alone, deploy the compatible release with NCAAM_SPREAD_REVERSAL_DISABLED=1. Future eligible observations then follow v0.18 while all three versions remain readable. Disabling the total reversal also disables v0.19 writes. Never roll back mixed-history readers or overwrite finals. The Projections tab applies its display bridge only to prior tracked versions on approved Eastern slates; v0.19 already contains canonical scores and adjustments.

### December 1 public model grades

The NCAAM Graded Plays tab reads published entries in `ncaam_public_hybrid_grades_v1`. A published entry holds the eligible full-game markets at their frozen lines, the native baseline and v0.20 forecast IDs, and the quote, forecast and publication clocks. The forecast itself stays immutable and ungraded. The model board has no path into the curated EZPZ Picks ledger or a priced return.

The existing production basketball collector checks the original v0.20 decision and both shadows against the native baseline and the archived four-sided ScoresAndOdds final. Both proven outside the Big Five uses −2. A verified Big Five member or unknown conference uses +2. Qualification uses the unrounded canonical edge. Spread B starts at 5 and A at 7. Total B starts at 8 and A at 11. The registered NCAAM tier rule uses adjusted edge alone and requires the verified native baseline for arithmetic.

Only new finals locked after the December 1 authorization at 14:06:43.038 UTC can enter. The collector first seals eligible evidence after the forecast write commits and by T−15. A subsequent scheduled check must reproduce that exact card from the still-scheduled game and the archived quartet. Its database insert must execute from T−15 through T−12 inclusive. Only Published entries are served. A missed seal, missing decision tick, changed evidence or late DB write yields no public grade. Duplicate ticks cannot replace entries. Rollback can disable new grading with `NCAAM_PUBLIC_HYBRID_GRADES_DISABLED=1` on the compatible release, keeping published history readable. No additional scheduler or backfill is needed.

### Current flip-grade timing

The collector can seal a same-line flip grade in `ncaam_public_flip_grades_v2` after the tracked forecast commits. The final paired market quote must come from 20 to 10 minutes before tipoff. Publication opens 15 minutes before tipoff. The collector can seal and publish the same verified grade in one transaction, with both writes due seven minutes before tipoff. The database clock and the scheduled game record control both writes.
