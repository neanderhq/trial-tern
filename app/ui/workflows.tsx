"use client";

import { ModalHead, modalClass } from "./modal-parts";
import { PageHeader } from "../house/page-header";
import { PeopleTable } from "../house/team";
import { ListSearch, RowMenu } from "../house/list-parts";
import { Segments } from "../house/segments";
import { PanelEnter } from "../house/motion";
import { UserPlus } from "lucide-react";
import { Dialog, DialogContent, DialogTrigger } from "./primitives/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./primitives/select";
import { Button } from "./primitives/button";
import { Textarea } from "./primitives/textarea";
import { Input } from "./primitives/input";
import { useLayoutEffect, useRef, useState } from "react";
import { dateTime, message, request, type Detail, type Environment, type Team, type Workspace } from "./client";
import { Action, Badge, Field, Form } from "./controls";

const roles = ["editor", "reviewer", "viewer", "admin"];
export function TeamPanel({ workspace, team, uid, reload }: { workspace: Workspace; team: Team; uid: string; reload: () => Promise<void> }) {
  const admin = workspace.role === "admin";
  const [tab, setTab] = useState("members");
  const [query, setQuery] = useState("");
  const [inviteRole,setInviteRole] = useState("editor");
  const hints: Record<string,string> = {
    editor:"Creates experiments and edits plans for experiments they own.",
    reviewer:"Reviews plans they did not write or own.",
    viewer:"Views experiments and results without making changes.",
    admin:"Manages workspace access and experiments."
  };
  const [leaving, setLeaving] = useState(false);
  const [edit, setEdit] = useState<{title:string; action:string; data:object; email:string; role?:string} | null>(null);
  const invites = admin && tab === "invites";
  const rows = invites ? team.invitations.map(i => ({id:i.id,name:undefined,email:i.email,role:i.role,metadata:[i.delivery,i.used ? "Accepted" : i.revoked ? "Revoked" : "Expires " + dateTime(i.expires)].join(" · ")}))
    : team.members.map(m => ({id:m.uid,name:m.name ?? undefined,email:m.email,role:m.role,metadata:!m.active ? "Revoked" : m.uid === uid ? "You" : undefined}));
  function roleCell(id:string, email:string, role:string) {
    const label = role[0].toUpperCase() + role.slice(1);
    if (invites || !admin || id === uid || !team.members.some(m => m.uid === id && m.active)) {
      return <Badge value={label} />;
    }
    return <Select value={role} onValueChange={next => {
      if (next !== role) setEdit({title:"Change role", email, role:next, action:"member-role", data:{uid:id,role:next}});
    }}>
      <SelectTrigger size="sm" aria-label={`Role for ${email}`}><SelectValue /></SelectTrigger>
      <SelectContent position="popper">{roles.map(value => <SelectItem key={value} value={value}>{value[0].toUpperCase()+value.slice(1)}</SelectItem>)}</SelectContent>
    </Select>;
  }
  const matches = rows.filter(row => [row.name ?? "",row.email,row.role].some(v => v.toLowerCase().includes(query.toLowerCase())));
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState("");
  async function save(action: string, data: object) {
    try {
      await request(action, { data: { ...data, workspace: workspace.id } });
      setOpen(false); if (edit) setLeaving(true);
      setStatus(action === "invite" ? "Invitation submitted to managed mail." : "Workspace access updated.");
    } finally { await reload(); }
  }
  return <>
    <PageHeader title="Team">
      {workspace.role === "admin" && <Dialog open={open} onOpenChange={next => { if (next) setInviteRole("editor"); setOpen(next); }}>
        <DialogTrigger asChild><Button><UserPlus aria-hidden="true" />Invite a teammate</Button></DialogTrigger>
        <DialogContent className={modalClass}>
          <ModalHead title="Invite a teammate" description="They’ll receive an email with a link to join this workspace. The link expires in 48 hours." />
          <Form modal label="Send invitation" onSave={data => save("invite", data)}>
            <Field label="Email"><Input type="email" name="email" autoComplete="email" required maxLength={254} /></Field>
            <div className="grid gap-2">
              <label className="text-sm font-medium" htmlFor="invite-role">Role</label>
              <Select name="role" value={inviteRole} onValueChange={setInviteRole}>
                <SelectTrigger className="w-full" id="invite-role" aria-describedby="role-help"><SelectValue /></SelectTrigger>
                <SelectContent position="popper">{roles.map(role => <SelectItem key={role} value={role}>{role[0].toUpperCase()+role.slice(1)}</SelectItem>)}</SelectContent>
              </Select>
              <p id="role-help" className="text-xs text-muted-foreground">{hints[inviteRole]}</p>
            </div>
          </Form>
        </DialogContent>
      </Dialog>}
    </PageHeader>
    {status && <p role="status" className="notice">{status}</p>}
    <div className="mb-4" data-list-tools="">
      {admin && <div data-tab-scroll=""><Segments label="Team lists" value={tab} onSelect={setTab} options={[{value:"members",label:"Members"},{value:"invites",label:"Invitations"}]} /></div>}
      <ListSearch label="Search team" placeholder="Search name, email or role" value={query} onChange={setQuery} />
    </div>
    <PanelEnter order={invites ? 1 : 0}>
      <PeopleTable label={invites ? "Invitations" : "Members"} list={{
        rows:matches.map(row => ({...row,role:roleCell(row.id,row.email,row.role)})),
        message:query && !matches.length ? <p role="status">No matches. Try another email or role.</p> : undefined,
        actions:admin ? ({id,email}) => {
          if (invites) {
            const item = team.invitations.find(i => i.id === id);
            if (!item || item.used) return null;
            return <RowMenu name={email} actions={[
              {label:"Reissue invitation",run:()=>setEdit({title:"Reissue invitation",email,action:"invite",data:{email,role:item.role}})},
              !item.revoked && {label:"Revoke invitation",destructive:true,run:()=>setEdit({title:"Revoke invitation",email,action:"revoke-invite",data:{invitation:id}})}
            ]} />;
          }
          const member = team.members.find(m => m.uid === id);
          if (!member?.active || id === uid) return null;
          return <RowMenu name={email} actions={[
            {label:"Revoke access",destructive:true,run:()=>setEdit({title:"Revoke access",email,action:"revoke-member",data:{uid:id}})}
          ]} />;
        } : undefined
      }} />
    </PanelEnter>
    {admin && edit && <Dialog open={!leaving} onOpenChange={next => {if (!next) setLeaving(true);}}>
      <DialogContent className={modalClass} onCloseAutoFocus={() => { if (leaving) { setEdit(null); setLeaving(false); } }}>
        <ModalHead title={edit.title} description={edit.role ? <>Change {edit.email} to {edit.role}? {edit.role === "admin" && "Admins can manage workspace access."}</> : edit.email} />
        <Form modal label={edit.role ? "Save role" : edit.title} onSave={data => save(edit.action,{...edit.data,...data})}>
        </Form>

      </DialogContent>
    </Dialog>}
  </>;
}

function Choice({ name, label, options }: { name: string; label: string; options: string[] }) {
  return <Select name={name} defaultValue={options[0]}><SelectTrigger aria-label={label} className="w-full"><SelectValue /></SelectTrigger>
    <SelectContent position="popper">{options.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select>;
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
          <Field label="Recommendation"><Choice name="recommendation" label="Recommendation" options={["Hold", "Retest", "Ship"]} /></Field>
          {risk && <Field label="Risk rationale (required for Ship)"><Textarea name="exception" maxLength={1500} rows={2} /></Field>}
        </Action>
        {run.decision && <Action title="Record external release" label="Save observation" save={data => save("rollout", data)}>
          <Field label="Release status"><Choice name="status" label="Release status" options={["Pending", "Released externally", "Not released"]} /></Field>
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
