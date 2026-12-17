"use client";

import { Button } from "./primitives/button";
import { Textarea } from "./primitives/textarea";
import { Input } from "./primitives/input";
import { useLayoutEffect, useRef, useState } from "react";
import { dateTime, message, request, type Detail, type Environment, type Team, type Workspace } from "./client";
import { Action, Badge, Field, Form } from "./controls";

const roles = ["editor", "reviewer", "viewer", "admin"];
export function TeamPanel({ workspace, team, uid, reload }: { workspace: Workspace; team: Team; uid: string; reload: () => Promise<void> }) {
  const [status, setStatus] = useState("");
  async function save(action: string, data: object) {
    try {
      await request(action, { data: { ...data, workspace: workspace.id } });
      setStatus(action === "invite" ? "Invitation submitted to managed mail." : "Workspace access updated.");
    } finally { await reload(); }
  }
  return <div className="stack">
    <section className="card padded"><h2>Members</h2>
      <ul className="plain-list">{team.members.map(member => <li key={member.uid} className="member">
        <div><strong>{member.email}</strong><div><Badge value={member.active ? member.role : "Revoked"} /></div></div>
        {workspace.role === "admin" && member.active && member.uid !== uid && <details>
          <summary>Manage {member.email}</summary>
          <Form label="Save role" onSave={data => save("member-role", { ...data, uid: member.uid })}>
            <Field label="Role"><select name="role" defaultValue={member.role}>{roles.map(role => <option key={role}>{role}</option>)}</select></Field>
          </Form>
          <Action title="Revoke member" label="Revoke access" save={() => save("revoke-member", { uid: member.uid })} />
        </details>}
      </li>)}</ul>
    </section>
    {workspace.role === "admin" && <>
      <section className="card padded"><h2>Invite a teammate</h2>
        <Form label="Send invitation" onSave={data => save("invite", data)}>
          <div className="fields"><Field label="Email"><Input type="email" name="email" required maxLength={254} /></Field>
            <Field label="Role"><select name="role">{roles.map(role => <option key={role}>{role}</option>)}</select></Field></div>
        </Form>
        {status && <p role="status" className="notice">{status}</p>}
      </section>
      <section className="card padded"><h2>Invitations</h2>
        {team.invitations.length === 0 && <p className="muted">No invitations have been sent.</p>}
        <ul className="plain-list">{team.invitations.map(item => <li key={item.id} className="member">
          <div><strong>{item.email}</strong><p>{item.role} · {item.delivery} · {item.used ? "Accepted" : item.revoked ? "Revoked" : `Expires ${dateTime(item.expires)}`}</p></div>
          {!item.used && <div className="actions">
            <Action title={`Reissue invitation to ${item.email}`} label="Send fresh invitation" save={() => save("invite", { email: item.email, role: item.role })} />
            {!item.revoked && <Action title={`Revoke invitation to ${item.email}`} label="Revoke invitation" save={() => save("revoke-invite", { invitation: item.id })} />}
          </div>}
        </li>)}</ul>
      </section>
    </>}
  </div>;
}

export function RunControls({ detail, workspace, uid, save }: { detail: Detail; workspace: Workspace; uid: string; save: (action: string, data: object) => Promise<void> }) {
  const { run, frozen, results } = detail;
  const heading = useRef<HTMLHeadingElement>(null);
  const stoppingRun = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (run?.state === "stopped" && stoppingRun.current === run.id) {
      stoppingRun.current = null;
      heading.current?.focus();
    }
  }, [run?.id, run?.state]);
  if (!run || !frozen || !results) return null;
  const owns = workspace.role === "admin" || (workspace.role === "editor" && frozen.owner === uid);
  const risk = results.inconclusive || results.breached || results.guardrailRisk;
  return <section className="card padded">
    <h2 ref={heading} tabIndex={-1}>{run.state === "stopped" ? "Decision and rollout" : "Run controls"}</h2>
    {run.state === "stopped" ? <>
      <p className="muted">The run serves baseline. Record the team’s recommendation here and track any external release separately.</p>
      <dl className="facts"><dt>Recommendation</dt><dd>{run.decision ? <><strong>{run.decision.recommendation}</strong> · {run.decision.reason}</> : "No decision recorded"}</dd>
        {run.decision?.exception && <><dt>Risk rationale</dt><dd>{run.decision.exception}</dd></>}
        <dt>External release</dt><dd>{run.rollout ? `${run.rollout.status} · ${run.rollout.reason}` : "No release observation recorded"}</dd></dl>
      {owns && <div className="actions">
        <Action title="Record decision" label="Save recommendation" save={data => save("decision", data)}>
          <Field label="Recommendation"><select name="recommendation" defaultValue="Hold"><option>Hold</option><option>Retest</option><option>Ship</option></select></Field>
          {risk && <Field label="Risk rationale (required for Ship)"><Textarea name="exception" maxLength={1500} rows={2} /></Field>}
        </Action>
        {run.decision && <Action title="Record external release" label="Save observation" save={data => save("rollout", data)}>
          <Field label="Release status"><select name="status"><option>Pending</option><option>Released externally</option><option>Not released</option></select></Field>
        </Action>}
      </div>}
    </> : <>
      <p className="muted">{run.state === "paused" ? "Paused evaluations serve baseline. Resuming keeps assignments and requires fresh receipts."
        : "Evaluations can serve either arm. A pause or stop immediately invalidates outstanding receipts."}</p>
      {owns && <div className="actions">
        <Action title={run.state === "paused" ? "Resume run" : "Pause run"} label={run.state === "paused" ? "Resume" : "Pause"} save={data => save(run.state === "paused" ? "resume" : "pause", data)} />
        <Action title="Stop run" label="Stop permanently" save={async data => {
          stoppingRun.current = run.id;
          try { await save("stop", data); }
          catch (error) {
            stoppingRun.current = null;
            throw error;
          }
        }}><p>Stop freezes results and permanently returns this run to baseline.</p></Action>
      </div>}
    </>}
  </section>;
}

type Assignment = { enabled: boolean; arm: string; treatment?: boolean; metric?: string; guardrail?: string | null; receipt: string | null };
const baseline: Assignment = { enabled: false, arm: "control", receipt: null };

export function Integration({ workspace, project, environment, detail }: { workspace: Workspace; project: string; environment: Environment; detail: Detail }) {
  const [secret, setSecret] = useState("");
  const [subject, setSubject] = useState("sample-acct-73");
  const [off, setOff] = useState(true);
  const [evaluation, setEvaluation] = useState<Assignment>(baseline);
  const [exposed, setExposed] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const canSample = environment === "development" && detail.run && ["admin", "editor"].includes(workspace.role);
  const scoped = { workspace: workspace.id, project, environment, experiment: detail.draft.experiment, run: detail.run?.id };
  function reset() { setEvaluation(baseline); setExposed(false); setStatus(""); setError(""); }
  async function perform(action: "evaluate" | "expose" | "convert") {
    setPending(true); setError("");
    try {
      if (action === "evaluate") {
        setEvaluation(baseline); setExposed(false);
        const result = off ? baseline : await request<Assignment>("sample-evaluate", {
          data: { ...scoped, subject }, signal: AbortSignal.timeout(1500),
        });
        setEvaluation(result);
        setStatus(result.enabled ? "Variant evaluated. Confirm the rendered exposure to enable conversion." : "Baseline rendered. Telemetry is off.");
      } else if (!off && evaluation.receipt) {
        await request("sample-event", { data: { ...scoped, subject, receipt: evaluation.receipt,
          event: crypto.randomUUID(), metric: action === "expose" ? "$exposure" : evaluation.metric } });
        if (action === "expose") setExposed(true);
        setStatus(action === "expose" ? "Exposure accepted." : "Conversion accepted.");
      }
    } catch (error) {
      setError(message(error));
      setEvaluation(baseline); setExposed(false); setStatus("Baseline rendered.");
    } finally { setPending(false); }
  }
  return <div className="stack">
    <section className="card padded"><h2>Server integration</h2>
      <p>Use the selected environment credential from your product server. Evaluate with a stable, opaque ID, render the returned variant, then record exposure and conversion in order.</p>
      <dl className="facts"><dt>Experiment ID</dt><dd><code>{detail.draft.experiment}</code></dd><dt>Run ID</dt><dd><code>{detail.run?.id ?? "Start a run to create an ID"}</code></dd></dl>
      <a href="/integration/trial-tern.mjs" download>Download the JavaScript integration</a>
      {workspace.role === "admin" && <div className="actions">
        <Action title="Rotate environment credential" label="Rotate credential" save={async () => {
          const result = await request<{ credential: string }>("rotate", { data: scoped });
          setSecret(result.credential);
        }}><p>The previous credential will immediately stop working in this environment.</p></Action>
      </div>}
      {secret && <p className="notice"><strong>Copy this credential now.</strong><br /><code>{secret}</code></p>}
    </section>
    <section className="card padded"><h2>Browser sample</h2>
      {!canSample ? <p className="muted">Select a Development run to use the browser sample as an editor or administrator.</p> : <>
        <div className="fields">
          <Field label="Opaque test subject"><Input value={subject} disabled={pending} onChange={event => { setSubject(event.target.value); reset(); }} /></Field>
          <label className="check"><Input type="checkbox" checked={off} disabled={pending} onChange={event => { setOff(event.target.checked); reset(); }} /> Local Off</label>
        </div>
        <div className="sample-render" aria-live="polite">
          <Badge value={evaluation.enabled ? evaluation.arm : "Baseline"} />
          <h3>{evaluation.treatment ? "Your first project checklist" : "Create your first project"}</h3>
          {evaluation.treatment ? <ol><li>Name your project</li><li>Choose a template</li><li>Create the project</li></ol> : <p>Start organizing your team’s work.</p>}
        </div>
        <div className="actions"><Button className="button primary" disabled={pending} onClick={() => void perform("evaluate")}>Evaluate variant</Button>
          <Button variant="outline" className="button" disabled={pending || off || !evaluation.enabled || exposed} onClick={() => void perform("expose")}>Confirm rendered exposure</Button>
          <Button variant="outline" className="button" disabled={pending || !exposed} onClick={() => void perform("convert")}>Create project · record conversion</Button></div>
        {error && <p role="alert" className="warning">{error}</p>}{status && <p role="status">{status}</p>}
      </>}
    </section>
  </div>;
}
