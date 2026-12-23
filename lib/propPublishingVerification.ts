// Reuse the exact previously reviewed hosted CI pretip/final verifiers.
import {verifyEspn} from "../scripts/nba-espn-pretip.mjs";
import {espnNbaFinal,nflFinal} from "../scripts/editorial-prop-finals.mjs";
import {propRecords,type PropState,type PropSport} from "./propPublishingState";
const fail=(message:string):never=>{throw Error(message);};
const ensure=(ok:unknown,reason:string)=>{if(!ok)fail(reason);};
async function get(url:string,text=false){
  const r=await fetch(url,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(12000)});
  if(!r.ok)fail("Authoritative source unavailable");
  return text?r.text():r.json();
}
const nflCanon=(code:string)=>({LAR:"LA",WSH:"WAS",JAC:"JAX",WFT:"WAS"}[code]??code);
export async function verifyPropPregame(sport:PropSport,p:Record<string,unknown>){
  const f=p.finding as Record<string,any>;
  if(sport==="NBA"){await verifyEspn(f);return;}
  const id=String(p.espnEventId||""),athlete=String(p.espnPlayerId||"");
  ensure(/^\d{9}$/.test(id)&&/^\d{1,10}$/.test(athlete),"Missing NFL ESPN identity");
  const base="https://site.api.espn.com/apis/site/v2/sports/football/nfl/";
  const summary=await get(base+"summary?event="+id);
  const header=summary.header, c=header?.competitions?.[0],start=Date.parse(f.kickoff);
  ensure(header?.id===id&&header?.competitions?.length===1&&c?.id===id&&Date.parse(c.date)===start&&
    c.status?.type?.state==="pre"&&c.status?.type?.name==="STATUS_SCHEDULED"&&c.status?.type?.completed===false&&Date.now()<start,
    "NFL exact scheduled game required");
  const teams=c.competitors,home=teams.find((t:any)=>t.homeAway==="home")?.team,away=teams.find((t:any)=>t.homeAway==="away")?.team;
  const [_year,_week,expectedAway,expectedHome]=f.eventId.split("_");
  ensure(teams.length===2&&nflCanon(home?.abbreviation)===expectedHome&&nflCanon(away?.abbreviation)===expectedAway,"NFL ordered teams conflict");
  const team=f.team===expectedHome?home:away;
  ensure(/^\d+$/.test(team?.id),"NFL team unavailable");
  const roster=await get(base+"teams/"+team.id+"/roster");
  const players=(roster.athletes??[]).flatMap((x:any)=>Array.isArray(x.items)?x.items:[x]);
  const matches=players.filter((x:any)=>x.id===athlete||x.fullName===f.player);
  ensure(matches.length===1&&matches[0].id===athlete&&matches[0].fullName===f.player&&matches[0].status?.type!=="inactive","NFL player identity or availability conflict");
  ensure(Date.now()<start,"Tip crossed during verification");
}
export async function verifyPropFinal(sport:PropSport,state:PropState,p:Record<string,unknown>){
  // Grade from authoritative final statistics, never from caller's win/loss label.
  const final=p.final as Record<string,any>;
  if(!final)fail("Verified editorial final required");
  const r=propRecords(sport,state).find(r=>r.eventId===final.eventId&&r.playerId===final.playerId&&r.market===final.market);
  if(!r)throw Error("Exact pinned contract missing");
  let actual:number|null,reason:string|undefined;
  if(sport==="NBA"){
    const f=r as typeof r & {espnEventId:string;away:string;home:string};
    const source="https://www.nba.com/game/"+f.away.toLowerCase()+"-vs-"+f.home.toLowerCase()+"-"+f.eventId+"/box-score";
    const gameSource="https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event="+f.espnEventId;
    ensure(final.source===source&&final.gameSource===gameSource,"Exact final sources required");
    ({actual,reason}=espnNbaFinal(await get(gameSource),f));
  }else{
    const slug=/^https:\/\/www\.nfl\.com\/players\/([a-z0-9-]+)\/stats\/logs\/\d{4}\/$/.exec(final.source)?.[1];
    const game=/^https:\/\/site\.api\.espn\.com\/apis\/site\/v2\/sports\/football\/nfl\/summary\?event=(\d{9})$/.exec(final.gameSource)?.[1];
    if(!slug||!game)throw Error("Exact NFL source identities required");
    const expected="https://www.nfl.com/players/"+slug+"/stats/logs/"+r.eventId.slice(0,4)+"/";
    ensure(final.source===expected,"Wrong NFL season source");
    const [html,summary]=await Promise.all([get(expected,true),get(final.gameSource)]);
    ({actual}=nflFinal(html,summary,r,slug,game));
  }
  ensure(final.actual===actual&&(actual!==null||final.reason===reason),"Final statistic differs from authoritative evidence");
}
