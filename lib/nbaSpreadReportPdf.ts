import { getDocumentProxy } from "unpdf";
import type { NbaGame } from "./nbaMarketCore";
import type { PlayerStatus } from "./nbaCombinedAvailability";
import { nbaTeamKey } from "./nbaMarketCore";

const codes = [
  ["Atlanta Hawks","ATL"],["Boston Celtics","BOS"],["Cleveland Cavaliers","CLE"],["New Orleans Pelicans","NOP"],
  ["Chicago Bulls","CHI"],["Dallas Mavericks","DAL"],["Denver Nuggets","DEN"],["Golden State Warriors","GSW"],
  ["Houston Rockets","HOU"],["Los Angeles Clippers","LAC"],["Los Angeles Lakers","LAL"],["Miami Heat","MIA"],
  ["Milwaukee Bucks","MIL"],["Minnesota Timberwolves","MIN"],["Brooklyn Nets","BKN"],["New York Knicks","NYK"],
  ["Orlando Magic","ORL"],["Indiana Pacers","IND"],["Philadelphia 76ers","PHI"],["Phoenix Suns","PHX"],
  ["Portland Trail Blazers","POR"],["Sacramento Kings","SAC"],["San Antonio Spurs","SAS"],["Oklahoma City Thunder","OKC"],
  ["Toronto Raptors","TOR"],["Utah Jazz","UTA"],["Memphis Grizzlies","MEM"],["Washington Wizards","WAS"],
  ["Detroit Pistons","DET"],["Charlotte Hornets","CHA"],
] as const;
const byName = new Map(codes.map(pair=>[nbaTeamKey(pair[0]),pair]));
const statuses = new Set<string>(["Available","Probable","Questionable","Doubtful","Out"]);
const letters = (s:string) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g,"");
const localParts = (stamp:number) => Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",
  year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:true}).formatToParts(stamp).map(x=>[x.type,x.value]));
const sameEastDate=(a:ReturnType<typeof localParts>, b:ReturnType<typeof localParts>)=>["year","month","day"].every(k=>a[k]===b[k]);
type ReportGroup = Map<string,{complete:boolean;players:Record<string,PlayerStatus>}>;
type Word = {s:string;x:number;y:number};

export async function parseOfficialNbaSpreadReport(body:Uint8Array, stamp:number, slate:NbaGame[], onRejected?: (gameId:string,reason:string)=>void) {
  const edition=localParts(stamp), slug=[edition.month,edition.day,edition.year].join("/");
  const title=`Injury Report: ${edition.month}/${edition.day}/${edition.year.slice(-2)} ${edition.hour}:${edition.minute} ${edition.dayPeriod}`;
  const ordered=new Map<string,{game:NbaGame;pair:readonly string[]}>(), blocked=new Set<string>(), rejected=new Map<string,string>();
  const reject=(match:string,reason:string)=>{blocked.add(match);const game=ordered.get(match)?.game;if(game)rejected.set(game.gameId,reason);};
  for(const game of slate){
    if(!sameEastDate(localParts(Date.parse(game.tipoff)),edition)||game.status==="UNKNOWN_TIME") continue;
    const a=byName.get(nbaTeamKey(game.away)), h=byName.get(nbaTeamKey(game.home));
    if(!a||!h||a===h) {rejected.set(game.gameId,"NBA report team identity not recognized");continue;}
    const match=`${a[1]}@${h[1]}`;
    if(ordered.has(match)) {reject(match,"NBA report slate has duplicate pair");rejected.set(game.gameId,"NBA report slate has duplicate pair");continue;}
    ordered.set(match,{game,pair:[a[0],h[0]]});
  }
  const doc=await getDocumentProxy(body), groups=new Map<string,ReportGroup>();
  let currentDate="", groupTip="", groupTime=NaN, match="", team="";
  if (doc.numPages<1||doc.numPages>30) throw new Error("NBA PDF page count is invalid");
  try {
    for(let i=1;i<=doc.numPages;i++){
      const page=await doc.getPage(i), {items}=await page.getTextContent();
      const width=page.view[2]-page.view[0];
      const lines=new Map<number,Word[]>();
      for(const t of items) {
        if(!("str" in t)||!t.str.trim()) continue;
        const [, , , ,x,y]=t.transform, k=Math.round(y*10);
        const row=lines.get(k)??[];row.push({s:t.str.trim(),x:x/width,y});lines.set(k,row);
      }
      let titles=0, footers=0;
      for(const [,words] of [...lines].sort(([a],[b])=>b-a)) {
        words.sort((a,b)=>a.x-b.x);
        const line=words.map(w=>w.s).join(" ").replace(/\s+/g," ");
        if(/^Injury Report:/.test(line)) {
          if(line!==title) throw new Error("NBA PDF header does not match edition");
          titles++;continue;
        }
        if(/^Page \d+ of \d+$/.test(line)) {
          if(line!==`Page ${i} of ${doc.numPages}`) throw new Error("NBA PDF page sequence is invalid");
          footers++;continue;
        }
        if(letters(line)==="gamedategametimematchupteamplayernamecurrentstatusreason") continue;
        const cells=Array.from({length:7},()=>[] as string[]);
        for(const w of words){
          const col=[.125,.224,.30,.485,.677,.777].filter(n=>w.x>=n).length;
          cells[col].push(w.s);
        }
        const [day,tip,gamePair,name,player,value,reason]=cells.map(v=>v.join(" ").replace(/\s+/g," ").trim());
        if(![day,tip,gamePair,name,player,value].some(Boolean)&&!letters(reason).includes("notyetsubmitted")) continue;
        if(day){
          if(!/^\d\d\/\d\d\/\d{4}$/.test(day)) throw new Error("NBA PDF date missing");
          currentDate=day;groupTip="";groupTime=NaN;match="";team="";
        }
        if(!currentDate) throw new Error("NBA PDF date not established");
        if(currentDate!==slug) continue;
        if(tip||gamePair) {
          const key=gamePair.replace(/\s/g,""),g=ordered.get(key),t=Date.parse(g?.game.tipoff??"");
          // An independently named group always clears prior player/team context.
          // Keep the PDF's grouped time label, not a neighboring game's ESPN tip.
          if(tip) {groupTip=tip;groupTime=NaN;}
          match="";team="";
          if(!g||!Number.isFinite(t)||blocked.has(key)) continue;
          const {hour,minute}=localParts(t);
          if(groupTip!==`${hour}:${minute} (ET)`||(Number.isFinite(groupTime)&&groupTime!==t)) {reject(key,"NBA PDF group tip disagrees with slate");continue;}
          groupTime=t;match=key;
        }
        // Unknown or malformed groups cannot contribute a receipt, but cannot
        // invalidate a subsequent independently matched group in this edition.
        if(!match||blocked.has(match)) continue;
        if(name) {
          const next=byName.get(nbaTeamKey(name))?.[0]??"";
          if(next!==team&&groups.get(match)?.has(next)) {reject(match,"NBA PDF duplicate team group");continue;}
          team=next;
        }
        if(!team||!ordered.get(match)?.pair.includes(team)) {reject(match,"NBA PDF row team is unbound");team="";continue;}
        const group=groups.get(match)??new Map();
        const roster=group.get(team)??{complete:true,players:Object.create(null) as Record<string,PlayerStatus>};
        if(letters(player+value+reason).includes("notyetsubmitted")) roster.complete=false;
        else if(player||value) {
          const parts=player.split(",");
          const key=parts.length===2?letters(parts[1]+parts[0]):"";
          if(!key||!statuses.has(value)||(roster.players[key]&&roster.players[key]!==value)) {roster.complete=false;reject(match,"NBA PDF player status invalid or contradictory");}
          else roster.players[key]=value as PlayerStatus;
        }
        group.set(team,roster);groups.set(match,group);
      }
      if(titles!==1||footers!==1) throw new Error("NBA PDF pagination or clock cannot be verified");
    }
  } finally {await doc.cleanup();}
  for(const [id,reason] of rejected) onRejected?.(id,reason);
  return new Map([...groups].flatMap(([match,teams])=>{
    const g=ordered.get(match)!;
    if(blocked.has(match)||!g.pair.every(team=>teams.get(team)?.complete&&Object.keys(teams.get(team)!.players).length)) return [];
    return [[g.game.gameId,Object.fromEntries(g.pair.map(name=>[name,teams.get(name)!.players]))] as const];
  }));
}
