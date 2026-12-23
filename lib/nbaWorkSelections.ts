type Pinned = {
  date: string; eventId: string; playerId: string; market: string; start: string;
  quote?: {receipt: string; observedAt: string};
};

function receiptKey(row: Pinned) {
  return [row.date, row.eventId, row.playerId, row.market, row.quote?.receipt].join("|");
}

const selected = new Set([
  "2026-12-22|0022600421|1642450|Made threes|reported-daniss-jenkins-draftkings-2.5-20261222T131253000Z",
  "2026-12-22|0022600420|1629628|Rebounds|reported-rj-barrett-hardrockbet-6.5-20261222T131254000Z",
  "2026-12-22|0022600420|203076|Rebounds|reported-anthony-davis-fanduel-10.5-20261222T131254000Z",
  "2026-12-22|0022600421|1628392|Rebounds|reported-isaiah-hartenstein-draftkings-11.5-20261222T131255000Z",
  "2026-12-22|0022600422|1642843|Assists|reported-cooper-flagg-fanduel-8.5-20261222T131255000Z",
  "2026-12-21|0022600413|1641739|Made threes|reported-toumani-camara-hardrockbet-2.5-20261221T131957000Z",
  "2026-12-21|0022600412|1630591|Points|reported-jalen-suggs-hardrockbet-16.5-20261221T131957000Z",
  "2026-12-20|0022600400|1629027|Assists|reported-trae-young-draftkings-8.5-20261220T132632000Z",
  "2026-12-20|0022600402|1642285|Made threes|reported-cam-spencer-hardrockbet-2.5-20261220T132632000Z",
  "2026-12-20|0022600403|1628374|Made threes|reported-lauri-markkanen-draftkings-2.5-20261220T132633000Z",
  "2026-12-20|0022600404|203897|Made threes|reported-zach-lavine-draftkings-2.5-20261220T132633000Z",
  "2026-12-20|0022600405|1630700|Points|reported-dyson-daniels-draftkings-10.5-20261220T132633000Z",
  "2026-12-20|0022600406|1641705|Points|reported-victor-wembanyama-draftkings-30.5-20261220T132634000Z",
  "2026-12-20|0022600407|1642450|Made threes|reported-daniss-jenkins-fanduel-2.5-20261220T132634000Z",
  "2026-12-20|0022600401|1630578|Assists|reported-alperen-sengun-hardrockbet-6.5-20261220T132632000Z",
  "2026-12-19|0022600397|1629048|Rebounds|reported-goga-bitadze-draftkings-8.5-20261219T131326000Z",
  "2026-12-19|0022600398|1642843|Assists|reported-cooper-flagg-fanduel-8.5-20261219T131326000Z",
  "2026-12-19|0022600399|1627750|Made threes|reported-jamal-murray-hardrockbet-2.5-20261219T131326000Z",
  "2026-12-19|0022600396|1641739|Made threes|reported-toumani-camara-hardrockbet-2.5-20261219T131348000Z",
  "2026-12-18|0022600385|1629636|Assists|reported-darius-garland-betrivers-6.5-20261218T224138520Z",
  "2026-12-18|0022600394|1629627|Points|reported-zion-williamson-draftkings-23.5-20261218T130828419Z",
  "2026-12-18|0022600391|1630578|Assists|reported-alperen-sengun-betrivers-6.5-20261218T130830241Z",
  "2026-12-18|0022600387|1628369|Assists|reported-jayson-tatum-fanduel-6.5-20261218T130828075Z",
  "2026-12-18|0022600389|1642450|Made threes|reported-daniss-jenkins-fanduel-2.5-20261218T130828456Z",
  "2026-12-18|0022600390|1641764|Made threes|reported-brandin-podziemski-fanduel-2.5-20261218T130828010Z",
  "2026-12-18|0022600386|1629027|Assists|reported-trae-young-draftkings-8.5-20261218T130828075Z",
  "2026-12-18|0022600392|1628415|Points|reported-dillon-brooks-draftkings-19.5-20261218T130828959Z",
  "2026-12-18|0022600384|1628983|Points|reported-shai-gilgeous-alexander-draftkings-31.5-20261218T130827976Z",
  "2026-12-18|0022600395|1641705|Rebounds|reported-victor-wembanyama-fanduel-12.5-20261218T130828986Z",
  "2026-12-18|0022600388|1630217|Made threes|reported-desmond-bane-dk-3.5-20261218T130828425Z",
  // Ordinary Work picks finalized 13:07:49.901Z; named-book source refreshed 12:45Z.
  "2026-12-17|0022600381|1627783|Points|reported-pascal-siakam-dk-22.5-20261217T130745130Z",
  "2026-12-17|0022600382|203954|Rebounds|reported-joel-embiid-dk-8.5-20261217T130745130Z",
  "2026-12-17|0022600383|1630700|Rebounds|reported-dyson-daniels-fd-8.5-20261217T130745150Z",
  // Work decision 13:08:10.671Z. LineSmart refreshed at 12:15Z for Bane and 12:45Z for the others.
  "2026-12-16|0022600370|1642450|Points|reported-daniss-jenkins-dk-15.5-20261216T130805749Z",
  "2026-12-16|0022600372|1630217|Made threes|reported-desmond-bane-dk-3.5-20261216T130805419Z",
  "2026-12-16|0022600377|1626157|Rebounds|reported-karl-anthony-towns-dk-12.5-20261216T130805372Z",
  "2026-12-16|0022600379|1627832|Made threes|reported-fred-vanvleet-dk-2.5-20261216T130805749Z",
  // Work finalized both at 13:06:21.404Z. BetSharp corroborated Castle at 13:06:18.765Z and Avdija at 13:06:18.788Z.
  "2026-12-15|0022600366|1642264|Assists|reported-stephon-castle-fd-7.5-20261215T130618927Z",
  "2026-12-15|0022600367|1630166|Made threes|reported-deni-avdija-dk-2.5-20261215T130618927Z",
  "2026-12-14|0022600365|1642847|Rebounds|reported-jeremiah-fears-dk-3.5-20261214T132713552Z",
  "2026-12-14|0022600355|1641706|Made threes|reported-brandon-miller-dk-2.5-20261214T132714898Z",
  "2026-12-14|0022600359|1630558|Points|reported-davion-mitchell-dk-13.5-20261214T132713892Z",
  "2026-12-14|0022600360|1642843|Rebounds|reported-cooper-flagg-dk-6.5-20261214T132713569Z",
  "2026-12-14|0022600361|1642907|Rebounds|reported-cedric-coward-dk-7.5-20261214T132714029Z",
  "2026-12-14|0022600362|1626157|Rebounds|reported-karl-anthony-towns-dk-11.5-20261214T132713791Z",
  "2026-12-14|0022600363|1629638|Made threes|reported-nickeil-alexander-walker-dk-2.5-20261214T132714214Z",
  "2026-12-14|0022600364|1641718|Made threes|reported-keyonte-george-dk-2.5-20261214T132714645Z",
  "2026-12-14|0022600357|1628976|Rebounds|reported-carter-dk-7.5-20261214T132651225Z",
  "2026-12-13|0022600349|1628369|Rebounds|reported-astra63-dec13-1628369-7.5",
  "2026-12-13|0022600350|1630567|Points|reported-astra63-dec13-1630567-24.5",
  "2026-12-13|0022600351|1627783|Assists|reported-astra63-dec13-1627783-2.5",
  "2026-12-13|0022600352|1631095|Points|reported-astra63-dec13-1631095-13.5",
  "2026-12-13|0022600353|1629636|Assists|reported-astra63-dec13-1629636-6.5",
  "2026-12-13|0022600354|1643411|Assists|reported-astra63-dec13-1643411-7.5",
]);

export const isNbaWorkSelection = (row: Pinned, additionalPins: readonly string[] = []) => selected.has(receiptKey(row)) || (Array.isArray(additionalPins) && additionalPins.includes(receiptKey(row)));

// Owner-approved editorial replacement, Work review 1adf9e71-b9ca-5a47-8f19-f1fbdc601765.
// Both pinned contracts stay in Records. This decision affects the active board only.
const replacement = {
  original: "2026-12-13|0022600352|1630578|Points|reported-8d014639a6186ab6c4476797",
  successor: "2026-12-13|0022600352|1631095|Points|reported-astra63-dec13-1631095-13.5",
  reviewedAt: Date.parse("2026-12-13T21:38:35Z"),
};

export function supersededNbaFinding(rows: Pinned[]) {
  const matches = (row: Pinned) => row.quote && Date.parse(row.quote.observedAt) <= replacement.reviewedAt &&
    replacement.reviewedAt < Date.parse(row.start);
  const original = rows.find(row => receiptKey(row) === replacement.original && matches(row));
  if (original && rows.some(row => receiptKey(row) === replacement.successor && matches(row))) return original;
}
