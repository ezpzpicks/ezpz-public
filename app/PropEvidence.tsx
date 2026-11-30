import type {ReactNode} from "react";
import type {EvidenceBlock} from "../lib/nflEditorialFindings";
export function time(stamp:string) {
  return new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(new Date(stamp));
}
type EvidenceSection = {title:string; block:EvidenceBlock; retrievedAt?:string};

export function WhyItFits({why,sample,sections=[],caveat,sources}:{
  why:string; sample?:string; sections?:EvidenceSection[]; caveat?:string; sources?:ReactNode;
}) {
  return <details className="analysis"><summary>Why it fits</summary>
    <div className="reading">
      <p className="rationale">{why}</p>
      {sample && <p className="sample">{sample}</p>}
      {sections.map(({title,block})=><section key={title}>
        <h5>{title}</h5>
        <dl>{block.metrics.map((metric,i)=><div key={i}>
          <dt>{metric.label}</dt><dd><strong>{metric.value}</strong>
            {metric.rank!==undefined && <span> · #{metric.rank} of {metric.outOf}</span>}
            <small>{metric.sample}</small></dd>
        </div>)}</dl>
      </section>)}
      {caveat && <section className="risk"><h5>What could hurt it</h5><p>{caveat}</p></section>}
      <details className="references"><summary>Sources and review</summary>
        {sections.map(({title,block,retrievedAt})=><p key={title}><a href={block.source}>{title} source</a><br/>
          {retrievedAt?"Evidence through ":"Observed "}{time(block.observedAt)}{retrievedAt && <><br/>Retrieved {time(retrievedAt)}</>}</p>)}
        {sources}
      </details>
    </div>
    <style jsx>{`
      summary{min-height:44px;align-content:center;cursor:pointer}
      summary:focus-visible,a:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      .reading{max-width:68ch;font-size:1rem;line-height:1.55;overflow-wrap:anywhere;padding-bottom:4px}
      .reading p{margin:0}.sample,dd small,.references{color:var(--ez-muted)}
      .sample,dd small{font-size:.9rem}.reading .sample{margin-top:8px}
      section,.references{border-top:1px solid var(--ez-border);margin-top:16px;padding-top:12px}
      .analysis>summary{color:var(--props-blue);font-weight:700}
      h5{color:var(--props-blue);font-size:1.15rem;font-weight:760;line-height:1.4;margin:0 0 8px}dl,dt,dd{margin:0}
      section+section:not(.risk) h5{color:var(--props-cyan)}
      .risk h5{color:var(--props-amber)}
      dd strong{font-size:1.14rem;line-height:1.4;font-weight:730;font-variant-numeric:tabular-nums;color:var(--ez-text)}
      dl>div+div{margin-top:12px}dd small{display:block}dd span{font-size:.9rem}
      .references{font-size:.9rem;padding-top:0}.references p,.references :global(p){margin:0 0 10px}
      a,.references :global(a){color:inherit;text-decoration:underline;text-underline-offset:2px}
    `}</style>
  </details>;
}
