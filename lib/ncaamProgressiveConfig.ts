import { gunzipSync } from "node:zlib";
import type { NcaamProgressiveWeights, VenueFinal } from "./ncaamProgressive";

type Pack = { weights:NcaamProgressiveWeights; seedThrough:string; finals:VenueFinal[] };
let cached: Pack | undefined;

/** Runtime only: Work's coefficients and replay seed are not in public git or API responses. */
export function readNcaamProgressivePack():Pack {
  if (cached) return cached;
  const value=process.env.NCAAM_PROGRESSIVE_V2_PACK;
  if (!value) throw Error("Progressive model parameters not configured");
  const p:Pack=JSON.parse(gunzipSync(Buffer.from(value,"base64"),{maxOutputLength:512_000}).toString("utf8"));
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(p.seedThrough) || !Number.isFinite(Date.parse(p.weights?.training_cutoff)) ||
      !Array.isArray(p.finals) || p.finals.length===0 || new Set(p.finals.map(g=>g.id)).size!==p.finals.length ||
      p.finals.some(g=>![g.id,g.homeId,g.awayId].every(s=>/^\d+$/.test(s)) || g.homeId===g.awayId ||
        ![g.tip,g.available,g.spread,g.total].every(Number.isFinite) || g.available<=g.tip) ||
      [p.weights.S,p.weights.T].some(w=>!Number.isFinite(w.scale) || w.scale<=0 ||
        !Array.isArray(w.market?.beta) || w.market.beta.length!==8 || !w.market.beta.every(Number.isFinite) ||
        !Array.isArray(w.team?.beta) || w.team.beta.length!==5 || !w.team.beta.every(Number.isFinite)))
    throw Error("Invalid progressive model parameters");
  cached=p;
  return p;
}
