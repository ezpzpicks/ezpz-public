import { nbaCombinedAvailability, type PlayerStatus, type PriorTeamGame } from "./nbaCombinedAvailability";
import type { CombinedEvidence, PaperQuote, RollingForecast } from "./nbaPaperGrades";

const minute = 60_000;
const quarter = 15*minute;
const edition = new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",
  day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:true});
const statusSet = new Set<PlayerStatus>(["Available","Probable","Questionable","Doubtful","Out"]);
export function pdfUrl(t:number) {
  const p=Object.fromEntries(edition.formatToParts(t).map(x=>[x.type,x.value]));
  return `https://ak-static.cms.nba.com/referee/injury/Injury-Report_${p.year}-${p.month}-${p.day}_${p.hour}_${p.minute}${p.dayPeriod}.pdf`;
}
type Receipt = { schema:"nba-spread-report-receipt-v1"; date:string; gameId:string; tipoff:string; awayId:string; homeId:string;
  publishedAt:string; observedAt:string; url:string; sha256:string; teams:Record<string,Record<string,PlayerStatus>> };
type RejectedReceipt=Omit<Receipt,"schema"|"teams">&{schema:"nba-spread-report-rejection-v1";reason:string};
type ReportCapture=Receipt|RejectedReceipt;
type PlayerIdentity = { nameKey:string; playerId:string };
export type NbaCombinedHistory = { schema:"nba-combined-history-v1"; date:string; gameId:string; tipoff:string; homeId:string; awayId:string;
  observedAt:string; through:string; season:number; rating:NonNullable<CombinedEvidence["rating"]>;
  history:PriorTeamGame[] | null; roster:{date:string; teams:Record<string,string[]>}|null; players:Record<string,PlayerIdentity[]> | null; venue:"home"|"neutral" };

function matching(row:NbaCombinedHistory | Receipt,f:RollingForecast) {
  return row?.date===f.date&&row?.gameId===f.gameId&&Date.parse(row.tipoff)===Date.parse(f.tipoff)
    &&row?.homeId===f.homeId&&row?.awayId===f.awayId;
}

// Stable NBA player IDs: https://www.nba.com/player/1643416/christopher-cenac-jr
// and https://www.nba.com/player/1642905/hansen-yang. Only known report-name variants.
const reportAliases = new Map([
  ["christophercenacjr",{canonical:"chriscenacjr",id:"1643416",teamId:"2"}],
  ["hansenyang",{canonical:"yanghansen",id:"1642905",teamId:"22"}],
]);
function exactReportPlayer(lookup:Map<string,string>,key:string,teamId:string) {
  const direct=lookup.get(key),alias=reportAliases.get(key);
  if(!alias) return direct;
  if(alias.teamId!==teamId) return;
  const canonical=lookup.get(alias.canonical);
  if((direct!==undefined&&direct!==alias.id)||(canonical!==undefined&&canonical!==alias.id)) return;
  return direct===alias.id||canonical===alias.id?alias.id:undefined;
}
function teamKey(name:string) {return name==="LA Clippers"?"Los Angeles Clippers":name;}
function reportPair(raw:ReportCapture[], f:RollingForecast, clock:number) {
  const start = Date.parse(f.tipoff), t60=start-60*minute, slot=Math.floor(clock/quarter)*quarter;
  if (!(t60<slot&&clock<start)||raw.length>=32) return;
  const names=[teamKey(f.home),teamKey(f.away)];
  const get=(target:number, first:boolean) => {
    const rows=raw.filter((r):r is Receipt=>r?.schema==="nba-spread-report-receipt-v1"&&matching(r,f)
      &&Date.parse(r.publishedAt)===target&&r.url===pdfUrl(target)&&/^[a-f0-9]{64}$/.test(r.sha256)
      &&Date.parse(r.observedAt)>=target&&Date.parse(r.observedAt)<=clock&&(!first||Date.parse(r.observedAt)<target+quarter));
    if (!rows.length) return;
    const oldest=rows.sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt))[0];
    if (rows.some(r=>r.sha256!==oldest.sha256||JSON.stringify(r.teams)!==JSON.stringify(oldest.teams))) return;
    if (!oldest.teams || Object.keys(oldest.teams).length!==2 || !names.every(k=>{
      const group=oldest.teams[k];return group&&Object.keys(group).length>0&&Object.entries(group).every(([key,s])=>/^[a-z0-9]+$/.test(key)&&statusSet.has(s));
    })) return;
    return oldest;
  };
  const first=get(t60,true), late=get(slot,false);
  return first&&late?[first,late] as const:undefined;
}

// New bundles distinguish contradictory exact-edition evidence from genuinely
// absent reports. Legacy signed bundles keep their original replay semantics.
function reportConflict(raw:ReportCapture[], f:RollingForecast, clock:number) {
  const start=Date.parse(f.tipoff), t60=start-60*minute, slot=Math.floor(clock/quarter)*quarter;
  if(!(t60<slot&&clock<start)) return false;
  if(raw.length>=32||raw.some(r=>!r||!Number.isFinite(Date.parse(r.publishedAt))||!Number.isFinite(Date.parse(r.observedAt)))) return true;
  const names=[teamKey(f.home),teamKey(f.away)];
  for(const target of [t60,slot]) {
    const candidates=raw.filter(r=>Date.parse(r.publishedAt)===target
      &&Date.parse(r.observedAt)<=clock&&(target!==t60||Date.parse(r.observedAt)<target+quarter));
    if(!candidates.length) continue;
    const valid=candidates.filter((r):r is Receipt=>r.schema==="nba-spread-report-receipt-v1"&&matching(r,f)
      &&r.url===pdfUrl(target)&&/^[a-f0-9]{64}$/.test(r.sha256)&&Date.parse(r.observedAt)>=target
      &&r.teams&&Object.keys(r.teams).length===2&&names.every(k=>{
        const group=r.teams[k];return group&&Object.keys(group).length>0
          &&Object.entries(group).every(([key,s])=>/^[a-z0-9]+$/.test(key)&&statusSet.has(s));
      }));
    if(valid.length!==candidates.length) return true;
    if(valid.some(r=>r.sha256!==valid[0].sha256||JSON.stringify(r.teams)!==JSON.stringify(valid[0].teams))) return true;
  }
  return false;
}

export function verifiedNbaCombinedInputs(f:RollingForecast, q:PaperQuote, bundle:{history:NbaCombinedHistory|null; reports:ReportCapture[]; reportsUnavailable?:boolean; strictReportIdentity?:boolean}) {
  const h=bundle.history, quoteAt=Date.parse(q.at);
  if (!h||h.schema!=="nba-combined-history-v1"||!matching(h,f)
    ||!(Date.parse(h.observedAt)<=quoteAt)||!/^\d{4}-\d\d-\d\d$/.test(h.through)||h.through>=f.date
    ||h.season!==Number(f.date.slice(0,4))+(Number(f.date.slice(5,7))>=7?1:0)
    ||!["home","neutral"].includes(h.venue)
    ||!h.rating||!Number.isFinite(h.rating.margin)||Math.abs(h.rating.margin)>60
    ||[h.rating.homeGames,h.rating.awayGames].some(n=>!Number.isInteger(n)||n<0||n>100)) return;
  if (bundle.reportsUnavailable) return;
  const blocked={rating:h.rating,reportsPaired:true,availability:null} satisfies CombinedEvidence;
  if(bundle.strictReportIdentity&&reportConflict(bundle.reports,f,quoteAt)) return blocked;
  const both=reportPair(bundle.reports,f,quoteAt);
  if (!both) return {rating:h.rating,reportsPaired:false,availability:null} satisfies CombinedEvidence;
  if (!Array.isArray(h.history)||h.history.length===0||h.history.length>200||!h.players) return blocked;
  if (h.history.some(g=>!g||g.date>=f.date||g.date>h.through||g.season!==h.season||![f.homeId,f.awayId].includes(g.teamId)
    ||typeof g.gameId!=="string"||!Array.isArray(g.box)||(g.rotations!==null&&!Array.isArray(g.rotations)))) return blocked;
  const teams=[[f.homeId,teamKey(f.home)],[f.awayId,teamKey(f.away)]] as const;
  if(!h.roster||!/^\d{4}-\d\d-\d\d$/.test(h.roster.date)||h.roster.date>=f.date||!h.roster.teams
    ||teams.some(([id])=>!Array.isArray(h.roster?.teams[id])||!h.roster.teams[id].length||
      h.roster.teams[id].some(v=>!/^\d+$/.test(v)))) return blocked;
  const roster={date:h.roster.date,teams:new Map(teams.map(([id])=>[id,new Set(h.roster!.teams[id])]))};
  const mapped=both.map(r=>{
    const statuses=new Map<string,Map<string,PlayerStatus>>();
    for (const [id,name] of teams) {
      const players=h.players?.[id];
      if(!Array.isArray(players)||!players.length) return;
      const lookup=new Map<string,string>();
      for (const p of players) {
        if(!p||!/^[a-z0-9]+$/.test(p.nameKey)||!/^\d+$/.test(p.playerId)||
           (lookup.has(p.nameKey)&&lookup.get(p.nameKey)!==p.playerId)) return;
        lookup.set(p.nameKey,p.playerId);
      }
      const seen=new Map<string,PlayerStatus>();
      for (const [key,value] of Object.entries(r.teams[name])) {
        const pid=exactReportPlayer(lookup,key,id);
        if(!pid||(seen.has(pid)&&seen.get(pid)!==value)) return;
        seen.set(pid,value);
      }
      statuses.set(id,seen);
    }
    return {...r,eventId:r.gameId,statuses};
  });
  const [early,late]=mapped;
  if(!early||!late) return blocked;
  const availability=nbaCombinedAvailability({eventId:f.gameId,game:{date:f.date,season:h.season,homeId:f.homeId,
    awayId:f.awayId,neutral:h.venue==="neutral"},tipoff:f.tipoff,quoteAt:q.at,early,late,history:h.history,roster});
  return {rating:h.rating,reportsPaired:true,availability} satisfies CombinedEvidence;
}
export type NbaCombinedBundle = Parameters<typeof verifiedNbaCombinedInputs>[2];
