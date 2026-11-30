"use client";
import {useState} from "react";
import approved from "../data/nfl-approved-portraits.json";
type Asset={playerId:string; path:string; rightsReference:string};
export default function PlayerPortrait({name,id}:{name:string;id?:string}) {
  const [failed,setFailed]=useState("");
  const asset=(approved as Asset[]).find(a=>a.playerId===id && /^00-\d{7}$/.test(a.playerId) &&
    a.rightsReference.trim() && a.path==="/players/"+a.playerId+".webp");
  const initials=name.trim().split(/\s+/).slice(0,2).map(s=>s[0]).join("");
  return <span className="portrait" aria-hidden="true">{initials}
    {asset && failed!==asset.path && <img src={asset.path} alt="" loading="lazy" onError={()=>setFailed(asset.path)}/>}
    <style jsx>{`.portrait{position:relative;display:inline-grid;place-items:center;flex:0 0 42px;width:42px;height:46px;border-radius:10px;background:#163149;color:#b9d4e9;font-weight:800;overflow:hidden}.portrait img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}`}</style>
  </span>;
}
