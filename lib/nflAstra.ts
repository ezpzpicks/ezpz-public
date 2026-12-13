import frozen from "../data/nfl-astra-v1.json";

import { qualifies } from "./nflAstraPolicy";
export { qualifies, NFL_ASTRA, NFL_ASTRA_HASH, WEEK_HASH, TOTAL_MIN } from "./nflAstraPolicy";
export type Inputs = Record<string,number>;
type Fit = {cols:string[]; beta:number[]};
const clip = (x:number,b:number) => Math.max(-b,Math.min(b,x));
const sigmoid = (z:number) => 1/(1+Math.exp(-z));
function dot(w:Fit,x:Inputs,b:number) {
  return w.cols.reduce((s,k,i)=>s+clip(x[k],b)*w.beta[i],0);
}

// Invert the standard normal CDF in the central range of the bounded logits.
// Phi(z)-0.5 = phi(z) * (z + z^3/3 + z^5/15 + ...).
function quantile(p:number) {
  if (!(p>.001 && p<.999)) throw Error("Invalid NFL model probability");
  let z=0;
  for(let i=0;i<14;i++){
    let term=z,sum=z;
    for(let j=3;j<121;j+=2){term*=z*z/j;sum+=term;}
    const change=(p-.5)*Math.sqrt(2*Math.PI)*Math.exp(z*z/2)-sum;
    z+=change;
    if(Math.abs(change)<1e-15) return z;
  }
  throw Error("Invalid NFL point conversion");
}

function design(x:Inputs) {
  const {mm:h,t,div}=x,s=Math.abs(h),f=Math.sign(h),week=(x.week-9)/9;
  const rest=(r:number)=>Math.min(14,Math.max(4,r));
  const hr=rest(x.home_rest),ar=rest(x.away_rest);
  const short=Number(Math.min(hr,ar)<6);
  const d:Inputs={intercept:1,number:h/7,size:(s-5)/5,favorite:f,total:(t-44)/6,week,division:div,
    neutral:x.neutral,rest:(hr-ar)/4,combined_rest:(hr+ar-14)/5,short,
    m3:f*Number(s===3),m7:f*Number(s===7),under3:f*Number(s===2.5),over3:f*Number(s===3.5),
    under7:f*Number(s===6.5),over7:f*Number(s===7.5),large:Number(s>=10)*f,div_fav:div*f,
    div_size:div*h/7,late_fav:week*f,high_fav:f*(t-44)/6,
    low:Number(t<=40),high:Number(t>=49),low_spread:Number(s<3),div_total:div*(t-44)/6,
    late_total:week*(t-44)/6,late_division:week*div,short_total:short*(t-44)/6,
    early:Number(x.week<=3),late:Number(x.week>=15)};
  for(const n of [3,8]){
    d["residual"+n]=x["cover"+n]/8;
    d["success"+n]=x["ats"+n];
    d["projection"+n]=(.5*x["margin"+n]+2-h)/7;
    d["power"+n]=(.5*x["line"+n]+2-h)/7;
    d["volatility"+n]=(x["abs_margin"+n]-10)/5*f;
  }
  return d;
}
function teamFeatures(x:Inputs,m:"s"|"t") {
  const spread=m==="s", b=spread?x.bs:x.be,gate=spread?3.5:4,reg=spread?b:x.re;
  const u=Math.sign(b),a=Math.abs(b),agree=b*reg>0?u:0;
  return {baseline:b/gate,confirmation:reg/4,small:a<gate?agree:0,middle:a>=gate&&a<7?agree:0,
    large:a>=7?agree:0,conflict:agree?0:u,large_change:u*Math.max(0,a-gate)/gate,
    rating:x[m+"_rate"]/7,pass_adv:x[m+"_pass"]/.15,rush_adv:x[m+"_run"]/.15,
    rest:spread?x.rest/4:(x.busy-14)/6,tempo:spread?x.s_pace/5:(x.t_pace-125)/6,
    favorite_or_high:spread?Math.sign(x.mm):(x.t-45)/6,division:x.div,
    key:[3,7].includes(Math.abs(x.mm))?u:0};
}
function totalSupport(x:Inputs) {
  const b=x.be,edge=b+2*x.t_adj;
  return {total_flow:x.t_raw/2,gap:(x.o_money-50)/20-(x.o_tickets-50)/20,
    base_agrees:b*x.t_adj>0?Math.sign(b):0,cross:b*edge<0?Math.sign(edge):0,
    market_cf:b*x.t_move>0?Math.sign(b):0};
}

export function scoreNflAstra(x:Inputs,away:string,home:string) {
  const designRow=design(x);
  return (["s","t"] as const).map(m=>{
    const spread=m==="s", spec=frozen[m],market=spread?"Spread" as const:"Total" as const;
    const prior=sigmoid(dot(spec.long,{...designRow,large:Number(Math.abs(x.mm)>=10)*(spread?Math.sign(x.mm):1)},3));
    const offset=.25*Math.log(prior/(1-prior)),features=teamFeatures(x,m);
    const team=spec.team.reduce((sum,w)=>sum+(offset+dot(w,features,2.5)),0)/spec.team.length;
    const flow=spread?0:dot(frozen.t.support,totalSupport(x),2);
    const p=sigmoid(team+flow), probability=Math.max(p,1-p),d=Math.sign(p-.5);
    const start=spread?x.mm:x.t, edge=quantile(p)*spec.scale;
    const context=quantile(sigmoid(offset))*spec.scale, teamEdge=quantile(sigmoid(team))*spec.scale;
    const line=spread?-d*x.mm:x.t;
    const push=Number.isInteger(start)?(spec.push as Inputs)[String(Math.abs(start))]??0:0;
    const side=d===0?"Pass":spread?(d>0?home:away):(d>0?"Over":"Under");
    const qualified=d!==0 && qualifies(market,edge,probability);
    return {market,side,line,edge,projection:start+edge,probability,push,win:probability*(1-push),
      loss:(1-probability)*(1-push),context,team:teamEdge-context,flow:edge-teamEdge,qualified};
  });
}
export type NflAstraProjection=ReturnType<typeof scoreNflAstra>[number];
