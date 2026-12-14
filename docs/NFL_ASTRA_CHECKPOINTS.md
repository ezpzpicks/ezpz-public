# NFL Astra regular-season checkpoints

The existing authenticated football market discovery route registers checkpoint work with Next.js after() only after the existing due market collection, tracking and refresh clock have completed. The callback runs after the response, shares one 12-second cancellation budget across scoreboard, schedule and SQL reads/writes, and reserves five seconds before the function limit. SQL independently enforces the deadline and the pre-kickoff context freeze. Production live mode and the existing grade kill switch apply. Reading a card, opening a preview or viewing an archive never initiates collection. December 13 and 14 retain their independently pinned contexts.

## Inputs and acceptance

The format supported here has 32 teams, 17 games per team and 18 regular-season weeks. The season is selected by the Eastern game date, including January. The schedule supplies event identity, order, venue type, rest and finals. ESPN independently verifies each finished game’s identity, final clock and both scores, and the whole target slate’s identities and scheduled clocks. A postseason game has no certified fit in this version. Off days create no slate. Eight prior games for each participating team are required.

The 194 seed rows contain original study home margins, final scores and identities. The source is the digest-pinned research archive and in/q.csv checked by scripts/nfl_astra_context.py. New historical rows require original stored ScoresAndOdds spread and total captures from the existing odds_snapshot collector, including games without a grade. At least two paired observations must have been collected and imported before the T−15 cutoff inside the 90-minute lookback. The latest observation must be complete and within T−20 through T−15. No retrospective feed price can replace an absent original receipt. A final checkpoint written after the game records the genuine review time. It does not create a pregame snapshot.

The first complete pregame context for an Eastern date is immutable. Final and Context entries use the existing dataset_rows table under nfl_astra_checkpoints_v1. The context binds schedule, ESPN evidence, historical receipts and calculated features by digest. The public contextReceipt contains only date, hash, freeze time and ordered fixture identities. The Astra writer still needs the exact native build, same-market quote pair and original lock window. A frozen context alone cannot produce a grade.

## First rollover acceptance

San Francisco at the Chargers, ESPN 401873124, is scheduled December 17 at 8:15 p.m. Eastern. All supported Week 14 games must have verified historical inputs before a Week 15 context can freeze. Inspect the dated NFL graded-plays API for the context receipt, then confirm the matching game and market on NFL Projections. A missing original line, final, schedule, native build or current quote leaves that stage unavailable. Disabling the existing writer leaves published archives readable.

Run Node 24 tests with `node --test tests/market-projection-nfl-astra.test.cjs tests/market-projection-nfl-checkpoints.test.cjs`.

The 17-game format needs eight completed prior games per team. An unrelated missing historical game currently holds the full week. An independently reviewed improvement could compute the required prior eight games for each scheduled team from the complete season schedule, admit only fixtures whose exact eight-game windows are complete, and keep later-qualified fixtures in separate immutable game receipts. Dropping a missing game from the window would change the model.
