// Server-side only. Use on each official, identity-matched current NCAAM record
// after the existing site checks. Does not publish, create or change a pick.
// Pass the primarySpreads or totalGrades object and its matching games row.
const S='ncaam-progressive-v2', T='ncaam-totals-1.0.0', floor=11/21;
const scales={S:11.878967657648747,T:16.821711073895894};
function cdf(z) {
  let add=z,sum=z;
  for(let i=1;i<=128;i++) {add*=z*z/(2*i+1);sum+=add;if(Math.abs(add)<1e-17)break}
  return .5+Math.exp(-z*z/2)*sum/Math.sqrt(2*Math.PI);
}
function q(p) {
  let lo=0,hi=8.5;
  for(let i=0;i<62;i++){let m=(lo+hi)/2;if(cdf(m)<p)lo=m;else hi=m}
  return (lo+hi)/2;
}
const base=q(floor);
export function tierFor(p,market){
  if(!(market==='S'||market==='T')||!Number.isFinite(p)||p<=floor||p>=1)return null;
  const pointScore=scales[market]*(q(p)-base);
  const level=1+[1,.75,.5,.25].filter(c=>pointScore+1e-12<c).length;
  return {tier:['Diamond','Platinum','Gold','Silver','Bronze'][level-1],level,pointScore,probability:p};
}
export function rankLocked(v,fixture) {
  if(!fixture||!v||![S,T].includes(v.policy))return null;
  const spread=v.policy===S,e=spread?v.evaluation:v;
  if(!e||!v.sealedAt||!e.quoteAt||!v.tipoff)return null;
  const id=String(v.gameId),tip=Date.parse(v.tipoff),qt=Date.parse(e.quoteAt),at=Date.parse(v.sealedAt);
  if(!/^\d+$/.test(id)||id!==String(fixture['Game ID'])||tip!==Date.parse(fixture['Game Time'])||v.date!==fixture.Date||
     ![tip,qt,at].every(Number.isFinite)||qt>at||tip-qt<900000||tip-qt>1800000||tip-at<420000)return null;
  for(const k of ['Home','Away']){
    if(!v[k.toLowerCase()]||v[k.toLowerCase()]!==fixture[k+' Team']||String(v[k.toLowerCase()+'Id'])!==String(fixture[k+' Team ID']))return null;
  }
  let p,letter,line,side;
  if(spread){
    const r=e.score;
    if(v.state!=='Locked'||v.grade!=='Primary'||e.policy!==S||String(e.gameId)!==id||Date.parse(e.tipoff)!==tip||
      !r||r.classification!=='Primary'||!['Home','Away'].includes(r.side)||
      ![r.marketHome,r.money,r.tickets,r.homeLine,r.line].every(Number.isFinite)||
      r.tickets<0||r.money>100||r.money<=r.tickets||!(Date.parse(e.lockedAt)>=qt&&Date.parse(e.lockedAt)<=at))return null;
    p=r.side==='Home'?r.marketHome:1-r.marketHome;letter=r.letter;line=r.line;side=r.side;
    if(!line||line!==(side==='Home'?1:-1)*r.homeLine)return null;
  }else{
    p=v.probability;letter=v.grade;line=v.line;side=v.side;
    if(!['Over','Under'].includes(side)||p<.53||!Number.isFinite(line)||line<=0||!Number.isFinite(v.edge)||v.edge*(side==='Over'?1:-1)<=0)return null;
  }
  const exp=p>=.6?'A+':p>=.57?'A':p>=.55?'A−':p>=.54?'B+':p>=.53?'B':'B−';
  if(typeof letter!=='string'||letter.replace('-','−')!==exp)return null;
  const market=spread?'S':'T',rank=tierFor(p,market);
  return rank?{...rank,id,market,line,side,letter}:null;
}
// Preview-only rank for an already validated current progressive evaluation.
// Never synthesizes a lock, changes qualification, or enters settled records.
export function rankPending(v,fixture,now) {
  if(!fixture||!v||v.policy!==S||v.state!=='Preview'||v.grade!==null||
     fixture.Status!=='STATUS_SCHEDULED'||fixture.Completed!=='FALSE')return null;
  const e=v.evaluation,r=e?.score,id=String(v.gameId),tip=Date.parse(v.tipoff);
  const qt=Date.parse(e?.quoteAt),at=Date.parse(e?.lockedAt);
  if(!/^\d+$/.test(id)||id!==String(fixture['Game ID'])||v.date!==fixture.Date||
     v.date<'2026-12-20'||tip!==Date.parse(fixture['Game Time'])||
     ![tip,qt,at,now].every(Number.isFinite)||qt>at||at>now||now>=tip||
     !e?.recordId||!e.baselineId||!e.historyDigest||e.policy!==S||String(e.gameId)!==id||
     e.date!==v.date||Date.parse(e.tipoff)!==tip)return null;
  for(const k of ['Home','Away']){
    const name=k.toLowerCase();
    if(!v[name]||v[name]!==fixture[k+' Team']||e[name]!==v[name]||
       String(v[name+'Id'])!==String(fixture[k+' Team ID'])||
       String(e[name+'Id'])!==String(v[name+'Id']))return null;
  }
  if(!r||r.classification!=='Primary'||!['Home','Away'].includes(r.side)||
     ![r.marketHome,r.combinedHome,r.money,r.tickets,r.homeLine,r.line].every(Number.isFinite)||
     r.combinedHome<=0||r.combinedHome>=1||r.tickets<0||r.money>100||r.money<=r.tickets||
     !r.line||r.line!==(r.side==='Home'?1:-1)*r.homeLine)return null;
  const p=r.side==='Home'?r.marketHome:1-r.marketHome;
  const exp=p>=.6?'A+':p>=.57?'A':p>=.55?'A−':p>=.54?'B+':p>=.53?'B':'B−';
  if(typeof r.letter!=='string'||r.letter.replace('-','−')!==exp)return null;
  const rank=tierFor(p,'S');
  return rank?{...rank,id,market:'S',line:r.line,side:r.side,letter:r.letter}:null;
}
export function compareRank(a,b){return b.pointScore-a.pointScore || a.id.localeCompare(b.id)||a.market.localeCompare(b.market)}
