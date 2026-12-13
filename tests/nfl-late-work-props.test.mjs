import {test} from "node:test";
import assert from "node:assert/strict";
import {lateWorkDec13,lateWorkAddedAt,lateWorkReportAt,lateWorkKickoff,latePropResult,workPropKey} from "../lib/nflLateWorkProps.ts";
const game=lateWorkDec13[0],pick=game.picks[0];
function fixture(actual="4"){
 return {header:{id:game.eventId,competitions:[{id:game.eventId,date:lateWorkKickoff,status:{type:{name:"STATUS_FINAL",completed:true}},competitors:[
   {homeAway:"away",team:{abbreviation:game.away}},{homeAway:"home",team:{abbreviation:game.home}}
 ]}]},boxscore:{players:[{team:{abbreviation:pick.team},statistics:[{name:"receiving",labels:["REC","YDS"],
 athletes:[{athlete:{id:pick.playerId,displayName:pick.player},stats:[actual,"30"],didNotPlay:false}]}]}]}};
}
test("eight unique original Work props, all published after tip and selected before tip",()=>{
 const picks=lateWorkDec13.flatMap(g=>g.picks.map(p=>workPropKey(g,p)));
 assert.equal(new Set(picks).size,8);
 assert.ok(Date.parse(lateWorkReportAt)<Date.parse(lateWorkKickoff));
 assert.ok(Date.parse(lateWorkKickoff)<Date.parse(lateWorkAddedAt));
 assert.deepEqual(lateWorkDec13.flatMap(g=>g.picks.map(p=>p.line)),[3.5,84.5,3.5,3.5,275.5,85.5,69.5,1.5]);
});
test("settles only exact final athlete, game and tracked statistic",()=>{
 assert.deepEqual(latePropResult(fixture(),game,pick),{status:"Win",actual:4,source:"https://www.espn.com/nfl/game/_/gameId/"+game.eventId});
 assert.equal(latePropResult(fixture("3"),game,pick).status,"Loss");
 const playing=fixture();playing.header.competitions[0].status.type.completed=false;
 assert.equal(latePropResult(playing,game,pick).status,"Pending");
 const wrong=fixture();wrong.header.competitions[0].competitors[0].team.abbreviation="MIA";
 assert.equal(latePropResult(wrong,game,pick).status,"Pending");
 const wrongAthlete=fixture();
 wrongAthlete.boxscore.players[0].statistics[0].athletes[0].athlete.id="99";
 assert.equal(latePropResult(wrongAthlete,game,pick).status,"Awaiting stat");
 assert.equal(latePropResult(fixture("--"),game,pick).status,"Awaiting stat");
 const missing=fixture();missing.boxscore.players[0].statistics[0].athletes.length=0;
 assert.equal(latePropResult(missing,game,pick).status,"Awaiting stat");
 const injured=fixture();injured.boxscore.players[0].statistics[0].athletes[0].didNotPlay=true;
 assert.equal(latePropResult(injured,game,pick).status,"Void");
 const burrowGame=lateWorkDec13[3],burrow=burrowGame.picks[1],under=fixture("270");
 under.header={id:burrowGame.eventId,competitions:[{...under.header.competitions[0],id:burrowGame.eventId,competitors:[
   {homeAway:"away",team:{abbreviation:burrowGame.away}},{homeAway:"home",team:{abbreviation:burrowGame.home}}
 ]}]};
 under.boxscore.players[0].team.abbreviation=burrow.team;
 under.boxscore.players[0].statistics[0]={name:"passing",labels:["YDS","C/ATT"],athletes:[{athlete:{id:burrow.playerId,displayName:burrow.player},stats:["270","20/31"],didNotPlay:false}]};
 assert.equal(latePropResult(under,burrowGame,burrow).status,"Win");
 under.boxscore.players[0].statistics[0].athletes[0].stats[0]="280";
 assert.equal(latePropResult(under,burrowGame,burrow).status,"Loss");
});
