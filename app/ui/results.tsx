import { TableScroll } from "../house/table-scroll";
import { TrendingUp, ArrowLeftRight, UsersRound } from "lucide-react";
import { dateTime, type Detail } from "./client";

const pct = (n: number | null | undefined) => n == null ? "Unavailable" : (n * 100).toFixed(2) + "%";
const pp = (n: number | null | undefined) => n == null ? "Unavailable" : `${n > 0 ? "+" : ""}${(n * 100).toFixed(2)} pp`;
const num = (n: number) => n.toLocaleString("en-US");
const ci = (interval?: number[] | null) => interval ? `${pp(interval[0])} to ${pp(interval[1])}` : "Unavailable";

export function Results({ detail }: { detail: Detail }) {
  const { frozen, run, results: r } = detail;
  if (!frozen || !run || !r) return <section className="card empty" data-empty-state><h2>No run in this environment</h2><p>Start an eligible revision to begin collecting results.</p></section>;
  const p = frozen.plan;
  return <div className="stack">
    <div className="result-banner" data-state={r.inconclusive ? "warning" : "complete"}>
      <div><strong>{r.inconclusive ? "Inconclusive" : "Primary result is directional"}</strong></div>
      <p>{run.state === "stopped" ? "Frozen results" : "Provisional results"} · Revision {frozen.revision} · {dateTime(r.cutoff)}</p>
      {r.reasons.length > 0 && <ul>{r.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    </div>
    <div className="summary-grid">
      <section className="card metric" data-ui="stat"><h2><TrendingUp aria-hidden size={16} style={{ color: "#1d4ed8" }} />Relative lift</h2><strong>{pct(r.primary.relative)}</strong><small>Compared with Control</small></section>
      <section className="card metric" data-ui="stat"><h2><ArrowLeftRight aria-hidden size={16} style={{ color: "#0f766e" }} />Absolute change</h2><strong>{pp(r.primary.delta)}</strong><small>{ci(r.primary.interval)} · 95% interval</small></section>
      <section className="card metric" data-ui="stat"><h2><UsersRound aria-hidden size={16} style={{ color: "#7c3aed" }} />Exposed units</h2><strong>{num(r.exposed[0] + r.exposed[1])}</strong><small>{num(p.minimum)} required per arm</small></section>
    </div>
    <section className="card">
      <div className="card-title"><div><h2>Primary outcome</h2><p>{p.metric}</p></div></div>
      <TableScroll tabIndex={0} role="region" aria-label="Primary outcome by variant">
        <table className="outcome-table"><thead><tr><th scope="col">Variant</th><th scope="col">Exposed</th><th scope="col">Converted</th><th scope="col">Rate</th></tr></thead>
          <tbody>{[p.controlLabel, p.treatmentLabel].map((label, i) => <tr key={i}><th scope="row">{label}<small>{i ? "Treatment" : "Control"} · {i ? 100 - p.allocation : p.allocation}% allocation</small></th><td>{num(r.exposed[i])}</td><td>{num(r.primary.counts[i])}</td><td>{pct(r.primary.rates[i])}</td></tr>)}</tbody></table>
      </TableScroll>
      <p className="body-note">Fixed-horizon interpretation. The 95% interval estimates the absolute difference using independent proportions. Minimum exposure and duration are declared thresholds.</p>
    </section>
    <div className="two-grid">
      <section className="card padded"><h2>Split and duration</h2>
        <dl className="facts"><dt>Split check</dt><dd>{r.p === null ? "Unavailable (expected counts below five)" : r.p < .001 ? "Sample ratio mismatch" : "No mismatch detected"}</dd>
          <dt>Split p-value</dt><dd>{r.p === null ? "Unavailable" : r.p === 0 ? "< 1e-300" : r.p < .001 ? r.p.toExponential(2) : r.p.toFixed(3)}</dd>
          <dt>Active time</dt><dd>{r.runningHours.toFixed(2)} h of {p.hours} h minimum</dd></dl>
      </section>
      <section className="card padded"><h2>Guardrail</h2>
        {r.guardrail ? <><p className="muted">{p.guardrail}</p><dl className="facts">
          <dt>Adverse rate</dt><dd>{pct(r.guardrail.rates[0])} → {pct(r.guardrail.rates[1])}</dd>
          <dt>Change and limit</dt><dd>{pp(r.guardrail.delta)} · {p.guardrailLimit} pp maximum</dd>
          <dt>95% interval</dt><dd>{ci(r.guardrail.interval)}</dd>
        </dl>{r.breached || r.guardrailRisk ? <p className="warning">{r.breached ? "Observed change exceeds the limit." : "The interval allows for a breach of the limit."}</p> : null}</>
          : <p className="muted">No guardrail was declared for this revision.</p>}
      </section>
    </div>
  </div>;
}
