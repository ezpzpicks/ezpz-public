export type NcaafLine = {
  id: string; date: string; tip: number; observed: number; away: string; home: string;
  spread?: number; total?: number; providerId: string; sourceUrl: string;
};
export const ncaafLineAge = 35 * 60_000;
type Row = Record<string,string>;
export function ncaafDisplayDate(now:number) {
  return new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}
export function ncaafDisplayLine(lines:NcaafLine[],row:Row,now:number) {
  if(row.Status!=="STATUS_SCHEDULED" || row.Completed!=="FALSE" || row["Time Valid"]!=="TRUE") return;
  const date=row.Date||row["Game Date"], tip=Date.parse(row["Source Game Time"]);
  const found=lines.filter(x=>x.date===date && x.id===row["Game ID"] && x.tip===tip && tip>now
    && x.away===row["Away Team"] && x.home===row["Home Team"] && x.observed<=now && now-x.observed<ncaafLineAge);
  return found.length===1 ? found[0] : undefined;
}
export function ncaafLineMarket(name:"Spread"|"Total", line:number, away:string, home:string, awayScore:number|null, homeScore:number|null) {
  const signed=(n:number)=>n>0 ? "+"+n : n===0 ? "PK" : String(n);
  const hasScore=awayScore!=null && homeScore!=null && awayScore>0 && homeScore>0;
  const edge=hasScore ? name==="Spread" ? homeScore-awayScore+line : homeScore+awayScore-line : null;
  const neutral=edge===null || Math.abs(edge)<1e-6;
  const selection=name==="Spread" ? neutral ? home+" "+signed(line)
    : edge!<0 ? away+" "+signed(-line) : home+" "+signed(line)
    : (neutral ? "O/U" : edge!<0 ? "Under" : "Over") + " "+line;
  return {name,selection,...(edge===null?{}:{detail:Math.abs(edge).toFixed(1)+" pt edge"})};
}
