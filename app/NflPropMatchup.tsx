"use client";

import type { NflPropResearch } from "../lib/nflPropMatchupResearch";

const labels = { supports: "Matchup supports", mixed: "Mixed matchup", opposes: "Matchup caution",
  neutral: "Neutral matchup", limited: "Limited evidence", unpriced: "Matchup preview" };

export default function NflPropMatchup({ research, reasoning = "" }: {
  research: NflPropResearch | null; reasoning?: string;
}) {
  if (!research) return <details className="prop-research legacy">
    <summary>Matchup analysis</summary>
    <p>Detailed matchup research was not captured with this saved play.</p>
    {reasoning ? <><strong>Saved model reasoning</strong><p>{reasoning}</p></> : null}
    <style jsx>{`details{margin-top:16px;padding-top:14px;border-top:1px solid var(--ez-border);font-size:.875rem;line-height:1.55}summary{cursor:pointer;font-weight:750;min-height:32px}p{color:var(--ez-muted);overflow-wrap:anywhere}`}</style>
  </details>;
  return <section className="prop-research" aria-label="Player prop matchup analysis">
    <div className={`research-label ${research.verdict}`}>{labels[research.verdict]}</div>
    <p className="research-summary">{research.summary}</p>
    <details>
      <summary>Full matchup analysis</summary>
      <div className="research-content">
        <div><h4>Case against the line</h4><p>{research.lineCase}</p></div>
        {research.usage.length ? <div><h4>Player usage</h4><ul>{research.usage.map((item, i) => <li key={i}>{item}</li>)}</ul></div> : null}
        {research.gameContext.length ? <div><h4>Game conditions &amp; personnel</h4><ul>{research.gameContext.map((item, i) => <li key={i}>{item}</li>)}</ul></div> : null}
        {research.matchups.length ? <div><h4>Defensive matchups</h4><p className="research-note">Rank 1 = fewest allowed. All ranks show the size of the comparison group.</p>
          <div className="matchup-facts">{research.matchups.map((item, i) => <div className="matchup-fact" key={i}>
            <div className="fact-title"><strong>{item.label}</strong>{item.rank != null && item.teams != null ? <span>#{item.rank} of {item.teams}</span> : null}</div>
            <p>{item.detail}</p>
            {item.games != null ? <span className="research-note">Defense: {item.games} games{item.sample != null ? ` · ${item.sample} classified opportunities` : ""}</span> : null}
          </div>)}</div>
        </div> : null}
        {research.risks.length ? <div><h4>What could hurt the play</h4><ul>{research.risks.map((item, i) => <li key={i}>{item}</li>)}</ul></div> : null}
        {research.missing.length ? <div><h4>Data still needed</h4><ul>{research.missing.map((item, i) => <li key={i}>{item}</li>)}</ul></div> : null}
        <div className="research-method"><h4>Sources &amp; sample</h4><p>{research.season} regular season through Week {research.throughWeek}. Saved with this play.</p><p>{research.method}</p>
          <ul>{research.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.label}</a></li>)}</ul>
        </div>
      </div>
    </details>
    <style jsx>{`
      .prop-research{margin-top:16px;padding-top:14px;border-top:1px solid var(--ez-border);font-size:.875rem;line-height:1.55;overflow-wrap:anywhere}.research-label{font-size:.875rem;font-weight:800;color:#b7c9df}.research-label.supports{color:#aef2c6}.research-label.mixed,.research-label.opposes{color:#f5cc94}.research-summary{margin:7px 0 10px;color:var(--ez-muted)}summary{cursor:pointer;font-weight:750;min-height:36px;padding:7px 0}.research-content{display:grid;gap:18px;margin-top:12px}.research-content h4{font-size:.9rem;margin:0 0 7px}.research-content p{margin:0;color:var(--ez-muted)}ul{margin:5px 0 0;padding-left:19px;color:var(--ez-muted)}li+li{margin-top:7px}.research-note{font-size:.8rem;color:var(--ez-muted)}.matchup-facts{display:grid;gap:8px;margin-top:10px}.matchup-fact{padding:11px;border:1px solid var(--ez-border);border-radius:12px}.fact-title{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:5px}.fact-title strong{font-size:.85rem}.fact-title span{font-size:.8rem;white-space:nowrap;color:#9ccaff}.research-method{padding-top:14px;border-top:1px solid var(--ez-border)}.research-method p+p{margin-top:8px}.research-method a{color:#9ccaff;text-decoration:underline}
    `}</style>
  </section>;
}
