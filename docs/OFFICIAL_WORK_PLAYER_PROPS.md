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

Run `node scripts/official-work-props.mjs append DECISION.json`. Review the one-row diff. Run the check below against fresh production before merging. Verify the expected head and READY preview. Release with enough time for **both** pregame steps.

## Confirm actual public listing

After the decision reaches READY production, verify the exact tile at NBA or NFL → EZPZ Picks. Run `node scripts/official-work-props.mjs confirm 'PICK_ID'` on its deployed prefix, using the ID from the official picks API. This command fetches the canonical production API and records its fresh server-generated observation clock. A book capture, Work decision, preview, commit or approximate release time cannot supply that proof. Publish this separate append promptly. CI rereads the live listing and checks the clock for each new confirmation. Never hand-enter a confirmation. Without a witnessed pregame public listing the row expires at kickoff and cannot enter historical official records. A deployment arriving after kickoff cannot first list the pick. Do not backfill an expired decision.

For each append, run:
```sh
git show origin/main:data/official-work-props.json > /tmp/previous-official-work-props.json
node scripts/official-work-props.mjs check /tmp/previous-official-work-props.json
```

The existing URLs are `/api/ezpz-picks?sport=NBA&date=YYYY-MM-DD` and `/api/ezpz-results?sport=NBA&date=YYYY-MM-DD` (also NFL). An official prop carries `pickType=official-work-player-prop`, exact contract ID, receipt, decision reference, decision clock, public observation clock when confirmed, and result. `eligibleForPosting=false`. There is no automatic social publication.

Run the existing [editorial final intake](EDITORIAL_PROP_RECORDS.md) after the game. Only its exact player stat can settle a confirmed prop. Missing participation/final stays pending; checked exclusions/Out map to void. W/L/P appear once in the official record. No odds or simulated units are assigned. When an unpriced settled prop is included, the official summary withholds units and ROI as usual for incomplete pricing. Existing signed scouting records and late-tracking records remain separate.

## Missed publication window — Late / Tracking Only

Review the actual timestamped final Work message and original pregame main receipt. An earlier time stated inside the message is insufficient. The decision must follow the quote and precede the verified event start. After the game starts, use the same decision fields with kind `late-work-ezpz-prop` and run:

```sh
node scripts/official-work-props.mjs append-late DECISION.json
node scripts/official-work-props.mjs check /tmp/previous-official-work-props.json
```

Release the reviewed append. Read the dated production picks API's separate `lateWorkProps` array. From the deployed prefix run `node scripts/official-work-props.mjs confirm-late 'PICK_ID'`, check its prefix and release the readback. The first observed production timestamp is recorded separately from the pregame decision. Until then the site displays “Public readback pending.” Both picks and results expose these rows separately from the official count. Their outcomes follow the existing editorial finals. The ledger rejects any second designation of the same sport/event/player/market, including across lanes. Review only an individually authorized missed posting.
