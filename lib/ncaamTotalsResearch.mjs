// EZPZ • NCAAM totals, 2026–27. Pure, offline scorer. Never marks a play for publication.
export const VERSION = 'ncaam-totals-1.0.0';
const bands = [['A+',.60],['A',.57],['A−',.55],['B+',.54],['B',.53],['B−',11/21]];
function check(ok,reason){ if (!ok) throw new Error(reason); }
function validId(x) {return (typeof x==='string'||Number.isSafeInteger(x)) && /^[1-9][0-9]*$/.test(String(x));}
function instant(x){
  check(typeof x==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,9})?)?(Z|[+-]\d\d:\d\d)$/.test(x) && Number.isFinite(Date.parse(x)),'Expected an ISO timestamp with timezone');
  const day=x.slice(0,10);
  check(new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day && Number(x.slice(11,13))<24,'Invalid calendar time');
  return Date.parse(x);
}
function inSeason(t){return t>=Date.parse('2026-07-01T04:00:00Z') && t<Date.parse('2027-07-01T04:00:00Z');}
function identity(g){
  check([g.id,g.home_id,g.away_id].every(validId)&&String(g.home_id)!==String(g.away_id)&&typeof g.neutral==='boolean','Invalid event or team identity');
}
function clip(x,n){return Math.max(-n,Math.min(n,x));}
function dot(x,w){return x.reduce((a,v,i)=>a+v*w[i],0);}
function cdf(x){
  // The capped point inputs imply |x| < 0.29.
  let s=x, term=x;
  for(let i=1;i<=14;i++){term*=x*x/(2*i+1);s+=term;}
  return .5+Math.exp(-x*x/2)*s/Math.sqrt(2*Math.PI);
}
export function grade(p){
  check(Number.isFinite(p)&&p>=.5&&p<=1,'Expected chosen-side probability');
  return p<=11/21 ? 'Pass' : bands.find(b=>p>=b[1])[0];
}
// Values are the same-season signed errors against an earlier frozen total.
// Each event has one as-of record. Rebuild a new ledger on verified corrections.
export function venueFor(g,finals){
  identity(g);
  const at=instant(g.frozen), seen=new Set();
  check(inSeason(at)&&Array.isArray(finals),'Require 2026–27 quote and verified venue ledger');
  if(g.neutral)return 0;
  let hs=0, hw=10, vs=0, vw=10;
  for(const f of finals){
    if(String(f.id)===String(g.id))continue;
    const available=instant(f.result_at);
    if(available>=at)continue;
    const tip=instant(f.tip);
    if(!inSeason(tip))continue;
    identity(f);
    check(tip<available&&Number.isFinite(f.residual)&&!seen.has(String(f.id)),'Invalid or duplicate venue record');
    seen.add(String(f.id));
    if(f.neutral)continue;
    const w=2**(-(at-tip)/(28*86400000)), value=w*clip(f.residual,30);
    if(String(f.home_id)===String(g.home_id)){ hs+=value;hw+=w; }
    if(String(f.away_id)===String(g.away_id)){ vs+=value;vw+=w; }
  }
  return (hs/hw+vs/vw)/2;
}
// The fitted pack stays in the production server environment, out of git.
export function createTotalsScorer(weights) {
const { beta, market, shift, sigma } = weights ?? {};
check([beta, market].every((v,i)=>Array.isArray(v)&&v.length===[6,4][i]&&v.every(Number.isFinite)) &&
  Number.isFinite(shift)&&shift<=0&&Number.isFinite(sigma)&&sigma>0, 'Invalid totals fit');
const numeric=['A','B','C','v','base_total','t_raw','o_money','o_bets'];
const keys=[...numeric,'id','home_id','away_id','neutral','tip','frozen','cut','a_time','b_time','base_at','ratings_at'];
function score(g,recovered=false){
  check(g && Object.keys(g).length===keys.length && keys.every(k=>Object.hasOwn(g,k)),'Pregame fields only. Missing or unexpected field');
  identity(g);
  const tip=instant(g.tip),f=instant(g.frozen),cut=instant(g.cut),a=instant(g.a_time),b=instant(g.b_time);
  check(inSeason(tip)&&inSeason(f)&&cut===tip-900000&&(recovered?f<tip:f<=cut),'Outside season or T−15 window');
  check(a<=b&&b<=f-3600000&&(a!==b||g.A===g.B)&&instant(g.base_at)<=f&&instant(g.ratings_at)<=f,'Missing history or future input');
  check(numeric.every(k=>Number.isFinite(g[k]))&&[g.A,g.B,g.C,g.base_total].every(x=>x>0)&&[g.o_money,g.o_bets].every(x=>x>=0&&x<=100),'Invalid point value or split');
  check(Math.abs(g.v)<=30&&(!g.neutral||g.v===0),'Invalid venue value');
  const u=g.B-g.A, late=g.C-g.B;
  const r=dot([1,u/2,late,u*late<0?Math.sign(u):0,(g.C-148)/12,g.v].map(x=>clip(x,3)),beta);
  // The partial fit uses the same beta. Confidence can only fall on the Over side.
  const edge=r<0?r:Math.max(0,r+shift);
  const base=g.base_total-g.C, ext=base+2*Math.sign(g.t_raw)*Math.max(1,Math.abs(g.t_raw));
  const support=dot([g.t_raw/2,(g.o_money-g.o_bets)/20,base*ext<0?Math.sign(ext):0,base*(g.C-g.A)>0?Math.sign(base):0].map(x=>clip(x,2)),market);
  const p=cdf(Math.abs(edge)/sigma), agrees=edge*support>0;
  const letter=agrees?grade(p):'Pass';
  const reason=edge===0?'No common direction':p<=11/21?'Below probability floor':!agrees?'Market unconfirmed':letter==='B−'?'Watch only':'B or higher';
  return {id:g.id,version:VERSION,line:g.C,projected_total:g.C+edge,raw_edge:r,edge,
    p_over:cdf(edge/sigma),prob:p,support,agrees,lean:edge===0?'Even':edge>0?'Over':'Under',
    pick:letter==='Pass'?'Pass':edge>0?'Over':'Under',grade:letter,
    status:letter==='Pass'?'pass':letter==='B−'?'watch':'track',reason,liveEligible:false};
}
// Caller must already have reconciled event IDs, start times, paired data,
// final decision cutoff, forecast digest, market freshness and venue availability.
function fromVerified(input){
  const {history,quoteAt,tip,baseAt,ratingsAt,raw,baseTotal,venueTotal,id,homeId,awayId,neutral}=input;
  check(input.verified===true&&Array.isArray(history)&&history.length>1,'Missing verified market history');
  const at=instant(quoteAt);
  let last=-Infinity,prior;
  for (const row of history) {
    const t=instant(row.snapshotTime);
    check(t>last&&t<=at&&Number.isFinite(row.line)&&row.line>0,'Conflicting or future quote');
    if(t<=at-3600000)prior=row;
    last=t;
  }
  check(last===at&&prior,'Need matching quote and one hour of confirmed history');
  const first=history[0],now=history.at(-1);
  const data={id,home_id:homeId,away_id:awayId,neutral,A:first.line,B:prior.line,C:now.line,
    a_time:first.snapshotTime,b_time:prior.snapshotTime,frozen:quoteAt,tip,cut:new Date(instant(tip)-900000).toISOString(),
    base_at:baseAt,ratings_at:ratingsAt,base_total:baseTotal,t_raw:raw,v:venueTotal,o_money:now.moneyPct,o_bets:now.betsPct};
  return {data,decision:score(data,input.recovered===true)};
}

return {score,fromVerified};
}
