# NBA public trial grades

## Rolling NBA paper grades

The NBA builder writes versioned pregame projections from earlier Eastern dates into `nba_rolling_forecasts`. The spread uses rolling opponent-adjusted scoring and schedule context. The total uses team pace, adjusted efficiency and expected overtime. Official injury reports support a monthly player-impact adjustment when both teams have a usable report.

The Projections badge uses A for the four-point calibrated totals reversal. B identifies a three-point spread fade or a one-point injury adjustment with the same qualifying total side before and after the adjustment. A total that satisfies both rules uses one A badge. A checked DraftKings price must match the saved ScoresAndOdds line. Otherwise the card records assumed −110.

The production collector issues one decision per game in `nba_selective_paper_grades_v1` from the committed rolling forecast and exact four frozen market rows. The quote window runs from 20 to 10 minutes before tipoff. The database can issue the decision from 15 to seven minutes before tipoff while the game is scheduled. Graded Plays and Projections use the same receipt. Prior paper records remain readable under their own policy. The production write switch is `EZPZ_NBA_PUBLIC_GRADES_ENABLED=0` when a pause is needed.

## Earlier 2× model trial

The Graded Plays tab reads a new, prospective dataset `nba_public_normal_grades_v1`. It never uses old native A/B or the canonical minus-2x grade fields. It calculates baseline plus **twice the original signed saved adjustment**, using the validated original shadows. Absolute full adjusted edges qualify at spread B=4/A=6 and total B=5/A=7, without rounding or an additional probability, native-grade, base-side, or reinforcement gate. Side follows that full adjusted edge. This is a model trial, not official picks or calibrated probabilities. Existing records, settlement, odds, props, social and official selection paths are unchanged.

The existing NBA collector is the only writer. A real immutable canonical forecast, its exact native research record (including RotoWire and live input lineage), and four paired same-time ScoresAndOdds observations are required. A live canonical snapshot is acceptable only with the same immutable evidence and clocks; the browser's live-input fallback is never an evidence source. Missing or invalid evidence holds publication. Neither a later lineup nor a new quote is used to reconstruct an old decision.

During T-20 through T-15 the collector may privately seal one qualifying candidate. During T-15 through T-12 it may publish that exact seal, after fresh ESPN schedule identity/status verification. Both writes require the database's actual clock and are insert-only under an atomic transaction. A delayed write, missed earlier seal, changed teams/tipoff, canceled/postponed/started game, ambiguous evidence or replay cannot mint a grade. The reader checks the exact sealed proof and publication interval, filters changed identities, and keeps the issued card immutable after tipoff. Raw inputs and private seals never enter the public payload.

## Activation and rollout

1. Rebase onto current main after NCAAM #246's verified release; test the exact head and review its READY preview. Preview cannot activate even if an enable variable is accidentally present.
2. Release the tested production commit with `EZPZ_NBA_PUBLIC_GRADES_ENABLED` absent or `0`. Verify the authenticated production deployment, API, Graded Plays route, old tabs and phone view.
3. Only after that verification set `EZPZ_NBA_PUBLIC_GRADES_ENABLED=1` for **production** and release the same tested head. The first ordinary NBA collector invocation commits an immutable Activation row using the DB clock. This timestamp, not build time, is the cohort boundary. Forecasts captured before it cannot be published.
4. Existing pacing stays 30 minutes early / 5 minutes near tip. No extra cron or manual backfill is needed. A seal must exist before the ordinary T-15 tick. Missing that opportunity skips the game.

Rollback: set the production enable variable to `0` and redeploy the same compatible reader. This stops new activation/sealing/publication while retaining issued cards and immutable evidence. Reverting to a pre-feature build hides the new tab but does not rewrite any saved dataset; restoring this reader restores issued cards. Never delete/rewrite the activation or replay old decisions after rollback.

Tests use real SQLite transactions with a controlled SQL clock, the actual canonical builder/validator, both original and reversed signs, native Pass/low probability, opposite-side qualification, exact thresholds, native input provenance, missing quartet, changed clocks, duplicate ticks, late insertion, missing seal, historical read guards and rollback. Production-shaped public board evidence is read-only; synthetic cases never go to production. A real issued decision cannot be verified before the first eligible pregame window.
