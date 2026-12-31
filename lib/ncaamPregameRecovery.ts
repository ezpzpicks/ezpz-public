import type { TursoRow as Row } from "./tursoStore";
import type { Evaluation, Forecast } from "./ncaamPrimaryEvidence";
import { primaryGradeWindow } from "./ncaamGradeWindow";

export const NCAAM_RECOVERY_FROM="2026-12-31", NCAAM_RECOVERY_APPROVED=Date.parse("2026-12-31T19:08:29Z");
export type NcaamRecoverySource="public_split_snapshots"|"weekly_market_trends";
export type NcaamRecovery={source:NcaamRecoverySource;quoteAt:string;forecastAt:string};
export const ncaamRecoveryDue=(date:string,tip:string,now:number)=>date>=NCAAM_RECOVERY_FROM && now>=NCAAM_RECOVERY_APPROVED && now>primaryGradeWindow(date,tip).sealBy;
export const ncaamRecoveryStatus=(g:Row)=>/^(STATUS_SCHEDULED|STATUS_IN_PROGRESS|STATUS_HALFTIME|STATUS_END_PERIOD|STATUS_FINAL)$/.test(g.Status||"");
export const recoveryGame=(g:Row)=>({...g,Status:"STATUS_SCHEDULED",Completed:"FALSE"});
export function validNcaamRecovery(r:any,date:string,tip:string,quote:string,forecast:string,seal:number,now:number){
  const t=Date.parse(tip),q=Date.parse(quote),f=Date.parse(forecast);
  return r && ["public_split_snapshots","weekly_market_trends"].includes(r.source) && r.quoteAt===quote&&r.forecastAt===forecast
    && ncaamRecoveryDue(date,tip,seal) && q<=f&&f<t&&seal>=f&&seal<=now;
}
export const recoveryReceipt=(source:NcaamRecoverySource,v:Evaluation):NcaamRecovery=>({source,quoteAt:v.quoteAt,forecastAt:v.lockedAt!});
export function recoveryForecasts(g:Row,forecasts:Forecast[],rows:Row[],source:NcaamRecoverySource) {
  const tip=Date.parse(g["Game Time"]);
  return forecasts.filter(f=>f.gameId===g["Game ID"] && f.market_tracking?.final_pregame===(source==="public_split_snapshots")
    && rows.length===4&&rows.every(r=>r["Updated At"]===f.market_tracking?.decision_as_of)
    && Date.parse(f.lockedAt)<tip&&Date.parse(f.market_tracking?.decision_as_of)<=Date.parse(f.lockedAt));
}
