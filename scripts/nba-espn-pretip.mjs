const root="https://site.api.espn.com/apis/site/v2/sports/basketball/nba/";
const aliases={WAS:"WSH",GSW:"GS",NOP:"NO",NYK:"NY",SAS:"SA",UTA:"UTAH"};
const freshMs=5*60*1000;
const requireFact=(ok,reason)=>{if(!ok)throw Error("ESPN pre-tip: "+reason);};
export function fresh(stamp,now){
  const age=now-Date.parse(stamp);
  requireFact(Number.isFinite(age)&&age>=-30000&&age<=freshMs,"missing or stale source timestamp");
}
async function read(path){
  const response=await fetch(root+path,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
  requireFact(response.ok,"source unavailable");
  fresh(response.headers.get("date"),Date.now());
  const age=response.headers.get("age");
  requireFact(age===null||/^\d+$/.test(age)&&Number(age)*1000<=freshMs,"stale cached response");
  return response.json();
}
function sides(c){
  const rows=c.competitors;
  requireFact(Array.isArray(rows)&&rows.length===2,"competitor count");
  const home=rows.find(x=>x.homeAway==="home")?.team,away=rows.find(x=>x.homeAway==="away")?.team;
  requireFact(home?.id && away?.id && home.id!==away.id,"ordered teams");
  return [home,away];
}
function scheduled(c,summary){
  const s=c.status;
  requireFact(s?.type?.state==="pre"&&s.type.name==="STATUS_SCHEDULED"&&s.type.completed===false,"unconfirmed scheduled status");
  requireFact(s.period===0||(summary&&s.period===undefined),"period");
  for(const x of c.competitors){
    requireFact(x.score==="0"||x.score===0||(summary&&x.score===undefined),"score");
    requireFact(x.linescores===undefined||Array.isArray(x.linescores)&&!x.linescores.length,"line scores");
  }
}
export async function verifyEspn(f,load=read,clock=Date.now){
  const start=Date.parse(f.tip),nbaDate=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(start);
  requireFact(clock()<start&&nbaDate===f.date,"date or tip freeze");
  const id=v=>typeof v==="string"&&/^[1-9]\d{0,11}$/.test(v);
  requireFact(id(f.espnEventId)&&id(f.espnPlayerId),"missing ESPN identity");
  const slate=await load("scoreboard?dates="+f.date.replaceAll("-",""));
  requireFact(slate.leagues?.length===1&&slate.leagues[0].id==="46"&&slate.leagues[0].slug==="nba","scoreboard league");
  const expected=[f.home,f.away].map(t=>aliases[t]??t);
  const games=slate.events.filter(e=>Date.parse(e.date)===start&&e.competitions?.length===1&&sides(e.competitions[0]).every((t,i)=>t.abbreviation===expected[i]));
  requireFact(games.length===1&&games[0].id===f.espnEventId,"ambiguous game or event ID mismatch");
  const c=games[0].competitions[0];
  requireFact(c.id===f.espnEventId&&Date.parse(c.date)===start,"competition ID or tip");
  scheduled(c,false);
  const detail=await load("summary?event="+f.espnEventId),h=detail.header;
  requireFact(h?.league?.id==="46"&&h.league.slug==="nba"&&h.id===f.espnEventId&&h.competitions?.length===1,"summary identity");
  const sc=h.competitions[0],teams=sides(c);
  requireFact(sc.id===c.id&&Date.parse(sc.date)===start&&sides(sc).every((t,i)=>t.id===teams[i].id&&t.abbreviation===expected[i]),"summary matchup");
  scheduled(sc,true);
  requireFact(detail.plays===undefined||Array.isArray(detail.plays)&&!detail.plays.length,"plays present");
  const team=teams[f.team===f.home?0:1];
  requireFact([f.home,f.away].includes(f.team)&&id(team.id),"finding team");
  const r=await load("teams/"+team.id+"/roster");
  fresh(r.timestamp,clock());
  const season=2001+Number(f.eventId.slice(3,5));
  requireFact(h.season?.current===true&&h.season.year===season&&r.season?.year===season&&r.team?.id===team.id&&r.team.abbreviation===team.abbreviation,"roster team or season");
  // Strip combining diacritics only; case, punctuation, spaces and suffixes stay significant.
  const nameKey=name=>name.normalize("NFD").replace(/(?=\p{M})\p{Diacritic}/gu,"");
  const expectedName=nameKey(f.player);
  const sameName=a=>typeof a.fullName==="string" && nameKey(a.fullName)===expectedName;
  const hits=r.athletes.filter(a=>sameName(a)||a.id===f.espnPlayerId);
  requireFact(hits.length===1&&sameName(hits[0])&&hits[0].id===f.espnPlayerId&&hits[0].uid==="s:40~l:46~a:"+f.espnPlayerId,"athlete identity");
  requireFact(clock()<start,"tip crossed during verification");
  return "Verified ESPN scheduled game "+f.espnEventId+" and roster athlete "+f.espnPlayerId;
}
