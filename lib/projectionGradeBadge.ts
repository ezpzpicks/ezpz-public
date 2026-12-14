import { nflTrendTeamKey } from "./nflTrendIdentity";

export type GradeBadge = { grade:"A"|"B"|"Primary"; pending:boolean; awaitingUpdate?:boolean; restoredAfterTip?:true };
export type GradeMarket = {market:"Spread"|"Total";grade:"A"|"B"|"Primary";line:number;pick?:string;side?:string};
export type GradeDecision = {gameId:string;away:string;home:string;tipoff:string;date?:string;
  expiresAt?:number;displayUntil?:number;quoteAt?:string;lockedAt?:string;recordId?:string;markets:GradeMarket[]};
export type GradeSources = {finals:GradeDecision[];pending:GradeDecision[];lastChecked?:GradeDecision[];pendingRefreshFailed?:boolean};
type DisplayDecision = {markets:GradeMarket[];pending:boolean;awaitingUpdate?:boolean;quoteAt?:string};
type Game = {sport:"NCAAM"|"NBA"|"NFL";id:string;date:string;tip:number;away:string;home:string;scheduled:boolean;
  recordId?:string;lockedAt?:string};
const et = new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"});

// Select from the dated Graded Plays receipts. A final decision (even an empty
// one) closes the event; a conflict must never fall through to an older grade.
export function projectionGradeDecision(game:Game,sources:GradeSources,now:number): DisplayDecision | undefined {
  if (!game.id || !game.away || !game.home || !Number.isFinite(game.tip) || et.format(game.tip)!==game.date) return;
  const finals=sources.finals.filter(c=>c.gameId===game.id);
  const pendingCards=sources.pending.filter(c=>c.gameId===game.id);
  const lastChecked=game.sport==="NCAAM" && !finals.length && !pendingCards.length
    ? sources.lastChecked?.filter(c=>c.gameId===game.id) : undefined;
  const cards=finals.length ? finals : lastChecked ?? pendingCards;
  if (cards.length!==1) return;
  const card=cards[0], pending=!finals.length;
  const awaitingUpdate=pending && game.sport==="NCAAM"
    && Boolean(lastChecked || sources.pendingRefreshFailed || Number(card.expiresAt)<=now);
  const deadline=awaitingUpdate ? card.displayUntil : card.expiresAt;
  const team=game.sport==="NFL" ? nflTrendTeamKey : (s:string)=>s;
  if (Date.parse(card.tipoff)!==game.tip || team(card.away)!==team(game.away) || team(card.home)!==team(game.home)
    || (card.date??et.format(game.tip))!==game.date || (pending && !(game.scheduled && game.tip>now && Number(deadline)>now))
    || (card.lockedAt && Date.parse(card.lockedAt)!==Date.parse(game.lockedAt??""))
    || (card.recordId && card.recordId!==game.recordId)) return;
  return {markets:card.markets,pending,awaitingUpdate,quoteAt:card.quoteAt};
}
export function projectionMarketBadge(card:DisplayDecision | undefined,market:GradeMarket["market"],
  selection:string|undefined,line:number|null|undefined,sport:Game["sport"]):GradeBadge|undefined {
  if (!card || !selection || !Number.isFinite(line)) return;
  const rows=card.markets.filter(m=>m.market===market);
  if (rows.length!==1) return;
  const m=rows[0];
  if (m.line!==line || !(["A","B"].includes(m.grade) || (sport==="NBA" && m.grade==="Primary"))) return;
  const pick=selection.match(/^(.+?)\s+([+-]?\d+(?:\.\d+)?)$/);
  if (!pick || Number(pick[2])!==line) return;
  if (sport==="NFL" ? (!m.side || (market==="Total" ? m.side!==pick[1] : nflTrendTeamKey(m.side)!==nflTrendTeamKey(pick[1]))) : m.pick!==selection) return;
  return {grade:m.grade,pending:card.pending,...(card.awaitingUpdate ? {awaitingUpdate:true} : {})};
}
