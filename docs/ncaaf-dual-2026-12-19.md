# NCAAF spread confirmation and line-based total

The Dec. 19 fixed-fit research adds a second spread estimate to the existing line-based spread estimate. A grade requires both unrounded probabilities at least 55% for the same team and exact handicap, each strictly above break-even at that side's saved price. No separate share-of-money gate. Model 1 continues setting the projected margin; Model 2 confirms grades, rather than averaging probabilities or swapping sides. The regular immutable pregame market and native build checks still apply.

The displayed line-based totals estimate uses the separate fixed totals fit and its native matchup inputs. It stays projection-only. The independent drive total is retained as context and is the fallback if that exact fit cannot be evaluated. No wagering, official selection, automation cadence, or historical locks are changed.

The server receives the immutable fitted parameters through two private values: `EZPZ_NCAAF_COMBINED_V1` and `EZPZ_NCAAF_COMBINED_TOTAL_V1`. They must match the pinned replay artifacts. Neither value is in the client bundle, public ledger, or repository. If both are unset the existing writer remains in place. Keep the private weights available to verify saved decisions; do not remove or replace them as a rollback mechanism after first use.
