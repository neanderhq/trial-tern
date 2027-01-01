"use client";

import { InitialsAvatar } from "../house/initials-avatar";
import { RecordDrawer } from "../house/record-drawer";
import { AppLoader, PageLoader, PanelEnter, PageEnter } from "../house/motion";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useRef } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./primitives/select";
import { Segments } from "../house/segments";
import { PageHeader } from "../house/page-header";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "./primitives/table";
import { AppShell } from "../house/app-shell";
import { Check, FlaskConical, Plus, Settings as SettingsIcon, Users } from "lucide-react";
import { Button } from "./primitives/button";
import { Input } from "./primitives/input";
import { useCallback, useEffect, useState } from "react";
import { Auth, Welcome, FinishSignup } from "./auth";
import { ApiError, dateTime, envs, message, request, route, type Detail, type Entry, type Environment, type Profile, type Project, type Team, type Workspace } from "./client";
import { Badge, DrawerActions, Field, FormWindow, Mark } from "./controls";
import { Settings } from "./settings";
import { ListSearch } from "../house/list-parts";
import { DropdownMenuContent, DropdownMenuItem } from "./primitives/dropdown-menu";
import { PlanForm, PlanOverview } from "./plan";
import { Results } from "./results";
import { Integration, RunControls, TeamPanel } from "./workflows";
import { invitationPattern, readContinuation, returnPath, workspaceScope } from "../../lib/continuation";

function readLocation(query: string) {
  const params = new URLSearchParams(query);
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
  const query = useSearchParams().toString();
  const params = useMemo(() => typeof window === "undefined" ? null : readLocation(query), [query]);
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
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timer);
  }, [load]);
  if (error) return <main id="content" className="auth"><section className="auth-card"><h1>Unable to open Neander AB Testing</h1><p role="alert">{error}</p><Button variant="outline" className="button" onClick={load}>Retry</Button></section></main>;
  if (!params || profile === undefined) return <main id="content" className="auth"><AppLoader mark={<Mark />} label="Opening Neander AB Testing…" /></main>;
  const invite = params.get("invite") ?? "";
  if (!profile || params.has("oobCode")) return <Auth key={query} params={params} next={signed => {
    const destination = params.get("entry") === "signup" && !invite ? (signed.workspaces.length ? "/" : "/?entry=signup") : returnPath(params);
    window.history.replaceState(null, "", destination);

    setProfile(signed);
  }} />;
  if (!invite && params.get("entry") === "signup" && !profile.workspaces.length) {
    return <FinishSignup email={profile.email} refresh={load} />;
  }
  if (invite || profile.workspaces.length === 0) return <Welcome profile={profile} invite={invite} refresh={load} />;
  const chosen = params.get("workspace");
  const workspace = chosen ? profile.workspaces.find(w => w.id === chosen) : profile.workspaces[0];
  if (!workspace) return <main id="content" className="auth"><section className="auth-card"><h1>Workspace unavailable</h1>
    <p>You don’t have access to this workspace. Contact its administrator if you need access.</p><Link scroll={false} href={route({})}>Back to your workspace</Link>
  </section></main>;
  return <WorkspaceView key={JSON.stringify([profile.uid, workspace.id, workspace.role])} workspace={workspace} profile={profile} params={params} />;
}

// "profile" is the old address of the settings page.
const settingsView = (view: string | null) => view === "settings" || view === "profile";

const sections = ["Plan", "Results", "Integration", "History"].map(label => ({ label, value: label.toLowerCase() }));

function Owner({ id, email, name }: { id: string; email?: string | null; name?: string | null }) {
  if (!email) return <span className="text-muted-foreground">Former member</span>;
  return <div className="flex items-center gap-3"><InitialsAvatar id={id} name={name || email.split("@")[0]} size="small" />
    <div className="min-w-0"><div>{name || email}</div>{name && <small>{email}</small>}</div></div>;
}

function WorkspaceView({ workspace, profile, params }: { workspace: Workspace; profile: Profile; params: URLSearchParams }) {
  const router = useRouter();
  const projectCache = useRef<Project[] | null>(null);
  const environment = (Object.hasOwn(envs, params.get("env") ?? "") ? params.get("env") : "development") as Environment;
  const view = params.get("view") ?? "register";
  const experiment = params.get("experiment");
  const section = sections.some(tab => tab.value === view) ? view : "plan";
  const dataQuery = new URLSearchParams(params);
  if (experiment) dataQuery.delete("view");
  const queryKey = dataQuery.toString();
  const dataParams = useMemo(() => new URLSearchParams(queryKey), [queryKey]);
  const requestedRun = params.get("run");
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState("");
  const [list, setList] = useState<Entry[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [team, setTeam] = useState<Team>({ members: [], invitations: [] });
  const [loaded, setLoaded] = useState<URLSearchParams | null>(null);
  const loading = loaded !== dataParams;
  const listKey = useRef("");
  const settings = !experiment && settingsView(view);
  const creating = !experiment && view === "new";
  const registerPage = !!experiment || view === "register" || creating;
  const refreshingTeam = loading && view === "team" && !experiment && team.members.some(m => m.active && m.uid === profile.uid && m.role === workspace.role);
  const switchingEnv = loading && loaded && view === "register" && !experiment &&
    (loaded.get("view") ?? "register") === "register" && !loaded.has("experiment") &&
    (params.get("project") ?? projects[0]?.id) === project;
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [filter, setFilter] = useState("");
  const canEdit = workspace.role === "admin" || workspace.role === "editor";

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = signal && projectCache.current ? { projects: projectCache.current } : await request<{ projects: Project[] }>("projects", { query: { workspace: workspace.id }, signal });
      if (signal?.aborted) return;
      projectCache.current = result.projects;
      const selection = dataParams.get("project");
      const selected = selection ? result.projects.find(p => p.id === selection)?.id : result.projects[0]?.id;
      if (selection && !selected) throw new ApiError(404, "This project is unavailable.");
      const scope = { workspace: workspace.id, project: selected ?? "", environment };
      const key = JSON.stringify(scope);
      const [people, item, register] = await Promise.all([
        settingsView(dataParams.get("view")) && !experiment ? null : request<Team>("team", { query: { workspace: workspace.id }, signal }),
        experiment ? request<Detail>("detail", { query: { ...scope, experiment, ...(requestedRun ? { run: requestedRun } : {}) }, signal }) : null,
        selected && registerPage && (!signal || listKey.current !== key) ? request<{ experiments: Entry[] }>("register", { query: scope, signal }) : null,
      ]);
      if (signal?.aborted) return;
      setProjects(result.projects); setDetail(item); if (people) setTeam(people); if (register) { listKey.current = key; setList(register.experiments); }
      setProject(item?.project ?? selected ?? ""); setError("");
    } catch (error) {
      if (!signal?.aborted) setError(message(error));
    } finally { if (!signal?.aborted) setLoaded(dataParams); }
  }, [workspace.id, dataParams, environment, experiment, requestedRun, registerPage]);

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
    listKey.current = "";
    if (action === "start") { router.push(link("results", result.run)); return; }
    if (action === "save-plan" && !experiment) { router.push(route({ ...context, experiment: result.experiment, view: "plan" })); return; }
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
  const [displayName, setDisplayName] = useState(workspace.displayName);
  const [naming, setNaming] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const settingsUrl = route({ ...context, view: "settings" });
  const teamUrl = route({ ...context, view: "team" });
  return <AppShell link={Link}
    brand={{name:"Neander AB Testing", href:back, mark:<Mark />}}
    workspace={{name:workspace.name,menu:profile.workspaces.length > 1 ? <DropdownMenuContent align="start">
      {profile.workspaces.map(item => <DropdownMenuItem key={item.id} onSelect={() => router.push(route({ workspace: item.id, env: environment }))}>
        {item.name}{item.id === workspace.id && <Check className="ml-auto" aria-label="Current workspace" />}
      </DropdownMenuItem>)}
    </DropdownMenuContent> : undefined}}
    groups={[{caption:"Workspace",items:[
      {href:back,label:"Experiments",icon:FlaskConical},
      {href:teamUrl,label:"Team",icon:Users}
    ]}]}
    manage={[{href:settingsUrl,label:"Settings",icon:SettingsIcon}]}
    account={{page:{href:settingsUrl,label:"Settings"},id:profile.uid,name:displayName || profile.email,email:profile.email,role:workspace.role,signOut:async()=>{
      try { await request("sign-out", { data: {} }); window.location.reload(); }
      catch(error) { setStatus(message(error)); }
    }}}
    crumbs={[{label:workspace.name,href:back},{label:settings?"Settings":view==="team"?"Team":"Experiments"}]}
    current={settings?settingsUrl:view==="team"?teamUrl:back}>
    <div id="content">
      <PageEnter page={registerPage ? "register" : view}>
      {status && !experiment && <p className="notice" role="status">{status}</p>}
      {loading && !refreshingTeam && !switchingEnv && !(registerPage && project && loaded) ? <PageLoader mark={<Mark />} label="Loading workspace…" /> : error ? <section className="card padded"><h1>Unable to open this view</h1><p role="alert">{error}</p>
        <div className="actions"><Button variant="outline" className="button" onClick={() => void load()}>Retry</Button><Link scroll={false} href={route({ workspace: workspace.id, env: environment })}>Back to experiments</Link></div></section>
        : settings ? <Settings profile={profile} workspace={workspace} name={displayName} renamed={name => {
            setDisplayName(name);
            setTeam(previous => ({ ...previous, members: previous.members.map(member => member.uid === profile.uid ? { ...member, name } : member) }));
          }} /> : !experiment && view === "team" ? <>

          <div aria-busy={refreshingTeam} inert={refreshingTeam}>
          <TeamPanel workspace={workspace} team={team} uid={profile.uid} reload={async () => {
            const people = await request<Team>("team", { query: { workspace: workspace.id } });
            setTeam(people);
          }} />
          </div>
        </> : <>
          <PageHeader title="Experiments" metadata={projects.length === 1 ? projectName : undefined}>
            {canEdit && project && <><Button variant="outline" onClick={() => setNaming(true)}>New project</Button>
              <Button asChild><Link scroll={false} href={route({ ...context, view: "new" })}><Plus aria-hidden="true" />New experiment</Link></Button></>}
          </PageHeader>
          {!project ? <section className="card empty"><h2>Create your first project</h2><p className="muted">Projects keep experiments and their environments together.</p>
            {canEdit && <Button onClick={() => setNaming(true)}><Plus aria-hidden="true" />New project</Button>}
          </section> : <>
            <div data-list-tools="">
              <div data-tab-scroll=""><Segments label="Environment" value={environment}
                onSelect={value => { if (value !== environment) window.history.pushState(null, "", environmentHref(value)); }}
                options={Object.entries(envs).map(([value,label]) => ({value,label}))} /></div>
              {projects.length > 1 && <Select value={project} onValueChange={value => router.push(route({ workspace: workspace.id, project: value, env: environment }))}>
                <SelectTrigger aria-label="Project"><SelectValue /></SelectTrigger>
                <SelectContent position="popper">{projects.map(item => <SelectItem value={item.id} key={item.id}>{item.name}</SelectItem>)}</SelectContent>
              </Select>}
              <ListSearch label="Search experiments" placeholder="Search experiments" value={filter} onChange={setFilter} />
            </div>
            <section className="card table-card" aria-label="Experiment register" aria-busy={!!switchingEnv}>
              {display.length ? <div data-table-scroll="" role="region" tabIndex={0} aria-label="Experiments table">
                <Table className="register-table"><TableHeader><TableRow><TableHead scope="col" data-column-header>{display.length} {display.length === 1 ? "experiment" : "experiments"}</TableHead><TableHead scope="col" data-column-header>Status</TableHead><TableHead scope="col" className="register-wide" data-column-header>Owner</TableHead><TableHead scope="col" className="register-wide" data-column-header>Revision</TableHead></TableRow></TableHeader>
                  <TableBody inert={!!switchingEnv}>{display.map(item => <TableRow data-record-row key={item.id}>
                    <th scope="row"><Link scroll={false} href={route({ ...context, experiment: item.id, view: item.run && item.current_review !== "pending" ? "results" : "plan" })}>{item.title}</Link><small>{item.metric}</small>
                      <small className="register-compact">{team.members.find(m => m.uid === item.owner)?.name || item.owner_email || "Former member"} · <span className="whitespace-nowrap">Revision {item.revision}</span>
                        {item.current_revision !== item.revision && ` · Latest ${item.current_revision} ${item.current_review}`}</small>
                    </th>
                    <TableCell><Badge value={item.state ?? item.review} /></TableCell>
                    <TableCell className="register-wide"><Owner id={item.owner} email={item.owner_email} name={team.members.find(m => m.uid === item.owner)?.name} /></TableCell>
                    <TableCell className="register-wide">{item.revision}
                      {item.current_revision !== item.revision && <small>Latest {item.current_revision} · {item.current_review}</small>}</TableCell>
                  </TableRow>)}</TableBody></Table>
              </div> : <div className="empty" data-empty-state><h2>{filter ? "No matching experiments" : "No experiments in this environment"}</h2>
                <p className="muted">{filter ? "Try another search." : canEdit ? "Create your first one with New experiment, or choose another environment." : "Choose another environment."}</p>
                {filter && <Button variant="outline" className="button" onClick={() => setFilter("")}>Clear search</Button>}
              </div>}
              {switchingEnv && <span className="sr-only" role="status">Updating experiments…</span>}
            </section>
          </>}
        </>}
      </PageEnter>
      <FormWindow open={naming} setOpen={setNaming} title="New project" description="Projects keep experiments and their environments together." label="Create project" save={async data => {
        const created = await request<{ project: string }>("create-project", { data: { ...data, workspace: workspace.id } });
        projectCache.current = null; router.push(route({ ...context, project: created.project }));
      }}><Field label="Project name"><Input required name="name" maxLength={120} /></Field></FormWindow>
      {creating && project && canEdit && loaded && !error && <RecordDrawer open title="New experiment" unsaved={dirty} saving={saving} footer={<DrawerActions form="plan-form" label="Create draft" saving={saving} />}
        close={() => { setDirty(false); window.history.replaceState(null, "", back); }}>
        <p className="muted">{projectName} · {envs[environment]}</p>
        <div className="mt-4" onChangeCapture={() => setDirty(true)}>
          <PlanForm owner={profile.uid} members={team.members} save={async data => {
            setSaving(true);
            try { await save("save-plan", data); setDirty(false); }
            finally { setSaving(false); }
          }} />
        </div>
      </RecordDrawer>}
      {experiment && detail && !loading && !error && <RecordDrawer open wide title={<span className="record-title">{detail.frozen && section !== "plan" ? detail.frozen.plan.title : detail.draft.plan.title} <Badge value={(section === "plan" ? detail.draft.review : detail.run?.state) ?? detail.draft.review} /></span>}
        close={() => window.history.replaceState(null, "", back)}>
        <div className="experiment-record">
          {status && <p className="notice" role="status">{status}</p>}
          <div className="heading-row"><div>

            <p>{projectName} · {envs[environment]} · Revision {section === "plan" ? detail.draft.revision : detail.run?.revision ?? detail.draft.revision}</p></div>
            {workspace.role !== "viewer" && detail.run && section === "results" && <Button variant="outline" className="button" onClick={() => void exportResults()}>Export CSV</Button>}
          </div>
          <Segments label="Experiment sections" value={section}
            options={sections} onSelect={tab => {
              if (tab !== section) window.history.pushState(null, "", link(tab, requestedRun ?? undefined));
            }} />
          <PanelEnter order={sections.findIndex(tab => tab.value === section)}>
          {detail.runs.length > 1 && section !== "plan" && <div className="run-select"><Field label="Run"><Select value={detail.run?.id ?? ""}
            onValueChange={value => router.push(link(section, value))}>
            <SelectTrigger aria-label="Run"><SelectValue /></SelectTrigger>
            <SelectContent>{detail.runs.map(run => <SelectItem key={run.id} value={run.id}>Revision {run.revision} · {dateTime(run.started)} · {run.state}</SelectItem>)}</SelectContent>
          </Select></Field></div>}
          <div className="stack">
            {section === "plan" && <PlanOverview detail={detail} workspace={workspace} environment={environment} profile={profile} members={team.members} save={save} />}
            {section === "results" && <><Results detail={detail} /><RunControls detail={detail} workspace={workspace} uid={profile.uid} save={save} /></>}
            {section === "integration" && <Integration key={`${project}-${environment}-${detail.run?.id}`} workspace={workspace} project={project} environment={environment} detail={detail} />}
            {section === "history" && <section aria-label="Activity">
              <ul className="plain-list history">{detail.history.map(entry => <li key={entry.id}>
                <InitialsAvatar id={entry.actor} name={/^system$/i.test(entry.actor) ? undefined : entry.actor.split("@")[0]} />
                <div className="activity-body">
                <div className="heading-row"><span className="activity-title">{entry.action}</span><time dateTime={entry.created}>{dateTime(entry.created)}</time></div>
                <div className="muted">{entry.actor} · Revision {entry.revision}{entry.environment && ` · ${envs[entry.environment as Environment]}`}</div>
                {entry.reason && <p>{entry.reason}</p>}</div>
              </li>)}</ul>
            </section>}
          </div>
          </PanelEnter>
        </div>
      </RecordDrawer>}
    </div>
  </AppShell>;
}
