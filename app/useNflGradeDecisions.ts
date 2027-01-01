"use client";
import { useEffect,useState } from "react";
import type { NflGradeMarket } from "../lib/nflPublicGrades";
import type { NflAstraProjection } from "../lib/nflAstra";
type ReceiptMarket=Omit<NflGradeMarket,"grade"> & {grade:"A"|"B"|"Primary"};
export type Card={gameId:string;away:string;home:string;date:string;tipoff:string;source:string;publishedAt:string;sealedAt?:string;confirmedAt:string;markets:ReceiptMarket[];policy?:string;proof?:string;hash?:string;contextHash?:string;projections?:NflAstraProjection[];evidence?:{archiveRecovered?:true;builder:{build:string;phase:string;availabilityUnconfirmed?:true};market:{source:string;paired:number};cutoff:string;homeLine:number;total:number}};
export type PendingCard=Omit<Card,"publishedAt"|"source"> & {expiresAt:number;displayOnly?:true;savedDisplay?:true};
export type ContextReceipt={date:string;hash:string;frozenAt:string;games:Array<{id:string;tip:string;away:string;home:string}>};
export type Result={contextReceipt?:ContextReceipt;policy?:string;preview?:boolean;unavailable?:{gameId:string;reason:string}[];date:string;decisions:Card[];pendingAdjustedGrades?:PendingCard[];displayPendingPreviews?:PendingCard[];displaySavedProjections?:PendingCard[];enabled:boolean};
// UI only. The Work/publisher API continues to use pendingAdjustedGrades and
// decisions exclusively; displayPendingPreviews cannot imply a locked grade.
export function nflPendingForDisplay(view:Result|null|undefined,now:number) {
  if(!view?.enabled)return [];
  const verified=(view.pendingAdjustedGrades||[]).filter(c=>!c.displayOnly && !c.savedDisplay && c.expiresAt>now && now<Date.parse(c.tipoff));
  const preview=(view.displayPendingPreviews||[]).filter(c=>c.displayOnly===true && !c.savedDisplay && c.expiresAt>now && now<Date.parse(c.tipoff)
    && !verified.some(p=>p.gameId===c.gameId));
  return [...verified,...preview];
}
export function useNflGradeDecisions(date?:string) {
  const [result,setResult]=useState<Result|null>(null),[error,setError]=useState(false);
  useEffect(()=>{
    if (!date) return;
    const day=date;
    const control=new AbortController(); let timer:ReturnType<typeof setTimeout>;
    setResult(null);setError(false);
    async function read(){
      try{
        const res=await fetch("/api/nfl-graded-plays?date="+encodeURIComponent(day),{cache:"no-store",signal:control.signal});
        if(!res.ok) throw Error();
        const data=await res.json();
        if(!control.signal.aborted){setResult(data);setError(false);}
      }catch{if(!control.signal.aborted){setResult(null);setError(true);}}
      if(!control.signal.aborted) timer=setTimeout(read,60000);
    }
    void read();return ()=>{control.abort();clearTimeout(timer);};
  },[date]);
  const view=result?.date===date?result:null;
  return {view,error};
}
