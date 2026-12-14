# Official Work player props

The NBA and NFL EZPZ Picks tab, official Records view and dated picks/results APIs use an independent append-only ledger, `data/official-work-props.json`. Empty means zero official props. A signed scouting card, model grade, analyst selection, or Work recommendation does not authorize an entry. Dot must inspect the original timestamped Work message and confirm it explicitly makes the exact final selection an **official EZPZ Pick**. If the message, line or role is ambiguous, hold. The message reference is a reviewed provenance pointer; the site cannot authenticate private ChatGPT conversations.

## Prepare the decision

Use Node 24 on current deployed main. Check the sport’s existing game identity, scheduled/unstarted state and availability immediately before release. Use only the named-book main quote already pinned by editorial Records for the unique player/event/market. The CLI also reads the current public scouting board and verifies that exact receipt is still active for its book. If the pinned receipt and current line diverge, this path cannot safely settle an alternate receipt. Leave it unlisted.

Create a private input JSON with exactly these fields:

| Field | Value |
|---|---|
| kind | `final-work-ezpz-prop` |
| sport, date | NBA or NFL, Eastern slate YYYY-MM-DD |
| eventId, away, home, start | Canonical event ID, ordered team tricodes, UTC tip/kickoff |
| playerId, player, market | Canonical athlete ID as a string, exact full name and supported editorial market |
| side, line | Over or Under and numeric threshold |
| receipt, book, basis, source | Original pinned receipt ID, book, Reported or Verified, exact quote URL |
| decidedAt, message | Actual ISO timestamp of Work’s final designation and its exact https://chatgpt.com/c/CONVERSATION?messageId=MESSAGE link |

Run `node scripts/official-work-props.mjs append DECISION.json`. Review the one-row diff. Run the check below against fresh production before merging. Verify the expected head and READY preview. Release with enough time for a verified public observation by five minutes after start, inclusive.

## Confirm actual public listing

After the decision reaches READY production, verify the exact tile at NBA or NFL → EZPZ Picks. Run `node scripts/official-work-props.mjs confirm 'PICK_ID'` on its deployed prefix, using the ID from the official picks API. This command fetches the canonical production API and records its fresh server-generated observation clock. A book capture, Work decision, preview, commit or approximate release time cannot supply that proof. Publish this separate append promptly. CI rereads the live listing inside the window. Work’s timestamped final decision and exact quote must precede the start, including when the listing appears during the five-minute grace period. An unwitnessed listing expires after the deadline. An ordinary scouting card is insufficient proof.

If release or confirmation CI might run past the deadline, dispatch the read-only witness **as soon as the decision reaches production**:

```sh
gh workflow run official-work-public-witness.yml --ref main -f pick_id="$PICK_ID"
```

The workflow must actually read the exact production official listing within the window. Dispatch time alone is insufficient. Its successful run summary supplies the production observation timestamp. From the deployed prefix recover the observation, even after the window closes:

```sh
node scripts/official-work-props.mjs recover "$PICK_ID" "$RUN_ID" "$OBSERVED_AT"
```

Run the prefix check and release the confirmation. Recovery verifies GitHub’s first successful main-branch witness run and its immutable artifact bound to this selection and timestamp. Use within the 30-day artifact retention period. The original observation time remains on the card data. If the decision expires before the witnessed confirmation is released, it is temporarily absent. Without an eligible witness or timely ordinary confirmation, it stays absent. Never reconstruct a readback from a message, preview or scouting tile.

For each append, run:
```sh
git show origin/main:data/official-work-props.json > /tmp/previous-official-work-props.json
node scripts/official-work-props.mjs check /tmp/previous-official-work-props.json
```

The existing URLs are `/api/ezpz-picks?sport=NBA&date=YYYY-MM-DD` and `/api/ezpz-results?sport=NBA&date=YYYY-MM-DD` (also NFL). An official prop carries `pickType=official-work-player-prop`, exact contract ID, receipt, decision reference, decision clock, public observation clock when confirmed, and result. `eligibleForPosting=false`. There is no automatic social publication.

Run the existing [editorial final intake](EDITORIAL_PROP_RECORDS.md) after the game. Only its exact player stat can settle a confirmed prop. Missing participation/final stays pending; checked exclusions/Out map to void. W/L/P appear once in the official record. No odds or simulated units are assigned. When an unpriced settled prop is included, the official summary withholds units and ROI as usual for incomplete pricing. Existing signed scouting records and late-tracking records remain separate.
