# NCAAF spread projections and grading

Review only. The writer defaults to the December 7 model. No data migration, new cron, backfill or release is part of this change. Official picks, props, notification eligibility and social publishing remain separate.

## Decision

The prospective model uses the verified drive forecast, the signed home handicap and the paired ScoresAndOdds history. It estimates the home cover probability conditional on a decision. The absolute probability on the chosen side must be at least 55% before rounding and must exceed the break-even probability of that side's price. An absent price stays null, with −110 used for the decision and display. The badge reads **Graded Play** on a qualifying final. Pending forecasts are excluded from the graded list.

The new total model failed the time test. The score keeps the independent drive total. Existing total paper evidence stays in the tracker and receives no new graded badge. Spread and total research results must never be inserted as historical decisions.

## Calculation

1. Compute the drive margin minus the market-implied home margin. Derive the gap, sign, portion within six points and remaining tail. The existing uncapped adjustment supplies directional features for confirmation, opposition and crossings. It is never added a second time.
2. Measure the change in home handle minus ticket share from first paired observation to last, in percentage points. Use that change, the ending difference, signed spread movement and the interactions in the scorer. Each coefficient array contains the training mean, population standard deviation and logistic weight. Clip standardized values to ±3.
3. Apply the logistic link. Multiply the inverse normal quantile of the home probability by the prior-season error scale of 15.101797 points. This is the signed home edge. Subtract the signed home handicap to obtain home margin, then split the drive total with that margin. A projected loser can cover.
4. For whole handicaps, display an approximate landing frequency from 2023–25 games with an absolute reference line within two points, shrunk toward the pooled frequency with 60 prior observations. Half-lines cannot push. This estimate never changes the side or threshold. Settle only at the frozen handicap with both final scores. A zero differential is a push.

Frozen asset SHA-256 is `df228bd33125f63ba4b1d6e4660f40e9f1934936771c9bc499ec2c9ca91a5dae`. The tracker includes the asset hash in the input fingerprint. It verifies saved decisions by replaying with the saved version even if the switch is later off. Public display additionally checks identity, time, line, price, grade, scores and probability against the saved evidence.

## Retrospective evidence

The paired 2026 sample includes 494 of 775 ESPN FBS regular-season finals through December 12. It uses complete paired histories with all four synchronized terminal quotes from T−20 through T−15. Exclusions were 174 unmatched, 65 clock mismatches, 21 missing or duplicate sides, 17 missing finals or source issues and four outside the collection window or unsynchronized. October 31 was checked separately using the dated archive. There were 44 additional matches and a 6–3–1 spread result.

The underlying December 7 model was reconstructed using lagged data for 493 games. Navy at Army used the saved standalone forecast. Existing grade comparisons replay the December 7 filters on the same opportunities at normalized prices. They are simulated. Historical prices, model versions, feed coverage and live collection times varied.

| Period | Games | Proposed spread | Previous spread | Rejected total | Previous total |
|---|---:|---:|---:|---:|---:|
| Weeks 4–8, fit | 240 | 27–12 | 53–56–1 | 36–17 | 42–47 |
| Weeks 9–11, selection | 123 | 16–8–2 | 24–21 | 31–16 | 16–22 |
| Weeks 12–15, last block | 131 | 18–13 | 23–27 | 13–29 | 24–11 |
| All | 494 | 61–33–2 | 100–104–1 | 80–62 | 82–80 |

Forty candidates per market were explored. Coefficients for the selected spread specification were fit on Weeks 4–8 only with L2 penalty 100. The chosen model ranked edges in both early blocks and had enough 55% selections to compare. The test block informed the decision to advance spreads alone. It contains only 31 qualifying sides, 28 home. Removing Week 13 leaves 7–8. Just one neutral-site qualifier appeared in the entire sample. This is insufficient evidence for bowl-specific performance or stronger tiers. No automatic wager or publication is appropriate.

## Review and rollback

- In a disposable checkout, run both test commands in the market projection tracking workflow, then `npx tsc --noEmit --incremental false` and `npm run build`. The build executes existing source patches.
- For a separately authorized future trial, the server switch is `EZPZ_NCAAF_PROGRESSIVE=1`. The earliest eligible Eastern date is December 16, 2026. Use the normal collector. Scheduled daily-slate captures need the existing standalone proof, a build no later than the paired quote, and at least two observations per market. Morning previews cannot qualify.
- Inspect the individual tracked row, including its model version and `Market Tracking JSON` → `progressive`. The shared tracker stays ungraded for legacy signal purposes. A qualifying final uses a T−20 through T−15 **quote**. The collector may save later, strictly before kickoff. Inspect both clocks separately. Later quotes are ungraded. Only a verified locked spread appears on Graded Plays. The displayed result uses the score on the matched final. The historical aggregate records ledger remains separate.
- Set the switch to 0 or unset it to restore the previous writer. Existing frozen rows retain their version. Do not remove the reader or rewrite past forecasts.
- Track the next 100 qualifying spreads prospectively. Separate neutral sites, roster changes, actual prices, home sides and the 60% tail. Compare the earlier forecast direction and the line on every opportunity.
