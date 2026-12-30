# NCAAM confidence tiers · current public model only

This is an additive display/records overlay, not the V6/V6.1 research card and
not a replacement model, eligibility rule, official EZPZ pick policy, or
settlement rule. There are no writes or new collection tasks.

Source: Work's Dec. 29 `NCAAM_Tiers_and_Timing_Replay.zip` (SHA-256
`f0ca35b37596a45ec0f0c3559de961e7a012b09cf600b0fa1ba82b1b588b4af0`),
`live/plan.md` and byte-for-byte `live/public_tiers.mjs` now at
`lib/ncaamConfidenceRank.mjs`. Its original 35 reference receipts are
represented by minimal public identity/score/lock inputs in the test fixture,
not by historical outcomes or fitted weights.

Only already validated, uniquely matched NCAAM locks since Dec. 20 can gain
a confidence tier: current `ncaam-progressive-v2` Primary spreads, and current
`ncaam-totals-1.0.0` tracked B-or-higher totals. Previews, prices-only,
restored flips, old primary-v1 grades, missing/ambiguous identities,
unverified or unavailable grades, and research/replay remain untiered.
Verified pending game *results* retain a tier when their grade was locked.

The rank is a deterministic read-only function of the actual saved selected
Model 1 probability for spreads or native confirmed probability for totals.
Unrounded score:

`scale * (normal_quantile(selected_probability) - normal_quantile(11/21))`

Scales: spreads 11.878967657648747; totals 16.821711073895894.
Diamond ≥1.00, Platinum ≥0.75, Gold ≥0.50, Silver ≥0.25, Bronze below.
Never average probabilities, round the input or use outcome history. The
original score thresholds, letter grades, lines, lock clocks and outcomes
remain untouched. Legacy grades still appear as before in existing records;
the added tier breakdown only covers the verified Dec. 20+ cohort.

Projection and Graded Plays badges use the same server-derived tier result.
Time sort remains the default; tier sort uses descending unrounded score,
then event ID and market (the Work comparator), with untiered grades last.
The five tier records (W–L–P, win %, units, ROI, pending) reuse the current
grade records data and standard one-unit risk at simulated −110. Pushes count
in turnover; pending results do not. An empty tier is 0–0–0 with unavailable
rate/ROI, not an invented win rate. Other sports and EZPZ/prop records are
unchanged.

Verification:
- `node --test tests/ncaam-confidence-tiers.test.mjs tests/current-era-records.test.cjs tests/ncaam-primary-spread.test.cjs`
- `npm run build`
- `python tests/ncaam-confidence-browser.py BOARD_WITH_TIERS RECORDS_WITH_TIERS --chromium /usr/bin/chromium`
- On production: read the dated Dec. 29 NCAAM saved board and records
  endpoint; compare tier labels against the same locked receipts, check
  grade/pick counts and line/outcome invariance, no tiers in NBA/NFL/NCAAF
  and no unverified or provisional badges. On Graded Plays, switch sort
  both directions; check historical Projections and tier Records.

A December 30 read-only sample found all 35 existing Dec. 20–29 tier
cohort IDs in the current records endpoint (22–13; Diamond 2–2, Platinum
3–1, Gold 3–1, Silver 13–6, Bronze 1–3). Dec. 29 board had 12 rankable
spreads and 4 rankable totals. Sample is descriptive, not independent
validation or a promised tier-performance ladder.
