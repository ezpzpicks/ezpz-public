"use client";
import { useEffect,useState } from "react";

export function usePendingGradeClock(cards?:{expiresAt?:number}[]) {
  const [,tick]=useState(0),now=Date.now();
  const expiry=Math.min(...(cards||[]).map(c=>c.expiresAt??0).filter(t=>t>now));
  useEffect(()=>{
    if (!Number.isFinite(expiry)) return;
    const update=()=>tick(n=>n+1);
    const timer=window.setTimeout(update,Math.max(0,expiry-Date.now())+1);
    document.addEventListener("visibilitychange",update);
    return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",update);};
  },[expiry]);
  return now;
}
