const {test}=require('node:test'),assert=require('node:assert/strict');
const {mlbMoneylineGrades:grades,mlbMoneylineBadge:badge}=require('./load-typescript.cjs')(require.resolve('../lib/mlbProjectionMoneyline.ts'));
const date='2031-07-04';
const r={Date:'07/04/2031','Game Key':'123456','Away Team':'Visitors','Home Team':'Hosts','Game Label':'Visitors at Hosts','ML Grade':'B Moneyline','Better ML':'Visitors (52.2%) [B]','ML Odds':'135'};
const p={game:r['Game Label'],awayTeam:'Visitors',homeTeam:'Hosts',playerTeam:'Visitors',play:'Moneyline',playType:'B MONEYLINE',isGreen:true,oddsLine:'+135'};
test('current MLB tiles match the visible Model Play, saved team, event and signed price',()=>{
 const g=grades([r],date,[p]); assert.equal(badge(r,date,g)?.grade,'B');assert.equal(badge(r,date,g)?.pending,false);
 for(const change of [{oddsLine:'-135'},{oddsLine:'+130'},{playerTeam:'Hosts'},{homeTeam:'Elsewhere'},{playType:'A MONEYLINE'},{playType:'TOTAL OVER'},{isGreen:false},{game:'Visitors at Hosts G2'}])
  assert.equal(grades([r],date,[{...p,...change}]).length,0);
 assert.equal(grades([r],date,[]).length,0);assert.equal(grades([r],date,[p,p]).length,0);
 for(const change of [{'ML Odds':'-135'},{'ML Odds':'5.5 / +135'},{'ML Odds':''},{'ML Odds':'+99'},{'Better ML':'Other [B]'},{'Better ML':'Hosts (55.0%) [B]'},{'Better ML':'Visitors [A]'},{'ML Grade':'Non-Edge Moneyline'},{'Game Key':'123457'},{'Game ID':'654321'},{'Game Key':''},{Date:'2031-07-05'}])
  assert.equal(badge({...r,...change},date,g),undefined);
 assert.equal(badge(r,'2031-07-05',g),undefined);
});
test('ambiguous same-day legs cannot borrow a Model Play; separately indexed archive decisions retain their own prices',()=>{
 const second={...r,'Game Key':'123457','ML Odds':'+145'};
 assert.equal(grades([r,second],date,[p]).length,0);
 const g=grades([r,second],date); assert.equal(g.length,2);assert.equal(badge(second,date,g)?.grade,'B');
 assert.equal(badge({...r,'ML Odds':'+145'},date,g),undefined);
 assert.equal(grades([r,{...r,'Game Key':''}],date).length,0);
 assert.equal(grades([r,r],date).length,0);
});
