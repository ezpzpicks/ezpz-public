// Read-only, one-unit tracking. Never overwrite signed odds or outcomes.
export type PerformanceOutcome = "W"|"L"|"P"|"VOID"|"Pending";
export function recordedAmericanOdds(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const raw=String(value).trim();
  if (!/^[+-]?\d+$/.test(raw)) return null;
  const n=Number(raw);
  return Number.isSafeInteger(n) && Math.abs(n)>=100 ? n : null;
}
export function settledUnits(result:PerformanceOutcome, odds:unknown):number|null {
  if(result==="L")return -1;
  if(result==="P"||result==="VOID")return 0;
  const price=recordedAmericanOdds(odds);
  return result==="W"&&price!==null ? price>0 ? price/100 : 100/Math.abs(price) : null;
}
export function pinnedPropPrice(q:{thesis?:string;overOdds?:number;underOdds?:number}|undefined) {
  return recordedAmericanOdds(q?.thesis==="Over"?q.overOdds:q?.thesis==="Under"?q.underOdds:null);
}
export function performanceUnit(row:{outcome:PerformanceOutcome;netUnits?:number|null;odds?:unknown}, standard=false){
  if(row.outcome==="Pending")return {units:null,estimated:false};
  if(row.outcome!=="W")return {units:settledUnits(row.outcome,null),estimated:false};
  if(typeof row.netUnits==="number"&&Number.isFinite(row.netUnits)&&row.netUnits>0)
    return {units:row.netUnits,estimated:false};
  const price=standard?-110:recordedAmericanOdds(row.odds);
  return {units:settledUnits(row.outcome,price??-110),estimated:price===null};
}
export function summarizePerformance(rows:{outcome:PerformanceOutcome;netUnits?:number|null;odds?:unknown}[],standard=false){
  const count=(outcome:PerformanceOutcome)=>rows.filter(r=>r.outcome===outcome).length;
  const wins=count("W"),losses=count("L"),pushes=count("P"),voids=count("VOID"),pending=count("Pending");
  const risk=wins+losses+pushes;
  const items=rows.map(row=>performanceUnit(row,standard));
  const units=items.reduce((sum,item)=>sum+(item.units??0),0);
  return {wins,losses,pushes,voids,pending,risk,units,estimated:items.filter(x=>x.estimated).length,
    roi:risk?units/risk*100:null,winPct:wins+losses?100*wins/(wins+losses):null};
}
