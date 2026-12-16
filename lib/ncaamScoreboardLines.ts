import { parseHTML } from "linkedom";
import type { NcaamGame } from "./ncaamMarketCore";
import { ncaamDate, ncaamTeamKey } from "./ncaamMarketCore";
import { hasNcaamSplitMarket, NCAAM_SCOREBOARD_AGE_MS, NCAAM_SCOREBOARD_BASE, NCAAM_SCOREBOARD_SOURCE } from "./ncaamLineFallbackView";
type Row = Record<string,string>;

const one = (scope:ParentNode, selector:string) => {
  const found = scope.querySelectorAll(selector);
  return found.length===1 ? found[0] : undefined;
};
const text=(v?:Element)=>v?.textContent?.trim().replaceAll("−","-") || "";
const spread=(s:string) => /^pk$/i.test(s) ? 0 : /^[+-]\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN;
function total(s:string,side:string) {
  const m=s.match(/^([ou])\s*(\d+(?:\.\d+)?)$/i);
  return m?.[1].toLowerCase()===side ? Number(m[2]) : NaN;
}

export function parseNcaamScoreboardLines(html:string, games:NcaamGame[], existing:Row[], now:number, observed:number) {
  if (!(observed <= now && now-observed <= NCAAM_SCOREBOARD_AGE_MS)) return [];
  const {document}=parseHTML(html);
  const candidates = new Map<string,Row[]>();
  // The scoreboard exposes current handicap/total independently of consensus.
  // Do not use opening quotes, line movement, a single side, or an alias-only join.
  for (const card of document.querySelectorAll(".event-card[id^='ncaab.'][data-live='2']")) {
    const id = card.id.match(/^ncaab\.(\d+)$/)?.[1];
    const time = Date.parse(one(card,".event-card-header [data-field='state']")?.getAttribute("data-value") || "");
    if (!id || !(time>now) || 1000*Number(card.getAttribute("data-time"))!==time) continue;
    const a=one(card,"tr.event-card-row[data-side='away']"), h=one(card,"tr.event-card-row[data-side='home']");
    if (!a || !h) continue;
    const name = (row:Element) => one(row,".team-name a[aria-label]")?.getAttribute("aria-label") || "";
    const an=ncaamTeamKey(name(a)), hn=ncaamTeamKey(name(h));
    if (!an || !hn || an===hn) continue;
    const matches=games.filter(g => g.status === "STATUS_SCHEDULED" && !g.completed && g.date === ncaamDate(time)
      && Date.parse(g.tipoff)===time && g.aliases.away.some(x=>ncaamTeamKey(x)===an) && g.aliases.home.some(x=>ncaamTeamKey(x)===hn));
    if (matches.length!==1) continue;
    const g=matches[0], gameKey=`${g.date}|ncaam|${g.gameId}`;
    const result=candidates.get(g.gameId);
    if (result) { result.splice(0); continue; } // Ambiguous provider event.
    const rows:Row[]=[];
    candidates.set(g.gameId,rows);
    const path=one(card,".event-card-buttons a[href^='/ncaab/']")?.getAttribute("href") || "";
    if (!/^\/ncaab\/[a-z0-9-]+$/.test(path)) continue;
    const value=(row:Element, market:string, side:string)=>text(one(row,`td[data-field='current-${market}'][data-side='${side}'] .data-value`));
    const as=spread(value(a,"spread","away")), hs=spread(value(h,"spread","home"));
    const o=total(value(a,"total","over"),"o"), u=total(value(h,"total","under"),"u");
    const matchRow = {"Game Key":gameKey,"Game Time":g.tipoff,"Away Team":g.away,"Home Team":g.home};
    for (const [market,line,valid] of [["Spread",hs,Math.abs(as+hs)<1e-6 && Math.abs(hs)<=100],
          ["Total",o,o>0 && o<300 && o===u]] as const) {
      if (!valid || hasNcaamSplitMarket(matchRow,existing,market,now)) continue;
      rows.push({ Date:g.date,"Game ID":g.gameId,"Game Key":gameKey,"Game Time":g.tipoff,Game:`${g.away} @ ${g.home}`,
        "Away Team":g.away,"Home Team":g.home,"Away Team ID":g.awayId,"Home Team ID":g.homeId,
        Market:market,Selection:market==="Spread"?g.home:"O/U",Line:String(line),"Updated At":new Date(observed).toISOString(),
        Source:NCAAM_SCOREBOARD_SOURCE,"Source URL":NCAAM_SCOREBOARD_BASE+path,"Provider Event ID":id });
    }
  }
  return Array.from(candidates.values()).flat();
}

export async function fetchNcaamScoreboardLines(date:string, games:NcaamGame[], splits:Row[]) {
  const url = `${NCAAM_SCOREBOARD_BASE}/ncaab?date=${encodeURIComponent(date)}`;
  const response=await fetch(url,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000)});
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) throw Error("ScoresAndOdds scoreboard unavailable");
  const html=await response.text(), now=Date.now();
  const age=Number(response.headers.get("age") || "0");
  const serverDate=Date.parse(response.headers.get("date") || "");
  if (html.length>3_000_000 || !Number.isFinite(age) || age<0 || !Number.isFinite(serverDate) || serverDate>now+60_000) return [];
  return parseNcaamScoreboardLines(html,games,splits,now,Math.min(now-age*1000,serverDate));
}
