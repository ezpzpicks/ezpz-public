type Subject={eventId:string;playerId:string;market:string};
export type Scout=Subject & {player:string;team:string;date:string;grade:string;reviewedAt:string;start:string};
type Quote=Subject & {receipt:string;book:string;source:string;status:string;designation:string;observedAt:string;thesis?:string;threshold?:number;overOdds?:number;underOdds?:number};
export type Final=Subject & {sport:string;receipt:string;actual:number|null;reason?:string;source:string;checkedAt:string;gameSource:string};
export function editorialRecords(sport:string,findings:Scout[],quotes:Quote[],outs:{eventId:string;playerId:string}[],finals:Final[]) {
  return findings.map(f=>{
    const same=(x:Subject)=>x.eventId===f.eventId && x.playerId===f.playerId && x.market===f.market;
    // Append order is immutable. Never select a replacement book or an updated threshold.
    const q=quotes.find(x=>same(x) && x.designation==="main" && ["reported-main","verified-main"].includes(x.status) &&
      !!x.book.trim() && !!x.receipt && ["Over","Under"].includes(x.thesis??"") && Number.isFinite(x.threshold) &&
      Date.parse(x.observedAt)>=Date.parse(f.reviewedAt) && Date.parse(x.observedAt)<Date.parse(f.start));
    const out=outs.some(x=>x.eventId===f.eventId && x.playerId===f.playerId);
    const matched=finals.filter(x=>x.sport===sport && same(x));
    const final=matched[0];
    if(matched.length>1 || final && (!q || final.receipt!==q.receipt || Date.parse(final.checkedAt)<=Date.parse(f.start) ||
      !Number.isFinite(Date.parse(final.checkedAt)) || (final.actual===null?!final.reason:!Number.isInteger(final.actual)))) throw Error("Invalid pinned final");
    const actual=final?.actual;
    const status=out?"Out":!q?"No eligible line":!final?"Pending":actual==null?"Excluded":actual===q.threshold?"Push":
      (q.thesis==="Over" ? actual>q.threshold! : actual<q.threshold!)?"Win":"Loss";
    return {...f,sport,basis:q?.status==="reported-main"?"Reported":q?"Verified":"Unlined",quote:q,status,final};
  });
}
