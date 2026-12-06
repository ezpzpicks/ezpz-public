# NBA and NFL editorial decisions after a line change

An editor can pass on a previously published scouting angle when its named-book main threshold changes. The dated board suppresses the finding and its attached observations across books so an older quote cannot imply an active recommendation. The underlying evidence, quotes, pinned Records reference and separate official selections retain their original history. A pass is independent of injury status and market availability.

Use the sport’s publication guide to verify the exact unstarted event, player identity, availability, role, source and named-book two-way main threshold. Compare only the same book and market. Record the new quote first, with the source’s real capture timestamp. For an aggregator this is the provider refresh and the status is reported-main. Omit unverified prices. Both rows may ship in one serialized PR. A review references the previous and current quote receipts, which permanently identify the two values, source URLs, capture and observation times and evidence classifications.

Write a review JSON containing eventId, playerId, market, Eastern date, book, previousReceipt, currentReceipt, reviewer, reviewedAt (actual UTC review), reason and action (pass or reactivate). Use Node 24:

    node scripts/editorial-line-review.mjs append nba /tmp/review.json
    node scripts/editorial-line-review.mjs check nba /tmp/deployed-prefix.json

Use nfl for football. Obtain the prefix with git show from the exact deployed main ledger data/SPORT-editorial-line-reviews.json. On first introduction its prefix is an empty array. Before expected-head merge, repeat prefix, identity, kickoff, availability and source checks, including the existing sport-specific quote-publishing gates. Verify the dated preview then production. Never publish an action after tip.

Reactivation requires an independent editorial decision on another fresh changed threshold from that same book, supported by current player role and availability. A new quote alone cannot restore the card. An official Out continues to suppress the player independently. A missed pregame decision stays unrecorded.
