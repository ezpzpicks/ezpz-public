"use client";
import {useState} from "react";
import {TeamLogoName} from "./TeamLogoName";
import approved from "../data/nfl-approved-portraits.json";
// NBA game feeds and the site's existing team-logo directory use different aliases.
const nbaLogoTeams:Record<string,string>={GSW:"Golden State Warriors",NOP:"New Orleans Pelicans",NYK:"New York Knicks",SAS:"San Antonio Spurs",UTA:"Utah Jazz",WAS:"Washington Wizards"};
type Asset={playerId:string; path:string; rightsReference:string};
export default function PlayerPortrait({name,id,image,team,sport="NFL"}:{name:string;id?:string;image?:string;team:string;sport?:"NBA"|"NFL"}) {
  const [failed,setFailed]=useState("");
  const asset=sport==="NFL" && (approved as Asset[]).find(a=>a.playerId===id && /^00-\d{7}$/.test(a.playerId) &&
    a.rightsReference.trim() && a.path==="/players/"+a.playerId+".webp");
  const src=(asset && asset.path) || image;
  return <span className="portrait" aria-hidden="true"><span className="backdrop"><TeamLogoName sport={sport} team={sport==="NBA"?(nbaLogoTeams[team]??team):team} text="" compact/></span>
    {src && failed!==src && <img src={src} alt="" loading="lazy" onError={()=>setFailed(src)}/>}
    <style jsx>{`.portrait{position:relative;display:inline-grid;place-items:center;flex:0 0 42px;width:42px;height:46px;border-radius:10px;background:#163149;color:#b9d4e9;font-weight:800;overflow:hidden}.backdrop{display:grid;place-items:center;opacity:.4;transform:scale(1.8)}.portrait>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}`}</style>
  </span>;
}
