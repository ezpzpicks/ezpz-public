import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {appendCheck} from "../lib/nbaPropEditorial.ts";
const ledger=fileURLToPath(new URL("../data/nba-prop-editorial.json",import.meta.url));
const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));
const [mode,path]=process.argv.slice(2);
if(!["append","check"].includes(mode)||!path) throw Error("Use append EVENT.json or check PRODUCTION_LEDGER.json");
const lock=ledger+".lock";
const fd=fs.openSync(lock,"wx");
try{
  const local=read(ledger),previous=mode==="append"?local:read(path),next=mode==="append"?[...local,read(path)]:local;
  const {findings}=appendCheck(previous,next);
  for(const e of next.slice(previous.length)){
    const f=findings.find(f=>f.eventId===e.eventId&&f.playerId===e.playerId&&f.market===e.market);
    const url="https://cdn.nba.com/static/json/liveData/boxscore/boxscore_"+f.eventId+".json";
    const res=await fetch(url+"?check="+Date.now(),{cache:"no-store",signal:AbortSignal.timeout(8000)});
    if(!res.ok) throw Error("NBA pre-tip box score unavailable");
    const {game}=await res.json();
    const side=f.team===f.home?game?.homeTeam:game?.awayTeam;
    const players=side?.players?.filter(p=>String(p.personId)===f.playerId&&p.name===f.player);
    if(game?.gameId!==f.eventId||game.gameStatus!==1||game.period!==0||Date.parse(game.gameTimeUTC)!==Date.parse(f.tip)||
      game.homeTeam.teamTricode!==f.home||game.awayTeam.teamTricode!==f.away||players?.length!==1)
      throw Error("NBA pre-tip identity, start or eligible roster not confirmed");
  }
  appendCheck(previous,next);
  if(mode==="append"){
    fs.writeFileSync(lock+".stage",JSON.stringify(next,null,2)+"\n");fs.renameSync(lock+".stage",ledger);
  }
}finally{fs.closeSync(fd);if(fs.existsSync(lock+".stage")) fs.unlinkSync(lock+".stage");fs.unlinkSync(lock);}
