import type { GradeBadge } from "./projectionGradeBadge";

type Row = Record<string,string>;
type ModelPlay = {playType:string;play:string;isGreen:boolean;game:string;awayTeam:string;homeTeam:string;playerTeam?:string;oddsLine:string};
export type MlbMoneylineGrade = {date:string;event:string;away:string;home:string;team:string;price:number;grade:"A"|"B"};

function eventKey(row:Row) {
  const keys=[row["Game Key"],row["Game ID"]].filter(Boolean).map(k=>String(k).trim().replace(/\.0$/,""));
  return keys.length && keys.every(k=>k===keys[0] && /^[1-9]\d*$/.test(k)) ? keys[0] : "";
}
function gameDate(row:Row) {
  const raw=row.Date?.trim() || "";
  const us=raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return us ? us[3]+"-"+us[1].padStart(2,"0")+"-"+us[2].padStart(2,"0") : raw;
}
function price(value:string|undefined) {
  const s=String(value??"").trim();
  return /^(?:[+-]\d{3,4}|\d{3})$/.test(s) && Math.abs(Number(s))>=100 ? Number(s) : null;
}
function savedDecision(row:Row,date:string):MlbMoneylineGrade|undefined {
  const event=eventKey(row),away=row["Away Team"],home=row["Home Team"];
  const grade=row["ML Grade"]?.trim().match(/^([AB]) moneyline$/i)?.[1].toUpperCase();
  const odds=price(row["ML Odds"]);
  if (!event || gameDate(row)!==date || !away || !home || away===home || (grade!=="A" && grade!=="B") || odds===null) return;
  // The saved tile may include a probability and grade suffix beside the selected team.
  const selection=row["Better ML"]?.trim().match(/^([^()[\]]+?)(?:\s+\(\d+(?:\.\d+)?%\))?(?:\s+\[([AB])\])?$/);
  if (!selection || (selection[2] && selection[2]!==grade)) return;
  const team=selection[1].trim();
  if (team!==away && team!==home) return;
  return {date,event,away,home,team,price:odds,grade};
}

// Historical decisions come from the original daily_slate rows, before archive merging.
// The current Model Plays feed also supplies the published selection and price, but
// omits its event ID. Do not attribute a play to either game of an ambiguous doubleheader.
export function mlbMoneylineGrades(rows:Row[],date:string,plays?:ModelPlay[]):MlbMoneylineGrade[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const dated=rows.filter(row=>gameDate(row)===date);
  return dated.flatMap(row=>{
    const c=savedDecision(row,date);
    if (!c || dated.filter(r=>eventKey(r)===c.event).length!==1) return [];
    const pair=dated.filter(r=>r["Away Team"]===c.away && r["Home Team"]===c.home);
    if (pair.some(r=>!eventKey(r))) return [];
    if (plays) {
      const label=row["Game Label"] || c.away+" at "+c.home;
      const matches=plays.filter(p=>p.play==="Moneyline" && p.isGreen && p.game===label &&
        p.awayTeam===c.away && p.homeTeam===c.home && p.playerTeam===c.team &&
        p.playType.toUpperCase()===c.grade+" MONEYLINE" && price(p.oddsLine)===c.price);
      if (matches.length!==1 || pair.filter(r=>(r["Game Label"] || c.away+" at "+c.home)===label).length!==1) return [];
    }
    return [c];
  });
}

export function mlbMoneylineBadge(row:Row,date:string,grades:MlbMoneylineGrade[]):GradeBadge|undefined {
  const shown=savedDecision(row,date);
  if (!shown) return;
  const matches=grades.filter(c=>c.event===shown.event && c.date===date);
  if (matches.length!==1) return;
  const c=matches[0];
  if (c.away===shown.away && c.home===shown.home && c.team===shown.team && c.price===shown.price && c.grade===shown.grade)
    return {grade:c.grade,pending:false};
}
