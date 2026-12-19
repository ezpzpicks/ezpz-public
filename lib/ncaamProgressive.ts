import { marketTime, type MarketPoint } from "./ncaamMarketFlow";
import { quantile, type TeamInputs } from "./ncaamPrimarySpread";

export const NCAAM_PROGRESSIVE = "ncaam-progressive-v2";
export const NCAAM_BREAK_EVEN = 11 / 21;
type ModelWeights = { scale:number; market:{beta:number[]}; team:{beta:number[]} };
export type NcaamProgressiveWeights = { training_cutoff:string; S:ModelWeights; T:ModelWeights };
export type VenueAdjustment = { spread: number; total: number };
export const NCAAM_GRADE_BANDS = [["A+", .60], ["A", .57], ["A−", .55], ["B+", .54], ["B", .53], ["B−", NCAAM_BREAK_EVEN]] as const;
export function progressiveNcaamGrade(p: number, money: number, tickets: number) {
  if (!Number.isFinite(p) || p > 1 || p <= NCAAM_BREAK_EVEN ||
      ![money,tickets].every(v => Number.isFinite(v) && v >= 0 && v <= 100) || money <= tickets) return null;
  return NCAAM_GRADE_BANDS.find(([, cutoff]) => p >= cutoff)?.[0] ?? null;
}
function finite(x: unknown): number {
  if (typeof x !== "number" || !Number.isFinite(x)) throw Error("Missing progressive NCAAM input");
  return x;
}
const clamp = (x: number, limit: number) => Math.min(limit,Math.max(-limit,finite(x)));
const cdf = (x: number) => {
  let term = x, sum = x;
  for (let k = 1; k <= 60; k++) {
    term *= (-x*x)/(2*k);
    sum += term/(2*k+1);
    if (Math.abs(term)<1e-17) break;
  }
  return .5+sum/Math.sqrt(2*Math.PI);
};
const probability = (b: number[], x: number[]) =>
  1/(1+Math.exp(-clamp(x.reduce((a,x,i)=>a+b[i]*clamp(x,3),0),12)));

type MarketInput = { history: MarketPoint[]; raw: number };
function market(input: MarketInput, at: number, sign: number) {
  const first = input.history[0], last = input.history.at(-1);
  if (!first || !last || marketTime(last.snapshotTime) !== at) throw Error("Missing exact progressive quote");
  const prior = [...input.history].reverse().find(r=>marketTime(r.snapshotTime)<=at-3600_000) ?? first;
  const m = finite(last.moneyPct), b = finite(last.betsPct), line = finite(last.line);
  return { line, m, b, features: [(m-50)/25,(b-50)/25,(m-finite(first.moneyPct))/20,(b-finite(first.betsPct))/20,
    sign*(line-first.line)/2,sign*(line-prior.line)/1.5,(m-finite(prior.moneyPct))/15,finite(input.raw)/2] };
}
export function scoreNcaamProgressive(input: {
  spread: MarketInput; total: MarketInput; team: TeamInputs & { baseTotal: number };
  quoteAt: string; neutral: boolean; venue: VenueAdjustment; weights:NcaamProgressiveWeights;
}) {
  const at = marketTime(input.quoteAt), { weights } = input;
  if (at < marketTime(weights.training_cutoff)) throw Error("Quote predates frozen coefficients");
  const { team, neutral } = input;
  const s = market(input.spread, at, -1), t = market(input.total, at, 1);
  if (!s.line || t.line<=0 || (neutral && team.court!==0)) throw Error("Invalid progressive line or neutral venue");
  const pace = (finite(team.home.tempo)+finite(team.away.tempo))/2;
  const court = neutral ? 0 : finite(team.court);
  const sGap = (team.home.offense-team.away.offense+team.away.defense-team.home.defense)*pace/100+court+s.line;
  const sP = probability(weights.S.market.beta,s.features), tP = probability(weights.T.market.beta,t.features);
  const sTeam = probability(weights.S.team.beta,[(team.baseMargin+s.line)/6,sGap/6,
    (team.home.tempo-team.away.tempo)/4,(team.home.games_played-team.away.games_played)/2,team.player/3]);
  const tTeam = probability(weights.T.team.beta,[(team.baseTotal-t.line)/9,(pace-69)/3,
    Math.abs(team.home.tempo-team.away.tempo)/4,(team.home.offense+team.away.offense-210)/15,
    (team.home.defense+team.away.defense-210)/15]);
  const venue = neutral ? {spread:0,total:0} : input.venue;
  const sEdge = weights.S.scale*(quantile(sP)+quantile(sTeam))/2+finite(venue.spread);
  const tEdge = weights.T.scale*(quantile(tP)+quantile(tTeam))/2+finite(venue.total);
  const margin = sEdge-s.line, projectedTotal=tEdge+t.line;
  const home = sP>.5, side = sP===.5 ? "Even" : home ? "Home" : "Away";
  const pickMoney = home ? s.m : 100-s.m, pickTickets = home ? s.b : 100-s.b;
  const grade = progressiveNcaamGrade(home ? sP : 1-sP,pickMoney,pickTickets);
  return { marketHome:sP,combinedHome:cdf(quantile(sTeam)+2*venue.spread/weights.S.scale), homeCover:cdf(sEdge/weights.S.scale),
    homeLine:s.line, total:projectedTotal, totalLine:t.line, homeSpread:-margin,
    edge:(home?1:-1)*sEdge, projectedHomeEdge:sEdge,
    awayPoints:(projectedTotal-margin)/2,homePoints:(projectedTotal+margin)/2,side:side as "Home"|"Away"|"Even",
    line:home ? s.line : -s.line, homeMoney:s.m, awayMoney:100-s.m,
    tickets:pickTickets,money:pickMoney,letter:grade,venueSpread:venue.spread,venueTotal:venue.total,
    classification:grade ? "Primary" : "Below threshold" };
}

export type VenueFinal = { id: string; tip: number; available: number; homeId: string; awayId: string; spread: number; total: number };
export function ncaamVenueAdjustment(finals: VenueFinal[], at: number, homeId: string, awayId: string, neutral: boolean): VenueAdjustment {
  if (neutral) return {spread:0,total:0};
  let home=10, away=10, hs=0, as=0, ht=0, atotal=0;
  for (const g of finals) {
    if (!(g.tip<g.available && g.available<at)) continue;
    const w = 2**(-(at-g.tip)/(28*86400_000));
    if (g.homeId===homeId) { home+=w; hs+=w*clamp(g.spread,20); ht+=w*clamp(g.total,30); }
    if (g.awayId===awayId) { away+=w; as-=w*clamp(g.spread,20); atotal+=w*clamp(g.total,30); }
  }
  return {spread:(hs/home-as/away)/2,total:(ht/home+atotal/away)/2};
}

export const isProgressivePolicy = (policy: string) => policy === NCAAM_PROGRESSIVE;
