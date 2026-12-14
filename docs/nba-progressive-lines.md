# NBA progressive game lines

## Decision

The prospective `nba-progressive-lines-v1` policy starts from the paired ScoresAndOdds lines. It uses the existing rolling team forecast and the complete four-row market snapshot. The existing NBA collector remains the only publisher. The site calls a qualifying market **Graded Play** and shows the side, number and edge. A pending badge can expire. This policy never designates an official EZPZ Pick.

Spreads use the sign of the rolling margin gap, signed home handicap with a 14-point cap, and the original spread fade. Totals use movement since the first saved number capped at four points, the decline in Over ticket share capped at 15 percentage points each way, the opposite sign of the team total gap and the original four-point calibrated reversal. The reversal is evaluated without a price screen because the final side receives the price check. Do not treat the first tracked number as a verified sportsbook opener.

The frozen logistic coefficients are in `lib/nbaLineModel.ts`. Fit used 233 games through November 22, 2026, L2 penalty with C=0.1, no intercept and separate targets for home cover and Over. The conditional win probability is sigmoid of absolute log odds. Signed point edges are the log odds multiplied by the standard deviation of prior closing-line errors times sqrt(3)/pi. Positive means home or Over. The display uses the market home margin and total plus those edges for both scores. The independent injury-adjusted projection stays in the details. No second adjustment is applied to a market that may already reflect the news.

Require at least 55% before rounding and strictly more than the break-even rate at the selected price. The corresponding minimum edges are roughly 1.521 spread points and 1.987 total points. Preserve matched DraftKings prices or the explicitly assumed −110. No second letter tier. Pushes return zero. The existing game and quote checks still apply. Require a common earlier first timestamp, matching total openers and complementary Over and Under tickets at both observations. Incomplete inputs cannot produce a new grade. One receipt pins the full forecast, quote quartet, both line estimates and any selections, including empty decisions. Older receipts still use the exact v1 paper scorer.

## Evidence and limits

The Oct 22–Dec 13 ET replay matched 353 regular-season games and frozen line pairs. The research used reconstructed earlier-date forecasts, including games before rolling deployment. All 28 comparable saved pairs agreed within 1e−9 points. The 29 early source links without date parameters remain in research only. The live quote validator still rejects those links.

| Estimated win probability | Spread W–L | Total W–L |
| --- | --- | --- |
| Below 55% | 138–133 | 145–126 |
| 55% to below 57.5% | 45–20 | 33–18 |
| 57.5% and above | 12–5 | 22–9 |

The later 120 games had 16–6 spreads and 26–8 totals at the cutoff. The top band trailed the middle band in that window, and the December 8–13 subset was 5–4 combined. Model and cutoff comparisons used this archive. These results cannot establish realized profitability. The 2025–26 same-book open-to-close spread check went 183–192, and the full ticket history needed for a comparable totals check was unavailable. Monitor the concentration in large underdogs, distributions of observed prices, changes in ticket coverage, closing-line value and performance by band prospectively.

## Review and release

1. Run the commands in the NBA market workflow, TypeScript and a clean production build. Confirm both policies in the SQLite and display tests.
2. Default is off. To opt in, set `EZPZ_NBA_LINE_FROM` to the first upcoming Eastern slate date in YYYY-MM-DD format on or after 2026-12-14. Use a new slate before its first collection. Keep the existing NBA grade switch on. No migration, backfill, new job, builder or public-data write is required for setup. Invalid nonempty dates prevent new decisions.
3. Verify a normal dated NBA read. Check the forecast record and quote clock, pending status, price basis, projected score, fair lines and selected edge. Check the normal immutable receipt at T−15, including any ungraded game. The existing T−20 to T−10 quote window and T−15 to T−7 database publication window are unchanged. The existing database clock and schedule guards still reject late or started games. Confirm a repeat collection leaves the same receipt and settlement uses the frozen line.
4. To pause new grades set `EZPZ_NBA_PUBLIC_GRADES_ENABLED=0`. To resume the old policy for unissued games, remove `EZPZ_NBA_LINE_FROM` and restore the previous grade switch. Keep the new reader deployed so saved decisions remain readable regardless of the flag. Avoid a mid-slate cutover. Before any further changes, review at least 100 fresh grades per market with fixed rules.
