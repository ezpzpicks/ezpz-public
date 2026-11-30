# Editorial Player Props records

Records → Player Props covers published prospective NBA and NFL scouting only. Game picks, official NFL Analyst Picks (a distinct ledger), legacy model projections and retrospective practice are outside this cohort. Filters intersect market and matchup grade. Win percentage uses wins divided by wins plus losses. Pushes are graded separately. The page does not estimate ROI.

For each sport, event, canonical athlete and exact market, pin the first appended named-book main observation that has an explicit direction, numeric threshold and receipt, observed from finding review through strictly before tip/kickoff. Its reported or verified classification stays fixed. Later thresholds and books do not generate extra tests. Withdrawals, no eligible line, voids, DNP, unverified participation and unsupported stats contribute no wins or losses. Pending means no validated result on file. The historical record shows its pinned attribution even if an actionable card now shows a different threshold.

## Reviewed final intake (Node 24, npm ci, curl)

From the current production prefix, after the game is officially final:

```sh
node scripts/editorial-prop-finals.mjs append NBA EVENT_ID NBA_PERSON_ID "Points"
node scripts/editorial-prop-finals.mjs append NFL EVENT_ID GSIS_ID "Rushing Yards" NFL_PLAYER_SLUG ESPN_EVENT_ID
git show origin/main:data/editorial-prop-finals.json > /tmp/previous-prop-finals.json
node scripts/editorial-prop-finals.mjs check /tmp/previous-prop-finals.json
```

Supply the exact market label on the card. For NFL, resolve the slug from the official player page and the ESPN event ID from its dated scoreboard. The input does not accept a manually supplied stat, result or arbitrary source URL. NBA verifies the official final game, tip, teams, person ID, name, participation and exact box-score statistic. NFL matches the league player log and final ESPN box score by matchup, date, week, player, team, final score, stat group and column. Only recognized regular-season log layouts are supported. Empty fields and no-opportunity longest markets stay ungraded. For abandoned/void, unknown, conflicting or unsupported cases hold the row for review. Explicit NBA DNP is recorded as excluded. Repeated append of a completed contract is idempotent.

NBA append and the mandatory local premerge check read both the official NBA box score and the matching ESPN final. Hosted CI independently re-reads ESPN using the previously verified ESPN event and athlete IDs. NFL uses both sources in all modes. Serialize publications. Only append to the finals ledger in a data PR. Re-read official sources with the check command immediately before merge, inspect the READY preview, merge the expected head and compare production. Historical corrections require separate review. Suggested standing run: nightly after the last game, with a next-day retry for pending rows. No scheduled publisher is installed by this release.
