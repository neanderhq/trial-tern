import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "./primitives/button";
import { RecordDrawer } from "../house/record-drawer";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./primitives/select";
import { Textarea } from "./primitives/textarea";
import { Input } from "./primitives/input";
import type { Plan } from "../../server/model";
import { type Detail, type Environment, type Member, type Profile, type Workspace } from "./client";
import { Action, DrawerActions, Field, Form } from "./controls";

const defaults: Plan = {
  title: "", hypothesis: "", unit: "account", control: "control", treatment: "treatment",
  controlLabel: "Current experience", treatmentLabel: "New experience", allocation: 50, metric: "",
  guardrail: null, guardrailLimit: null, minimum: 100, hours: 168,
};

export function PlanForm({ draft, owner, members, save }: {
  draft?: Detail["draft"]; owner: string; members: Member[];
  save: (data: { plan: Plan; owner: string }) => Promise<void>;
}) {
  const p = draft?.plan ?? defaults;
  return <Form id="plan-form" label="" onSave={async data => {
    await save({ owner: String(data.owner), plan: {
      title: String(data.title), hypothesis: String(data.hypothesis), unit: data.unit === "user" ? "user" : "account",
      control: String(data.control), treatment: String(data.treatment), controlLabel: String(data.controlLabel),
      treatmentLabel: String(data.treatmentLabel), allocation: Number(data.allocation), metric: String(data.metric),
      guardrail: data.guardrail ? String(data.guardrail) : null,
      guardrailLimit: data.guardrailLimit === "" ? null : Number(data.guardrailLimit),
      minimum: Number(data.minimum), hours: Number(data.hours),
    } });
  }}>
    <Field label="Experiment name"><Input name="title" required maxLength={160} defaultValue={p.title} /></Field>
    <Field label="Hypothesis"><Textarea name="hypothesis" required maxLength={2000} rows={3} defaultValue={p.hypothesis} /></Field>
      <Field label="Primary conversion event"><Input name="metric" pattern="[a-z][a-z0-9_\-]{0,63}" required defaultValue={p.metric} /></Field>
    <p className="muted">Use a tracked event name, for example signup_completed.</p>
    <details className="plan-options" open={!!draft} onInvalidCapture={event => { event.currentTarget.open = true; }}>
      <summary><ChevronRight size={16} aria-hidden="true" />Advanced settings</summary>
      <div className="fields">
      <Field label="Owner"><Select name="owner" defaultValue={draft?.owner ?? owner} required><SelectTrigger aria-label="Owner" className="w-full"><SelectValue /></SelectTrigger><SelectContent>
        {members.filter(m => m.active && (m.role === "editor" || m.role === "admin")).map(m => <SelectItem key={m.uid} value={m.uid}>{m.name || m.email}</SelectItem>)}
      </SelectContent></Select></Field>
      <Field label="Randomization unit"><Select name="unit" defaultValue={p.unit}><SelectTrigger aria-label="Randomization unit" className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="account">Opaque account ID</SelectItem><SelectItem value="user">Opaque user ID</SelectItem></SelectContent></Select></Field>
      <Field label="Control label"><Input name="controlLabel" required maxLength={64} defaultValue={p.controlLabel} /></Field>
      <Field label="Control key"><Input name="control" pattern="[a-z][a-z0-9_\-]{0,63}" required defaultValue={p.control} /></Field>
      <Field label="Treatment label"><Input name="treatmentLabel" required maxLength={64} defaultValue={p.treatmentLabel} /></Field>
      <Field label="Treatment key"><Input name="treatment" pattern="[a-z][a-z0-9_\-]{0,63}" required defaultValue={p.treatment} /></Field>
      <Field label="Traffic to Control (%)"><Input name="allocation" type="number" min={1} max={99} required defaultValue={p.allocation} /></Field>
      <Field label="Adverse guardrail event (optional)"><Input name="guardrail" pattern="[a-z][a-z0-9_\-]{0,63}" defaultValue={p.guardrail ?? ""} /></Field>
      <Field label="Maximum adverse increase (pp)"><Input name="guardrailLimit" type="number" min={0} max={100} step="any" defaultValue={p.guardrailLimit ?? ""} /></Field>
      <Field label="Minimum exposed per arm"><Input name="minimum" type="number" min={1} max={10000000} required defaultValue={p.minimum} /></Field>
      <Field label="Minimum active hours"><Input name="hours" type="number" min={.01} max={8760} step=".01" required defaultValue={p.hours} /></Field>
      </div>
    </details>
  </Form>;
}

export function PlanOverview({ detail, environment, workspace, profile, members, save }: {
  detail: Detail; environment: Environment; workspace: Workspace; profile: Profile; members: Member[];
  save: (action: string, data: object) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  function closeEditor() { setEditing(false); setDirty(false); }
  const d = detail.draft;
  const p = d.plan;
  const owns = workspace.role === "admin" || (workspace.role === "editor" && d.owner === profile.uid);
  const review = (workspace.role === "admin" || workspace.role === "reviewer") && ![d.owner, d.author].includes(profile.uid);
  const hasOpen = detail.runs.some(r => r.state !== "stopped");
  const scope = { revision: d.revision };
  return <div className="stack" data-record-overview>
    <section className="card padded">
      <div className="heading-row"><h2>Plan</h2>{owns && <Button variant="outline" size="sm" onClick={() => setEditing(true)}>Edit plan</Button>}</div>
      <p>{p.hypothesis}</p>
      <dl className="facts"><dt>Owner</dt><dd>{members.find(m => m.uid === d.owner)?.email ?? "Former member"}</dd>
        <dt>Randomization unit</dt><dd>{p.unit === "account" ? "Opaque account ID" : "Opaque user ID"}</dd>
        <dt>Allocation</dt><dd>{p.controlLabel} {p.allocation}% / {p.treatmentLabel} {100 - p.allocation}%</dd>
        <dt>Primary metric</dt><dd>{p.metric}</dd><dt>Guardrail</dt><dd>{p.guardrail ? `${p.guardrail} · ${p.guardrailLimit} pp maximum` : "None declared"}</dd>
        <dt>Minimums</dt><dd>{p.minimum.toLocaleString()} exposed per arm · {p.hours} active hours</dd>
      </dl>
      {environment === "live" && d.review !== "approved" && <p className="notice">Live requires approval from a different reviewer or administrator on this revision.</p>}
      <div className="actions">
        {environment === "live" && owns && d.review === "draft" && <Action primary title="Submit for review" label="Submit revision" save={data => save("submit", { ...data, ...scope })} />}
        {environment === "live" && review && d.review === "pending" && <>
          <Action primary title="Approve revision" label="Approve" save={data => save("approve", { ...data, ...scope })} />
          <Action title="Request changes" label="Send review" save={data => save("request-changes", { ...data, ...scope })} />
        </>}
        {owns && !hasOpen && (environment !== "live" || d.review === "approved") && <Action primary
          title={`Start ${environment === "live" ? "Live" : "run"}`} label="Start experiment"
          save={async data => { await save("start", { ...data, ...scope }); }}>
          <p>The run will freeze revision {d.revision} in this environment. Eligible evaluations can serve Treatment after start.</p>
        </Action>}
      </div>
    </section>
    {owns && <RecordDrawer open={editing} close={closeEditor} title="Edit plan" unsaved={dirty} saving={saving} footer={<DrawerActions form="plan-form" label="Save new revision" saving={saving} />}>
      <div className="stack" onChangeCapture={() => setDirty(true)}>
        <p className="muted">Saving creates a new draft. Existing runs keep their original revision.</p>
        <PlanForm key={d.revision} draft={d} members={members} owner={profile.uid} save={async data => {
          setSaving(true);
          try { await save("save-plan", { ...data, ...scope }); closeEditor(); }
          finally { setSaving(false); }
        }} />
      </div>
    </RecordDrawer>}
  </div>;
}
