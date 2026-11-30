import test from "node:test";
import assert from "node:assert/strict";
import {verifyPretip} from "../scripts/nba-pretip.mjs";
const f={home:"CHA",away:"WAS",team:"CHA",tip:"2026-12-01T00:00:00Z",eventId:"0022600999",playerId:"9999999",player:"Fixture Guard"};
const slug="was-vs-cha-"+f.eventId,clock=()=>Date.parse(f.tip)-60000;
function pages(){
  const homeTeam={teamId:1610612766,teamTricode:"CHA",teamSlug:"hornets",players:[],inactives:[]};
  const awayTeam={teamId:1610612764,teamTricode:"WAS",teamSlug:"wizards",players:[],inactives:[]};
  const game={gameId:f.eventId,gameTimeUTC:f.tip,period:0,gameStatus:1,homeTeamId:homeTeam.teamId,awayTeamId:awayTeam.teamId,homeTeam,awayTeam};
  const playByPlay={gameId:f.eventId,actions:[]};
  const row={TeamID:homeTeam.teamId,SEASON:"2026",LeagueID:"00",PLAYER_ID:9999999,PLAYER:f.player};
  const team={id:homeTeam.teamId,slug:"hornets",scheduleSeason:"2026-27",info:{TEAM_ID:homeTeam.teamId,TEAM_ABBREVIATION:"CHA",TEAM_SLUG:"hornets",SEASON_YEAR:"2026-27"},roster:[row]};
  const load=async path=>{
    if(path==="game/"+slug)return {query:{props:[slug]},props:{pageProps:{game,playByPlay}}};
    assert.equal(path,"team/1610612766/hornets/roster");
    return {query:{props:["1610612766","hornets","roster"]},props:{pageProps:{team}}};
  };
  return {load,team,game,playByPlay,row};
}
test("empty official game lists permit membership-only fallback; populated list takes precedence",async()=>{
  const p=pages();assert.match(await verifyPretip(f,p.load,clock),/membership/);
  p.team.roster=[];p.game.homeTeam.players=[{personId:9999999,name:f.player}];
  assert.equal(await verifyPretip(f,p.load,clock),"game-specific roster");
});
test("conflicts, malformed data, inactives and clock crossing freeze",async()=>{
  for(const change of [
    p=>p.game.gameStatus=2,p=>p.game.period=1,p=>p.game.homeTeamId=1,p=>p.game.gameTimeUTC=f.tip.slice(0,-1),
    p=>p.playByPlay.actions=[{}],p=>p.game.homeTeam.players=null,p=>p.game.homeTeam.inactives=[{personId:9999999,name:f.player}],
    p=>p.team.info.SEASON_YEAR="2025-26",p=>p.row.TeamID=1610612764,p=>p.row.PLAYER="Other",
    p=>p.team.roster.push({...p.row}),p=>p.row.STATUS="OUT",p=>p.game.awayTeam.players=[{personId:9999999,name:f.player}],
    p=>p.game.homeTeamPlayers=[{personId:8,name:"Different Player"}]
  ]){
    const p=pages();change(p);await assert.rejects(verifyPretip(f,p.load,clock));
  }
  let reads=0;await assert.rejects(verifyPretip(f,pages().load,()=>++reads===1?clock():Date.parse(f.tip)));
});
