export const markets = ["Receptions", "Receiving Yards", "Rushing Yards", "Passing Yards", "Passing Attempts", "Rushing Attempts", "Passing Completions", "Longest Rush", "Longest Reception"] as const;
type Market = typeof markets[number];
type Contract = { eventId:string; playerId:string; team:string; market:Market; side:"Over"|"Under"; line:number };
export type Selection = Contract & {
  kind:"selection"; id:string; date:string; away:string; home:string; kickoff:string; player:string;
  decision:"reviewed-qualified"; analyst:string; reviewer:string; reviewedAt:string; why:string;
  quote:Contract & { kickoff:string; observedAt:string; validUntil:string; source:string; book?:string; odds?:number };
  evidence:{source:string; observedAt:string; sample:string};
};
type Result = {kind:"result"; id:string; eventId:string; playerId:string; market:Market; final:true;
  actual:number|null; voidReason?:string; source:string; recordedAt:string; reviewer:string};
export type Pick = {eventId:string;team:string;playerId:string; id:string; date:string; player:string; game:string; kickoff:string; market:Market; side:string; line:number;
  why:string; analyst:string; reviewer:string; reviewedAt:string; evidence:Selection["evidence"]; source:string; quotedAt:string;
  book?:string; odds?:number; status:string; resultSource?:string; actual?:number|null; voidReason?:string; resultReviewer?:string; resultAt?:string};
export const teams=new Set("ARI ATL BAL BUF CAR CHI CIN CLE DAL DEN DET GB HOU IND JAX KC LA LAC LV MIA MIN NE NO NYG NYJ PHI PIT SEA SF TB TEN WAS".split(" "));
const text=(s:unknown)=>typeof s==="string" && s.trim().length>0 && s.length<=600;
function stamp(s:string) {
  if(typeof s!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s) || !Number.isFinite(Date.parse(s))) throw Error("Invalid timestamp");
  return Date.parse(s);
}
function source(s:string) { try { const u=new URL(s); return u.protocol==="https:" && !u.username && !u.password; } catch { return false; } }
function invalid(reason:string):never { throw Error("Invalid analyst ledger: "+reason); }
function fields(row:object,allowed:string) {
  if(!row || typeof row!=="object" || Object.keys(row).some(k=>!allowed.split(" ").includes(k))) invalid("unexpected field");
}
export function readLedger(input:unknown,now=Date.now()):Pick[] {
  if(!Array.isArray(input)) return invalid("expected event list");
  const picks=new Map<string,Pick>(), selections=new Map<string,Selection>(), contracts=new Set<string>();
  const games=new Map<string,string>();
  for(const event of input) {
    if(!event || !/^analyst_[a-zA-Z0-9_-]{4,100}$/.test(event.id)) return invalid("selection id");
    if(event.kind==="selection") {
      const s:Selection=event, q=s.quote, start=stamp(s.kickoff), review=stamp(s.reviewedAt);
      fields(s,"kind id eventId playerId team market side line date away home kickoff player decision analyst reviewer reviewedAt why quote evidence");
      fields(q,"eventId playerId team market side line kickoff observedAt validUntil source book odds");
      fields(s.evidence,"source observedAt sample");
      const parts=/^(\d{4})_(\d{2})_([A-Z]{2,3})_([A-Z]{2,3})$/.exec(s.eventId);
      if(!parts || parts[3]!==s.away || parts[4]!==s.home || !teams.has(s.home) || !teams.has(s.away) || s.home===s.away ||
        ![s.away,s.home].includes(s.team) || !/^00-\d{7}$/.test(s.playerId) || !text(s.player) || !markets.includes(s.market) ||
        !["Over","Under"].includes(s.side) || typeof s.line!=="number" || !Number.isFinite(s.line) ||
        s.analyst!=="ChatGPT" || s.decision!=="reviewed-qualified" || ![s.analyst,s.reviewer,s.why].every(text) || !/\d/.test(s.why) ||
        !s.evidence || !text(s.evidence.sample) || !/\d/.test(s.evidence.sample) || !source(s.evidence.source) || stamp(s.evidence.observedAt)>review) return invalid("identity, decision or evidence");
      const date=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(start);
      if(date!==s.date || review>=start || review>now || !q || !source(q.source) ||
        (["eventId","playerId","team","market","side","line"] as const).some(k=>q[k]!==s[k]) ||
        stamp(q.kickoff)!==start || stamp(q.observedAt)>review || review>=stamp(q.validUntil) ||
        (q.odds!==undefined && (!Number.isInteger(q.odds) || Math.abs(q.odds)<100 || !text(q.book)))) return invalid("quote or cutoff");
      const contract=[s.eventId,s.playerId,s.market].join("|");
      if(picks.has(s.id) || contracts.has(contract) || (games.has(s.eventId) && games.get(s.eventId)!==s.kickoff)) return invalid("duplicate or conflicting event");
      games.set(s.eventId,s.kickoff); contracts.add(contract); selections.set(s.id,s);
      picks.set(s.id,{eventId:s.eventId,team:s.team,playerId:s.playerId,id:s.id,date,player:s.player,game:s.away+" at "+s.home,kickoff:s.kickoff,market:s.market,side:s.side,line:s.line,
        why:s.why,analyst:s.analyst,reviewer:s.reviewer,reviewedAt:s.reviewedAt,evidence:{source:s.evidence.source,observedAt:s.evidence.observedAt,sample:s.evidence.sample},
        source:q.source,quotedAt:q.observedAt,odds:q.odds,book:q.odds===undefined?undefined:q.book,
        status:now<start?"Pregame":"Awaiting result"});
    } else if(event.kind==="result") {
      const r:Result=event,s=selections.get(r.id),p=picks.get(r.id);
      fields(r,"kind id eventId playerId market final actual voidReason source recordedAt reviewer");
      if(!s || !p || p.resultSource || !r.final || r.final!==true || !source(r.source) || !text(r.reviewer) ||
        stamp(r.recordedAt)<=stamp(s.kickoff) || stamp(r.recordedAt)>now ||
        r.eventId!==s.eventId || r.playerId!==s.playerId || r.market!==s.market) return invalid("result evidence");
      if(r.actual===null ? !text(r.voidReason) : !Number.isInteger(r.actual) || r.voidReason!==undefined) return invalid("final player statistic or void reason");
      p.status=r.actual===null?"Void":r.actual===s.line?"Push":(r.actual>s.line)===(s.side==="Over")?"Won":"Lost";
      Object.assign(p,{resultSource:r.source,actual:r.actual,voidReason:r.voidReason,resultReviewer:r.reviewer,resultAt:r.recordedAt});
    } else return invalid("unsupported event");
  }
  return [...picks.values()];
}

/** Run against the currently deployed ledger immediately before approved site publication. */
export function validateAppend(previous:unknown[],next:unknown[],now=Date.now()) {
  if(next.length<previous.length || previous.some((row,i)=>JSON.stringify(row)!==JSON.stringify(next[i]))) return invalid("existing events changed");
  readLedger(next,now);
  for(const row of next.slice(previous.length) as Selection[]) {
    if(row.kind==="selection" && (now>=stamp(row.kickoff) || now>=stamp(row.quote.validUntil))) return invalid("new selection expired");
  }
}
