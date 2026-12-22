"use client";

import { FlaskConical, Users, ClipboardList, ChartNoAxesColumn, Code, History } from "lucide-react";
import { Button } from "./primitives/button";
import { Input } from "./primitives/input";
import { useCallback, useEffect, useState } from "react";
import { Auth, Welcome } from "./auth";
import { ApiError, dateTime, envs, message, request, route, type Detail, type Entry, type Environment, type Profile, type Project, type Team, type Workspace } from "./client";
import { Badge, Field, Form, Mark } from "./controls";
import { PlanForm, PlanOverview } from "./plan";
import { Results } from "./results";
import { Integration, RunControls, TeamPanel } from "./workflows";
import { invitationPattern, readContinuation, returnPath, workspaceScope } from "../../lib/continuation";

function readLocation() {
  const params = new URLSearchParams(window.location.search);
  const next = params.has("oobCode")
    ? readContinuation(params.get("continueUrl") ?? "", window.location.origin) : null;
  if (next) {
    for (const [key, value] of workspaceScope(next)) params.set(key, value);
    const entry = next.get("entry");
    if (entry) params.set("entry", entry);
    const invite = next.get("invite");
    if (entry === "invite" && invite && invitationPattern.test(invite)) params.set("invite", invite);
  }
  return params;
}

export default function Application() {
  const [params, setParams] = useState<URLSearchParams | null>(null);
  const [profile, setProfile] = useState<Profile | null | undefined>();
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setProfile(await request<Profile>("profile"));
      setError("");
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) { setProfile(null); setError(""); }
      else setError(message(error));
    }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => { setParams(readLocation()); void load(); }, 0);
    return () => clearTimeout(timer);
  }, [load]);
  if (error) return <main id="content" className="auth"><section className="auth-card"><h1>Unable to open Neander Split Testing</h1><p role="alert">{error}</p><Button variant="outline" className="button" onClick={load}>Retry</Button></section></main>;
  if (!params || profile === undefined) return <main id="content" className="auth"><p role="status">Opening Neander Split Testing…</p></main>;
  const invite = params.get("invite") ?? "";
  if (!profile || params.has("oobCode")) return <Auth params={params} next={signed => {
    const destination = returnPath(params);
    window.history.replaceState(null, "", destination);
    setParams(new URL(destination, window.location.origin).searchParams);
    setProfile(signed);
  }} />;
  if (invite || profile.workspaces.length === 0) return <Welcome profile={profile} invite={invite} refresh={load} />;
  const chosen = params.get("workspace");
  const workspace = chosen ? profile.workspaces.find(w => w.id === chosen) : profile.workspaces[0];
  if (!workspace) return <main id="content" className="auth"><section className="auth-card"><h1>Workspace unavailable</h1>
    <p>You don’t have access to this workspace. Contact its administrator if you need access.</p><a href={route({})}>Back to your workspace</a>
  </section></main>;
  return <WorkspaceView workspace={workspace} profile={profile} params={params} />;
}

function WorkspaceView({ workspace, profile, params }: { workspace: Workspace; profile: Profile; params: URLSearchParams }) {
  const environment = (Object.hasOwn(envs, params.get("env") ?? "") ? params.get("env") : "development") as Environment;
  const view = params.get("view") ?? "register";
  const experiment = params.get("experiment");
  const requestedRun = params.get("run");
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState("");
  const [list, setList] = useState<Entry[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [team, setTeam] = useState<Team>({ members: [], invitations: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [filter, setFilter] = useState("");
  const canEdit = workspace.role === "admin" || workspace.role === "editor";

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await request<{ projects: Project[] }>("projects", { query: { workspace: workspace.id }, signal });
      const selection = params.get("project");
      const selected = selection ? result.projects.find(p => p.id === selection)?.id : result.projects[0]?.id;
      if (selection && !selected) throw new ApiError(404, "This project is unavailable.");
      const scope = { workspace: workspace.id, project: selected ?? "", environment };
      const [people, item, register] = await Promise.all([
        request<Team>("team", { query: { workspace: workspace.id }, signal }),
        experiment ? request<Detail>("detail", { query: { ...scope, experiment, ...(requestedRun ? { run: requestedRun } : {}) }, signal }) : null,
        selected && view === "register" && !experiment ? request<{ experiments: Entry[] }>("register", { query: scope, signal }) : null,
      ]);
      if (signal?.aborted) return;
      setProjects(result.projects); setDetail(item); setTeam(people); setList(register?.experiments ?? []);
      setProject(item?.project ?? selected ?? ""); setError("");
    } catch (error) {
      if (!signal?.aborted) setError(message(error));
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [workspace.id, params, environment, experiment, requestedRun, view]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [load]);

  const context = { workspace: workspace.id, project, env: environment };
  const environmentHref = (value: string) => route({ ...context, env: value, view: experiment ? view : undefined, experiment: experiment ?? undefined });
  const back = route(context);
  const projectName = projects.find(item => item.id === project)?.name;
  function link(tab: string, run?: string) {
    return route({ ...context, experiment: experiment ?? undefined, view: tab, run });
  }
  async function save(action: string, input: object) {
    const result = await request<{ experiment?: string; run?: string }>(action, { data: {
      workspace: workspace.id, project, environment, experiment, run: detail?.run?.id, ...input,
    } });
    if (action === "start") { window.location.assign(link("results", result.run)); return; }
    if (action === "save-plan" && !experiment) { window.location.assign(route({ ...context, experiment: result.experiment, view: "plan" })); return; }
    setStatus(action === "save-plan" ? "New draft revision saved." : "Changes saved.");
    await load();
  }
  async function exportResults() {
    try {
      const csv = await request<string>("export", { data: { workspace: workspace.id, project, experiment, environment, run: detail?.run?.id } });
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      const a = document.createElement("a");
      a.href = url; a.download = "trial-tern-results.csv"; a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus("Results exported.");
      await load();
    } catch (error) { setStatus(message(error)); }
  }

  const display = list.filter(item => [item.title, item.metric, item.state ?? item.review].some(value => value.toLowerCase().includes(filter.toLowerCase())));
  return <>
    <header className="top" data-page-header>
      <div className="top-inner">
        <a className="brand" href={back} data-nav-brand><Mark /><span>Neander Split Testing</span></a>
        <nav className="top-nav" aria-label="Workspace navigation">
          <a href={back} data-ui="destination" aria-current={view !== "team" ? "page" : undefined}><FlaskConical aria-hidden="true" />Experiments</a>
          <a href={route({ ...context, view: "team" })} data-ui="destination" aria-current={view === "team" ? "page" : undefined}><Users aria-hidden="true" />Team</a>
        </nav>
        <details className="account" onKeyDown={event => {
          if (event.key === "Escape" && event.currentTarget.open) {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}><summary aria-label={`Account menu for ${profile.email}`}>{profile.email[0].toUpperCase()}</summary>
          <div className="account-menu">
            <strong>{profile.email}</strong><small>{workspace.name} · {workspace.role}</small>
            <details><summary>Set account password</summary><Form label="Set password" onSave={async data => {
              await request("set-password", { data }); setStatus("Password updated.");
            }}><Field label="New password"><Input type="password" name="password" required minLength={12} maxLength={128} autoComplete="new-password" /></Field></Form></details>
            <Button variant="link" className="link-button" onClick={async () => { await request("sign-out", { data: {} }); window.location.reload(); }}>Sign out</Button>
          </div>
        </details>
      </div>
    </header>
    <main id="content" className="content">
      <div className="scope">
        <nav aria-label="Location" className="breadcrumb">
          {profile.workspaces.length > 1 ? <select aria-label="Workspace" value={workspace.id}
            onChange={event => window.location.assign(route({ workspace: event.target.value, env: environment }))}>
            {profile.workspaces.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select> : <span>{workspace.name}</span>}
          {projects.length > 0 && <><span aria-hidden="true">/</span><select aria-label="Project" value={project}
            onChange={event => window.location.assign(route({ workspace: workspace.id, project: event.target.value, env: environment }))}>
            {projects.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></>}
        </nav>
        <nav className="segmented" aria-label="Environment">
          {Object.entries(envs).map(([value, label]) => <a key={value} href={environmentHref(value)} aria-current={environment === value ? "page" : undefined}>{label}</a>)}
        </nav>
      </div>
      {status && <p className="notice" role="status">{status}</p>}
      {loading ? <p role="status">Loading workspace…</p> : error ? <section className="card padded"><h1>Unable to open this view</h1><p role="alert">{error}</p>
        <div className="actions"><Button variant="outline" className="button" onClick={() => void load()}>Retry</Button><a href={route({ workspace: workspace.id, env: environment })}>Back to experiments</a></div></section>
        : view === "team" ? <>
          <div className="page-heading"><div><h1>Workspace team</h1><p>Manage access and send invitations.</p></div></div>
          <TeamPanel workspace={workspace} team={team} uid={profile.uid} reload={load} />
        </> : detail ? <>
          <div className="page-heading"><div><a href={back} className="back">← Experiments</a>
            <div className="heading-row"><h1>{detail.frozen && view !== "plan" ? detail.frozen.plan.title : detail.draft.plan.title}</h1><Badge value={(view === "plan" ? detail.draft.review : detail.run?.state) ?? detail.draft.review} /></div>
            <p>{projectName} · {envs[environment]} · Revision {view === "plan" ? detail.draft.revision : detail.run?.revision ?? detail.draft.revision}</p></div>
            {workspace.role !== "viewer" && detail.run && view === "results" && <Button variant="outline" className="button" onClick={() => void exportResults()}>Export CSV</Button>}
          </div>
          <nav className="tabs" aria-label="Experiment sections">
            {([
              ["plan", "Plan", ClipboardList], ["results", "Results", ChartNoAxesColumn],
              ["integration", "Integration", Code], ["history", "History", History],
            ] as const).map(([tab, label, Icon]) => <a key={tab} href={link(tab, requestedRun ?? undefined)} data-ui="destination"
              aria-current={view === tab ? "page" : undefined}><Icon aria-hidden="true" />{label}</a>)}
          </nav>
          {detail.runs.length > 1 && view !== "plan" && <div className="run-select"><Field label="Run"><select value={detail.run?.id ?? ""}
            onChange={event => window.location.assign(link(view, event.target.value))}>
            {detail.runs.map(run => <option key={run.id} value={run.id}>Revision {run.revision} · {dateTime(run.started)} · {run.state}</option>)}
          </select></Field></div>}
          <div className="stack">
            {view === "plan" && <PlanOverview detail={detail} workspace={workspace} environment={environment} profile={profile} members={team.members} save={save} />}
            {view === "results" && <><Results detail={detail} /><RunControls detail={detail} workspace={workspace} uid={profile.uid} save={save} /></>}
            {view === "integration" && <Integration key={`${project}-${environment}-${detail.run?.id}`} workspace={workspace} project={project} environment={environment} detail={detail} />}
            {view === "history" && <section className="card padded"><h2>Activity</h2>
              <ul className="plain-list history">{detail.history.map(entry => <li key={entry.id}>
                <div className="heading-row"><strong>{entry.action}</strong><time dateTime={entry.created}>{dateTime(entry.created)}</time></div>
                <div className="muted">{entry.actor} · Revision {entry.revision}{entry.environment && ` · ${envs[entry.environment as Environment]}`}</div>
                {entry.reason && <p>{entry.reason}</p>}
              </li>)}</ul>
            </section>}
          </div>
        </> : view === "new" && project && canEdit ? <>
          <div className="page-heading"><div><a className="back" href={back}>← Experiments</a><h1>New experiment</h1><p>{projectName} · {envs[environment]}</p></div></div>
          <section className="card padded"><PlanForm owner={profile.uid} members={team.members} save={data => save("save-plan", data)} /></section>
        </> : <>
          <div className="page-heading"><div><h1>Experiments</h1><p>Plan, evaluate, and record decisions on product experiments.</p></div>
            {canEdit && project && <a className="button primary" href={route({ ...context, view: "new" })}>+ New experiment</a>}
          </div>
          {!project ? <section className="card empty"><h2>Create your first project</h2><p className="muted">Projects keep experiments and their environments together.</p>
            {canEdit && <Form label="Create project" onSave={async data => {
              const created = await request<{ project: string }>("create-project", { data: { ...data, workspace: workspace.id } });
              window.location.assign(route({ ...context, project: created.project }));
            }}><Field label="Project name"><Input required name="name" maxLength={120} /></Field></Form>}
          </section> : <>
            <div className="toolbar" data-report-toolbar>
              <Input aria-label="Filter experiments" placeholder="Filter experiments…" type="search" value={filter} onChange={event => setFilter(event.target.value)} />
              {canEdit && <details className="project-create"><summary>New project</summary>
                <Form label="Create project" onSave={async data => {
                  const created = await request<{ project: string }>("create-project", { data: { ...data, workspace: workspace.id } });
                  window.location.assign(route({ ...context, project: created.project }));
                }}><Field label="Project name"><Input required name="name" maxLength={120} /></Field></Form>
              </details>}
            </div>
            <section className="card table-card" aria-label="Experiment register">
              {display.length ? <div className="table-scroll" data-table-frame role="region" tabIndex={0} aria-label="Experiments table">
                <table className="register-table"><thead><tr><th scope="col" data-column-header>Experiment</th><th scope="col" data-column-header>Status</th><th scope="col" className="register-wide" data-column-header>Owner</th><th scope="col" className="register-wide" data-column-header>Revision</th></tr></thead>
                  <tbody>{display.map(item => <tr key={item.id}>
                    <th scope="row"><a href={route({ ...context, experiment: item.id, view: item.run && item.current_review !== "pending" ? "results" : "plan" })}>{item.title}</a><small>{item.metric}</small>
                      <small className="register-compact">{item.owner_email ?? "Former member"} · Revision {item.revision}
                        {item.current_revision !== item.revision && ` · Latest ${item.current_revision} ${item.current_review}`}</small>
                    </th>
                    <td><Badge value={item.state ?? item.review} /></td>
                    <td className="register-wide">{item.owner_email ?? "Former member"}</td>
                    <td className="register-wide">{item.revision}
                      {item.current_revision !== item.revision && <small>Latest {item.current_revision} · {item.current_review}</small>}</td>
                  </tr>)}</tbody></table>
              </div> : <div className="empty" data-empty-state><h2>{filter ? "No matching experiments" : "No experiments in this environment"}</h2>
                <p className="muted">{filter ? "Clear the filter to see all experiments." : "Create a draft or choose another environment."}</p>
                {filter && <Button variant="outline" className="button" onClick={() => setFilter("")}>Clear filter</Button>}
              </div>}
              <div className="table-footer">{display.length} {display.length === 1 ? "experiment" : "experiments"} · {envs[environment]}</div>
            </section>
          </>}
        </>}
    </main>
  </>;
}
