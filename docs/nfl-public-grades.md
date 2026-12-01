# NFL Graded Plays

The Graded Plays tab reads prospective full-game spreads and totals from `/api/nfl-graded-plays?date=YYYY-MM-DD`. Standard model plays and player props retain their own selectors. The new dataset has no path into official picks, posting, settlement or performance records.

## Model and evidence

Use the independent native home margin and native tree total. Add twice the original signed spread or total adjustment from the verified saved shadow. Add that same total adjustment twice to the native regression total. The display overlay uses the opposite sign and is checked only to verify lineage.

| Market | Signed edge | B | A |
| --- | --- | --- | --- |
| Spread | Adjusted home margin + exact home handicap | 3.5 ≤ absolute edge < 7 | Absolute edge ≥ 7 |
| Total | Adjusted tree total − exact market total | 4 ≤ absolute edge < 7 | Absolute edge ≥ 7 |

Positive spread edges select the home team. Negative edges select the away team at its own handicap. Both adjusted total components must fall strictly on the same side of the line. Grading uses full precision before display rounding.

The server reproduces the native spread regression, total tree and total regression from the saved feature vectors. The two pinned JSON parameter files are byte-identical to the corresponding public `mlb-mobile-admin/config/nfl_independent_*` builder inputs. The test verifies both SHA-256 hashes. The market projection is independently rebuilt with the existing published model version, baseline identity, fingerprint and four current saved ScoresAndOdds sides.

## Activation and capture

The existing authenticated NFL market discovery tick creates a single database-clock Activation receipt in production. The API reports its actual timestamp as `activatedAt`. A null value means activation has not been observed. Preview and public GET handlers cannot activate the policy.

The existing NFL public snapshot producer can seal a complete packet from T−21 through T−15. The last confirmed four-side quote must be at most six minutes old at T−15. Both public views must agree with the four stored sides. A newer heartbeat must retain identical material terms through the confirmation. The proof binds the authoritative native row, forecast and four market rows. An incomplete, stale or late capture leaves the game ungraded.

The existing authenticated discovery tick checks for eligible seals before refreshing market data. It reads the scheduled ESPN event once when there is a decision due. An atomic insert verifies the source rows, latest forecast, activation, pre-cut seal and actual database time between T−15 and T−12. Duplicate invocations reuse the first decision. The receipt retains the scheduled event, actual clock, quote source and both model components. A live quote displays “Pregame snapshot”. A true final uses “Final pregame lock”. A valid decision with zero qualifying markets is distinguishable from a missing decision.

## Release and rollback

Release the reviewed head after required CI, authenticated preview verification and comparison with current main. Confirm the deployed revision, the production endpoint's activation and the phone tab. Set `EZPZ_NFL_GRADED_PLAYS_DISABLED=1` and release to stop new receipts and hide the graded feed. The original records remain immutable. Restoring the policy cannot fill missed windows.

For a live check, use read-only requests to the Graded Plays endpoint and the saved NFL board immediately following the decision window. Match event, ordered teams, scheduled time, quote source and actual publication timestamp. Report a missing receipt separately from a verified zero-qualifier receipt. Never invoke a collection job to recreate a window.
