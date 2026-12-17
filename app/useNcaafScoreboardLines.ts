"use client";
import { useEffect,useState } from "react";
import type { NcaafLine } from "../lib/ncaafScoreboardView";

export function useNcaafScoreboardLines(date:string|undefined) {
  const [saved,setSaved]=useState<{date:string;lines:NcaafLine[]}>();
  useEffect(()=>{
    if(!date) return;
    const abort=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    const fetchLines=async()=>{
      try {
        const response=await fetch(`/api/ncaaf-scoreboard-lines?date=${encodeURIComponent(date)}`,{signal:abort.signal});
        if(response.ok) {
          const payload=await response.json();
          if(!abort.signal.aborted && payload.date===date && Array.isArray(payload.lines)) setSaved(payload);
        }
      } catch { /* Existing fresh quotes expire; no effect on the board. */ }
      finally { if(!abort.signal.aborted) timer=setTimeout(fetchLines,120_000); }
    };
    void fetchLines();
    return ()=>{abort.abort();clearTimeout(timer);};
  },[date]);
  return saved && saved.date===date ? saved.lines : [];
}
