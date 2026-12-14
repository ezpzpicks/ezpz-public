"use client";
import { useEffect,useState } from "react";
import type { NflGradeMarket } from "../lib/nflPublicGrades";
import type { NflAstraProjection } from "../lib/nflAstra";
type ReceiptMarket=Omit<NflGradeMarket,"grade"> & {grade:"A"|"B"|"Primary"};
export type Card={gameId:string;away:string;home:string;date:string;tipoff:string;source:string;publishedAt:string;confirmedAt:string;markets:ReceiptMarket[];policy?:string;proof?:string;hash?:string;contextHash?:string;projections?:NflAstraProjection[];evidence?:{builder:{build:string;phase:string};market:{source:string;paired:number};cutoff:string;homeLine:number;total:number}};
export type PendingCard=Omit<Card,"publishedAt"|"source"> & {expiresAt:number};
export type ContextReceipt={date:string;hash:string;frozenAt:string;games:Array<{id:string;tip:string;away:string;home:string}>};
export type Result={contextReceipt?:ContextReceipt;policy?:string;preview?:boolean;unavailable?:{gameId:string;reason:string}[];date:string;decisions:Card[];pendingAdjustedGrades?:PendingCard[];enabled:boolean};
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
