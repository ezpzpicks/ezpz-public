import type { Availability, Match } from "./nbaCombinedSpread";

export type PlayerStatus = "Available" | "Probable" | "Questionable" | "Doubtful" | "Out";
export type Box = { playerId: string; minutes: number; pie: number };
export type Rotation = { playerId: string; entered: number; exited: number };
export type PriorTeamGame = {
  gameId: string; teamId: string; season: number; date: string;
  box: readonly Box[]; rotations: readonly Rotation[] | null;
};
type Report = {
  eventId: string; observedAt: string; publishedAt: string;
  statuses: ReadonlyMap<string, ReadonlyMap<string, PlayerStatus>>;
};
export type AvailabilityInput = {
  eventId: string; game: Match; tipoff: string; quoteAt: string;
  early: Report; late: Report; history: readonly PriorTeamGame[];
  roster: { date: string; teams: ReadonlyMap<string, ReadonlySet<string>> } | null;
};
const breaks = new Set([0,720,1440,2160,2880,3180,3480]);
const pending = (s: PlayerStatus | undefined) => s === "Questionable" || s === "Doubtful";
const add = (map: Map<string,number>,id:string,n:number) => map.set(id,(map.get(id)??0)+n);

function directSwaps(stints: readonly Rotation[] | null) {
  const at = new Map<number,{in:Set<string>;out:Set<string>}>();
  for(const s of stints ?? []) {
    for(const [k,t] of [["in",s.entered],["out",s.exited]] as const) {
      if(breaks.has(t)) continue;
      const row = at.get(t) ?? {in:new Set<string>(),out:new Set<string>()};
      row[k].add(s.playerId); at.set(t,row);
    }
  }
  const swaps = new Map<string,Map<string,number>>();
  for(const {in:enter,out:exit} of at.values()) {
    if(enter.size!==1 || exit.size!==1) continue;
    const a=Array.from(exit)[0], b=Array.from(enter)[0];
    if(a===b) continue;
    const n=swaps.get(a)??new Map<string,number>(); add(n,b,1); swaps.set(a,n);
  }
  return swaps;
}

export function nbaCombinedAvailability(e: AvailabilityInput): Availability | null {
  const tip=Date.parse(e.tipoff), quote=Date.parse(e.quoteAt), t60=tip-3_600_000;
  if(!(t60<quote && quote<tip) || e.early.eventId!==e.eventId || e.late.eventId!==e.eventId ||
     (e.roster && e.roster.date>=e.game.date)) return null;
  const knownBy=(r:Report,cutoff:number) => Date.parse(r.publishedAt)<=Date.parse(r.observedAt)
    && Date.parse(r.observedAt)<=cutoff;
  const quarter = 900_000, quoteSlot = Math.floor(quote/quarter)*quarter;
  // T-60 is the report edition. Preserve when the PDF was actually seen
  // and reject later retrievals once that edition has been superseded.
  if(Date.parse(e.early.publishedAt)!==t60 || Date.parse(e.late.publishedAt)!==quoteSlot
    || Date.parse(e.early.observedAt)>=t60+quarter || !knownBy(e.early,quote) || !knownBy(e.late,quote)
    || quoteSlot<=t60) return null;
  const totals: Availability = {pending:0,cleared:0,ruledOut:0,adjustedPending:0,adjustedCleared:0};
  for(const [team,d] of [[e.game.homeId,1],[e.game.awayId,-1]] as const) {
    const before=e.early.statuses.get(team), after=e.late.statuses.get(team);
    if(!before?.size || !after?.size) return null;
    const prior=e.history.filter(g=>g.teamId===team&&g.season===e.game.season&&g.date<e.game.date)
      .sort((a,b)=>a.date.localeCompare(b.date));
    if(new Set(prior.map(g=>g.date)).size!==prior.length) return null;
    const boxMin=new Map<string,number>(), impact=new Map<string,number>(), recent=new Map<string,number>();
    const last=prior.slice(-10), lastIds=new Set(last.map(g=>g.gameId));
    for(const g of prior) {
      if(g.box.length<5 || new Set(g.box.map(x=>x.playerId)).size!==g.box.length) return null;
      for(const b of g.box) {
        if(!Number.isFinite(b.minutes)||b.minutes<=0||!Number.isFinite(b.pie)) return null;
        add(boxMin,b.playerId,b.minutes); add(impact,b.playerId,b.minutes*Math.max(-.2,Math.min(.4,b.pie)));
        if(lastIds.has(g.gameId)) add(recent,b.playerId,b.minutes);
      }
    }
    const eligibleRoster=e.roster?.teams.get(team);
    const watch=new Set(Array.from(before).filter(([,s])=>pending(s)).map(([id])=>id));
    const cleared=new Set(Array.from(watch).filter(id=>after.get(id)==="Available"));
    const swaps=last.map(g=>directSwaps(g.rotations));
    for(const id of watch) {
      const minutes=d*(recent.get(id)??0)/Math.max(last.length,5);
      if(!minutes) continue;
      let observed=0, weightedPie=.2;
      for(const g of swaps) for(const [backup,count] of g.get(id)??[]) {
        const s=after.get(backup);
        if(!recent.get(backup)||cleared.has(backup)||s==="Out"||pending(s)
          ||(watch.has(backup)&&s!=="Available")||(e.roster&&!eligibleRoster?.has(backup))) continue;
        weightedPie+=count*((impact.get(backup)??0)+15)/((boxMin.get(backup)??0)+150);
        observed+=count;
      }
      const adjusted=minutes*Math.max(.5,Math.min(1.5,2-(weightedPie/(observed+2))/.10));
      totals.pending+=minutes;
      totals.adjustedPending+=adjusted;
      if(cleared.has(id)) { totals.cleared+=minutes; totals.adjustedCleared+=adjusted; }
      if(after.get(id)==="Out") totals.ruledOut+=minutes;
    }
  }
  return totals;
}
