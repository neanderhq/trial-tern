import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { armFor, hash, id, type Plan, Problem, text } from "./model.ts";
import type { Input, Member } from "./workspace.ts";

export const baseline = { enabled: false, arm: "control", receipt: null };
type Scope = { project: string; environment: string; version: string };
const subjectSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const eventId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

export async function runtimeScope(client: PoolClient, request: Request): Promise<Scope | null> {
  const token = request.headers.get("authorization")?.match(/^Bearer (tt_[A-Za-z0-9_-]{43})$/)?.[1];
  if (!token) return null;
  return (await client.query<Scope>(
    "select project,environment,version from credentials where digest=$1 for share", [hash(token)])).rows[0] ?? null;
}

export async function sampleScope(client: PoolClient, member: Member, input: Input): Promise<Scope> {
  if (member.role !== "admin" && member.role !== "editor") throw new Problem(403, "An editor or administrator must run the sample.");
  const project = id.parse(input.project);
  if (!(await client.query("select 1 from projects where id=$1 and workspace=$2", [project, member.workspace])).rowCount) {
    throw new Problem(404, "Project not found.");
  }
  return { project, environment: "development", version: "browser-sample:" + member.uid };
}

async function running(client: PoolClient, scope: Scope, experiment: string, run: string) {
  const { rows: [row] } = await client.query<{ id: string; epoch: number; plan: Plan }>(`
    select r.id,r.epoch,v.plan from runs r join experiments e on e.id=r.experiment
    join revisions v on v.experiment=r.experiment and v.revision=r.revision
    where r.id=$1 and e.id=$2 and e.project=$3 and r.environment=$4 and r.state='running' for update of r`,
    [run, experiment, scope.project, scope.environment]);
  return row;
}

function rawReceipt(seed: string, version: string) {
  return hash(seed + "\0" + version);
}

export async function evaluate(client: PoolClient, scope: Scope | null, input: Input) {
  const parsed = z.object({ run: id, experiment: id, subject: subjectSchema, off: z.boolean().optional() }).safeParse(input);
  if (!scope || !parsed.success || parsed.data.off) return baseline;
  const { run: requestedRun, experiment, subject } = parsed.data;
  const active = await running(client, scope, experiment, requestedRun);
  if (!active) return baseline;
  const { id: run } = active;
  const opaque = hash(run + "\0" + subject);
  const seed = randomUUID();
  const { rows: [assignment] } = await client.query<{ arm: number; receipt: string }>(`
    insert into assignments (run,subject,arm,receipt,epoch) values ($1,$2,$3,$4,$5)
    on conflict (run,subject) do update set
      receipt=case when assignments.epoch=excluded.epoch then assignments.receipt else excluded.receipt end,
      epoch=excluded.epoch returning arm,receipt`, [run, opaque, armFor(run, subject, active.plan.allocation), seed, active.epoch]);
  return { enabled: true, arm: assignment.arm === 0 ? active.plan.control : active.plan.treatment,
    treatment: assignment.arm === 1, metric: active.plan.metric, guardrail: active.plan.guardrail,
    receipt: rawReceipt(assignment.receipt, scope.version) };
}

export async function ingest(client: PoolClient, scope: Scope | null, input: Input) {
  if (!scope || input.off === true) throw new Problem(403, "Telemetry is unavailable.");
  const { run: requestedRun, experiment, subject, receipt, event, metric } = z.object({
    run: id, experiment: id, subject: subjectSchema, receipt: z.string().regex(/^[a-f0-9]{64}$/),
    event: eventId, metric: text(64),
  }).parse(input);
  const active = await running(client, scope, experiment, requestedRun);
  if (!active) throw new Problem(409, "This run is inactive or out of scope.");
  const { id: run } = active;
  const kind = metric === "$exposure" ? "exposure" : metric === active.plan.metric ? "primary"
    : metric === active.plan.guardrail ? "guardrail" : null;
  if (!kind) throw new Problem(400, "Use exposure or a metric declared in this run.");
  const opaque = hash(run + "\0" + subject);
  const { rows: [assignment] } = await client.query("select receipt,epoch from assignments where run=$1 and subject=$2", [run, opaque]);
  if (!assignment || assignment.epoch !== active.epoch || rawReceipt(assignment.receipt, scope.version) !== receipt) {
    throw new Problem(409, "Evaluate again before recording telemetry.");
  }
  const fingerprint = hash(JSON.stringify([opaque, metric]));
  const { rows: [previous] } = await client.query("select fingerprint,counted from events where run=$1 and id=$2", [run, event]);
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new Problem(409, "That event ID already belongs to a different event.");
    return { accepted: true, counted: previous.counted, duplicate: true };
  }
  const { rows: [state] } = await client.query(
    `select bool_or(kind='exposure') exposed, bool_or(kind=$3) present from events where run=$1 and subject=$2 and counted`,
    [run, opaque, kind]);
  if (kind !== "exposure" && !state.exposed) throw new Problem(409, "Record an exposure before recording an outcome.");
  if (state.present) return { accepted: true, counted: false, duplicate: false };

  await client.query("insert into events (run,id,subject,kind,fingerprint,accepted,counted) values ($1,$2,$3,$4,$5,clock_timestamp(),true)",
    [run, event, opaque, kind, fingerprint]);
  return { accepted: true, counted: true, duplicate: false };
}
