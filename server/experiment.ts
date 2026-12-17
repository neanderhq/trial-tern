import { randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { environment, hash, id, type Plan, planSchema, Problem, text } from "./model.ts";
import { type Counts, summarize } from "./results.ts";
import type { Input, Member } from "./workspace.ts";

const revisionNumber = z.number().int().min(1).max(2147483647);
type Revision = { experiment: string; revision: number; owner: string; author: string; plan: Plan; review: string; reviewer: string | null };
type Run = { id: string; experiment: string; revision: number; environment: string; state: string; started: Date; stopped: Date | null; resumed: Date | null; elapsed: number; decision: unknown; rollout: unknown };

function requireEditor(member: Member) {
  if (member.role !== "admin" && member.role !== "editor") throw new Problem(403, "Only an editor or administrator can change the plan.");
}

function requireOwner(member: Member, owner: string) {
  if (member.role !== "admin" && !(member.role === "editor" && member.uid === owner)) throw new Problem(403, "Only the owning editor or an administrator can control this experiment.");
}

async function project(client: PoolClient, member: Member, value: unknown) {
  const projectId = id.parse(value);
  if (!(await client.query("select 1 from projects where workspace=$1 and id=$2", [member.workspace, projectId])).rowCount) {
    throw new Problem(404, "Project not found.");
  }
  return projectId;
}

async function findExperiment(client: PoolClient, member: Member, input: Input, lock: boolean) {
  const experiment = id.parse(input.experiment);
  const projectId = id.parse(input.project);
  const { rows: [row] } = await client.query(
    `select e.id,e.project,e.revision from experiments e join projects p on p.id=e.project
      where e.id=$1 and p.workspace=$2 and e.project=$3${lock ? " for update of e" : ""}`, [experiment, member.workspace, projectId]);
  if (!row) throw new Problem(404, "Experiment not found.");
  return row as { id: string; project: string; revision: number };
}

async function revision(client: PoolClient, experiment: string, number: number) {
  return (await client.query<Revision>("select * from revisions where experiment=$1 and revision=$2", [experiment, number])).rows[0];
}

async function audit(client: PoolClient, member: Member, action: string, subject: Revision, scope: string | null, run: string | null, reason: string | null) {
  await client.query("insert into history (id,workspace,experiment,run,actor,action,environment,revision,reason) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [randomUUID(), member.workspace, subject.experiment, run, member.email, action, scope, subject.revision, reason]);
}

export async function projects(client: PoolClient, member: Member) {
  return { projects: (await client.query("select id,name from projects where workspace=$1 order by name", [member.workspace])).rows };
}

export async function register(client: PoolClient, member: Member, input: Input) {
  const projectId = await project(client, member, input.project);
  const env = environment.parse(input.environment);
  const { rows } = await client.query(`
    select e.id,r.revision,r.plan->>'title' title,r.plan->>'metric' metric,r.review,r.owner,
      latest.revision as current_revision,latest.review as current_review,
      m.email as owner_email,last.state,last.id as run,last.started
    from experiments e
    join projects p on p.id=e.project
    left join lateral (select id,revision,state,started from runs where experiment=e.id and environment=$2 order by started desc,id desc limit 1) last on true
    join revisions r on r.experiment=e.id and r.revision=coalesce(last.revision,e.revision)
    join revisions latest on latest.experiment=e.id and latest.revision=e.revision
    left join members m on m.workspace=p.workspace and m.uid=r.owner
    where e.project=$1
    order by e.created desc,e.id`, [projectId, env]);
  return { experiments: rows };
}

export async function createProject(client: PoolClient, member: Member, input: Input) {
  requireEditor(member);
  const projectId = randomUUID();
  await client.query("insert into projects (id,workspace,name) values ($1,$2,$3)", [projectId, member.workspace, text(120).parse(input.name)]);
  return { project: projectId };
}

export async function savePlan(client: PoolClient, member: Member, input: Input) {
  requireEditor(member);
  const plan = planSchema.parse(input.plan);
  const env = environment.parse(input.environment);
  let experiment: string = randomUUID();
  let number = 1;
  const owner = input.owner === undefined ? member.uid : text(128).parse(input.owner);
  const target = await client.query("select 1 from members where workspace=$1 and uid=$2 and active and role in ('editor','admin')", [member.workspace, owner]);
  if (!target.rowCount) throw new Problem(400, "Select an active editor or administrator as owner.");
  if (input.experiment) {
    const current = await findExperiment(client, member, input, true);
    const previous = await revision(client, current.id, current.revision);
    requireOwner(member, previous.owner);
    if (revisionNumber.parse(input.revision) !== current.revision) throw new Problem(409, "The plan changed. Reopen the latest revision.");
    experiment = current.id;
    number = current.revision + 1;
    await client.query("update experiments set revision=$2 where id=$1", [experiment, number]);
  } else {
    const projectId = await project(client, member, input.project);
    await client.query("insert into experiments (id,project,revision) values ($1,$2,1)", [experiment, projectId]);
  }
  const { rows: [saved] } = await client.query<Revision>(
    "insert into revisions (experiment,revision,owner,author,plan) values ($1,$2,$3,$4,$5) returning *",
    [experiment, number, owner, member.uid, plan]);
  await audit(client, member, "Draft saved", saved, env, null, null);
  return { experiment, revision: number };
}

export async function reviewPlan(client: PoolClient, member: Member, action: string, input: Input) {
  const exp = await findExperiment(client, member, input, true);
  if (revisionNumber.parse(input.revision) !== exp.revision) throw new Problem(409, "Review the latest revision before acting.");
  const plan = await revision(client, exp.id, exp.revision);
  const env = environment.parse(input.environment);
  if (env !== "live") throw new Problem(400, "Switch to Live to review the production plan.");
  const reason = text(1000).parse(input.reason);
  if (action === "submit") {
    requireOwner(member, plan.owner);
    if (plan.review !== "draft") throw new Problem(409, "Create a revised draft before submitting again.");
  } else {
    if (!["admin", "reviewer"].includes(member.role) || [plan.owner, plan.author].includes(member.uid)) {
      throw new Problem(403, "A different reviewer or administrator must review this revision.");
    }
    if (plan.review !== "pending") throw new Problem(409, "This revision is not awaiting review.");
  }
  const state = action === "submit" ? "pending" : action === "approve" ? "approved" : "changes requested";
  await client.query("update revisions set review=$3,reviewer=$4 where experiment=$1 and revision=$2",
    [exp.id, exp.revision, state, action === "submit" ? null : member.uid]);
  await audit(client, member, action === "submit" ? "Submitted for review" : action === "approve" ? "Approved" : "Changes requested", plan, env, null, reason);
  return { review: state };
}

export async function start(client: PoolClient, member: Member, input: Input) {
  const exp = await findExperiment(client, member, input, true);
  const env = environment.parse(input.environment);
  const reason = text(1000).parse(input.reason);
  if (revisionNumber.parse(input.revision) !== exp.revision) throw new Problem(409, "The plan changed. Start the current revision.");
  const plan = await revision(client, exp.id, exp.revision);
  requireOwner(member, plan.owner);
  if (env === "live" && plan.review !== "approved") throw new Problem(409, "A separate reviewer must approve this exact revision before Live starts.");
  if ((await client.query("select 1 from runs where experiment=$1 and environment=$2 and state in ('running','paused')", [exp.id, env])).rowCount) {
    throw new Problem(409, "Stop the current run in this environment first.");
  }
  const run = randomUUID();
  await client.query(`insert into runs (id,experiment,revision,environment,state,started,resumed)
    select $1,$2,$3,$4,'running',t,t from (select clock_timestamp() t) clock`, [run, exp.id, exp.revision, env]);
  await audit(client, member, "Started", plan, env, run, reason);
  return { run };
}

async function selectedRun(client: PoolClient, experiment: string, run: string, env: string) {
  const { rows: [row] } = await client.query<Run>(
    "select * from runs where id=$1 and experiment=$2 and environment=$3 for update", [run, experiment, env]);
  if (!row) throw new Problem(404, "Run not found in this environment.");
  return row;
}

async function result(client: PoolClient, run: Run, plan: Plan) {
  const cutoff = run.stopped ?? (await client.query("select clock_timestamp() as now")).rows[0].now as Date;
  const { rows } = await client.query<{ arm: number; kind: string; total: number }>(`
    select a.arm,e.kind,count(*)::int total from events e join assignments a on a.run=e.run and a.subject=e.subject
    where e.run=$1 and e.counted group by a.arm,e.kind`, [run.id]);
  function count(kind: string): Counts {
    return [0, 1].map(arm => rows.find(r => r.arm === arm && r.kind === kind)?.total ?? 0) as Counts;
  }
  const elapsed = run.elapsed + (run.state === "running" && run.resumed ? Math.max(0, cutoff.getTime() - run.resumed.getTime()) / 1000 : 0);
  return { cutoff, ...summarize(plan, count("exposure"), count("primary"), count("guardrail"), elapsed / 3600) };
}

export async function detail(client: PoolClient, member: Member, input: Input) {
  const exp = await findExperiment(client, member, input, false);
  const env = environment.parse(input.environment);
  const draft = await revision(client, exp.id, exp.revision);
  const { rows: runs } = await client.query<Run>(
    "select * from runs where experiment=$1 and environment=$2 order by started desc,id desc", [exp.id, env]);
  const run = (input.run ? await selectedRun(client, exp.id, id.parse(input.run), env)
    : runs[0] ? await selectedRun(client, exp.id, runs[0].id, env) : null);
  const frozen = run ? await revision(client, exp.id, run.revision) : null;
  const results = run && frozen ? await result(client, run, frozen.plan) : null;
  const { rows: history } = await client.query(
    "select id,run,actor,action,environment,revision,reason,created from history where workspace=$1 and experiment=$2 order by created desc,id desc",
    [member.workspace, exp.id]);
  return { project: exp.project, draft, runs, run, frozen, results, history };
}

const transitions: Record<string, { from: string[]; to: string; audit: string }> = {
  pause: { from: ["running"], to: "paused", audit: "Paused" },
  resume: { from: ["paused"], to: "running", audit: "Resumed" },
  stop: { from: ["running", "paused"], to: "stopped", audit: "Stopped" },
};

export async function runAction(client: PoolClient, member: Member, action: string, input: Input) {
  const exp = await findExperiment(client, member, input, true);
  const env = environment.parse(input.environment);
  const run = await selectedRun(client, exp.id, id.parse(input.run), env);
  const frozen = await revision(client, exp.id, run.revision);
  requireOwner(member, frozen.owner);
  const reason = text(1500).parse(input.reason);
  if (action === "decision" || action === "rollout") {
    if (run.state !== "stopped") throw new Problem(409, "Stop the run before recording a decision or release observation.");
    if (action === "rollout") {
      if (!run.decision) throw new Problem(409, "Record a decision first.");
      const status = z.enum(["Pending", "Released externally", "Not released"]).parse(input.status);
      await client.query("update runs set rollout=$2 where id=$1", [run.id, { status, reason, actor: member.email, at: new Date() }]);
      await audit(client, member, "External rollout recorded", frozen, env, run.id, `${status} · ${reason}`);
    } else {
      const recommendation = z.enum(["Ship", "Hold", "Retest"]).parse(input.recommendation);
      const snapshot = await result(client, run, frozen.plan);
      const exception = recommendation === "Ship" && (snapshot.inconclusive || snapshot.breached || snapshot.guardrailRisk)
        ? text(1500).parse(input.exception) : null;
      await client.query("update runs set decision=$2 where id=$1",
        [run.id, { recommendation, reason, exception, cutoff: snapshot.cutoff, actor: member.email, at: new Date() }]);
      await audit(client, member, "Decision recorded", frozen, env, run.id, `${recommendation} · ${reason}${exception ? ` · Risk rationale: ${exception}` : ""}`);
    }
  } else {
    const transition = transitions[action];
    if (!transition || !transition.from.includes(run.state)) throw new Problem(409, "That control is unavailable in the current run state.");
    await client.query(`update runs set state=$2,epoch=epoch+1,
      elapsed=elapsed+case when state='running' then greatest(0,extract(epoch from t-resumed)) else 0 end,
      resumed=case when $2='running' then t else null end,
      stopped=case when $2='stopped' then t else null end
      from (select clock_timestamp() t) clock where id=$1`, [run.id, transition.to]);
    await audit(client, member, transition.audit, frozen, env, run.id, reason);
  }
  return { saved: true };
}

function cell(value: unknown) {
  if (value == null) return '""';
  let safe = String(value);
  if (/^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(safe) && typeof value !== "number") safe = "'" + safe;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export async function exportRun(client: PoolClient, member: Member, input: Input) {
  if (member.role === "viewer") throw new Problem(403, "This role cannot export results.");
  const exp = await findExperiment(client, member, input, false);
  const env = environment.parse(input.environment);
  const run = await selectedRun(client, exp.id, id.parse(input.run), env);
  const frozen = await revision(client, exp.id, run.revision);
  const r = await result(client, run, frozen.plan);
  const p = frozen.plan;
  const fields = {
    experiment: p.title, run: run.id, revision: run.revision, environment: env, state: run.state, cutoff_utc: r.cutoff.toISOString(),
    hypothesis: p.hypothesis, unit: p.unit, plan_owner: frozen.owner, control: p.control, control_label: p.controlLabel,
    treatment: p.treatment, treatment_label: p.treatmentLabel, allocation_control_percent: p.allocation, allocation_treatment_percent: 100 - p.allocation,
    metric: p.metric, minimum_per_arm: p.minimum, minimum_hours: p.hours, active_hours: r.runningHours,
    control_exposed: r.exposed[0], treatment_exposed: r.exposed[1], control_converted: r.primary.counts[0], treatment_converted: r.primary.counts[1],
    control_rate: r.primary.rates[0], treatment_rate: r.primary.rates[1], delta: r.primary.delta, relative_lift: r.primary.relative,
    interval_lower: r.primary.interval?.[0], interval_upper: r.primary.interval?.[1], split_chi_square: r.chiSquare, split_p: r.p,
    guardrail: p.guardrail, guardrail_limit_pp: p.guardrailLimit, control_adverse: r.guardrail?.counts[0], treatment_adverse: r.guardrail?.counts[1],
    guardrail_control_rate: r.guardrail?.rates[0], guardrail_treatment_rate: r.guardrail?.rates[1], guardrail_delta: r.guardrail?.delta,
    guardrail_lower: r.guardrail?.interval?.[0], guardrail_upper: r.guardrail?.interval?.[1], guardrail_breach: r.breached,
    inconclusive: r.inconclusive, diagnostics: r.reasons.join(" "), decision: run.decision ? JSON.stringify(run.decision) : null,
  };
  await audit(client, member, "Exported CSV", frozen, env, run.id, r.cutoff.toISOString());
  return Object.keys(fields).map(cell).join(",") + "\r\n" + Object.values(fields).map(cell).join(",") + "\r\n";
}

export async function rotate(client: PoolClient, member: Member, input: Input) {
  if (member.role !== "admin") throw new Problem(403, "Only an administrator can rotate an environment credential.");
  const projectId = await project(client, member, input.project);
  const env = environment.parse(input.environment);
  const credential = "tt_" + randomBytes(32).toString("base64url");
  await client.query(`insert into credentials (project,environment,digest,version) values ($1,$2,$3,$4)
    on conflict (project,environment) do update set digest=excluded.digest,version=excluded.version`, [projectId, env, hash(credential), randomUUID()]);
  return { credential };
}
