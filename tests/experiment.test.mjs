import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { POST } from "../app/api/trial/[action]/route.ts";
import { db, transaction } from "../server/db.ts";
import { createProject, detail, exportRun, reviewPlan, rotate, runAction, savePlan, start } from "../server/experiment.ts";
import { invitationMessage } from "../server/mail.ts";
import { armFor } from "../server/model.ts";
import { comparison, summarize } from "../server/results.ts";
import { evaluate, runtimeScope } from "../server/runtime.ts";
import { membership } from "../server/workspace.ts";
import { disposableDatabase } from "../scripts/disposable-db.mjs";
import { fixture, seed } from "../scripts/seed.mjs";

const plan = {
  title: "=1+1, équipe <test>", hypothesis: "A checklist improves a fictional product outcome.",
  control: "control", treatment: "checklist", controlLabel: "Control", treatmentLabel: "Checklist",
  allocation: 70, unit: "account", metric: "first_project_created", guardrail: "checklist_dismissed",
  guardrailLimit: 1, minimum: 1000, hours: 168,
};
const editor = { workspace: fixture.workspace, uid: "fictional-imani", email: "imani@alderline.example", role: "editor" };
const admin = { workspace: fixture.workspace, uid: fixture.owner, email: fixture.email, role: "admin" };
const reviewer = { workspace: fixture.workspace, uid: "fictional-rene", email: "rene@alderline.example", role: "reviewer" };
const viewer = { workspace: fixture.workspace, uid: "fictional-kai", email: "kai@alderline.example", role: "viewer" };

test("fixed-horizon results, zero denominators and email alternatives", () => {
  const main = summarize({ ...plan, allocation: 50 }, [19000, 19000], [3800, 4180], [720, 800], 192);
  assert.deepEqual(main.primary.rates, [.2, .22]);
  assert.ok(Math.abs(main.primary.relative - .1) < 1e-9);
  assert.deepEqual(main.primary.interval.map(value => +(value * 100).toFixed(4)), [1.1811, 2.8187]);
  assert.deepEqual(main.guardrail.interval.map(value => +(value * 100).toFixed(4)), [.0269, .8158]);
  assert.equal(main.p, 1);
  assert.equal(main.inconclusive, false);
  assert.equal(comparison([0, 2], [12, 12]).relative, null);
  assert.equal(comparison([0, 0], [0, 0]).interval, null);
  const early = summarize({ ...plan, allocation: 50 }, [100, 100], [10, 30], [3, 20], 192);
  assert.deepEqual(early.primary.interval.map(value => +(value * 100).toFixed(4)), [9.0002, 30.5789]);
  assert.equal(early.inconclusive, true);
  assert.equal(early.breached, true);
  assert.equal(summarize(plan, [2, 0], [0, 0], [0, 0], 12).p, null);
  const skew = summarize({ ...plan, allocation: 50, minimum: 100 }, [900, 300], [90, 30], [0, 0], 192);
  assert.equal(skew.chiSquare, 300);
  assert.ok(skew.p < .001 && skew.inconclusive);
  const fixedRun = "8f5ebb50-556a-4c28-bcfa-ab8e8443a512";
  const allocate = () => Array.from({ length: 10000 }, (_, i) => armFor(fixedRun, "fictional-" + i, 70));
  const variants = allocate();
  const control = variants.filter(arm => arm === 0).length;
  assert.ok(control >= 6800 && control <= 7200);
  assert.deepEqual(variants, allocate());
  const link = "https://test.example/?invite=test&x=2";
  const mail = invitationMessage("Alderline équipe <test>", "editor", link);
  assert.match(mail.html, /équipe &lt;test&gt;/);
  assert.match(mail.html, /invite=test&amp;x=2/);
  assert.ok(mail.text.includes(link));
  assert.match(mail.text, /48 hours/);
});

test("real PostgreSQL persists the plan, enforces attribution and reconciles repeatable seed", { timeout: 90000 }, async () => {
  const local = await disposableDatabase();
  process.env.DATABASE_URL = local.url;
  const pool = db();
  const sockets = new Map();
  pool.on("connect", client => {
    sockets.set(client, new Promise(resolve => {
      client.once("end", () => {
        sockets.delete(client);
        resolve();
      });
    }));
  });
  async function closePool() {
    // Pool.end() can resolve before idle clients finish their wire shutdown.
    if (!pool.ended) await pool.end();
    await Promise.all(sockets.values());
  }
  const mutate = (fn, actor, data) => transaction(client => fn(client, actor, data));
  const act = (fn, actor, action, data) => transaction(client => fn(client, actor, action, data));
  try {
    local.migrate();
    local.migrate();
    assert.equal((await db().query("select count(*)::int n from workspaces")).rows[0].n, 0);
    await seed(local.url);
    await seed(local.url);
    assert.equal((await db().query("select count(*)::int n from events")).rows[0].n, 50000);
    assert.equal((await db().query("select count(*)::int n from events where counted")).rows[0].n, 50000);
    await assert.rejects(transaction(client => membership(client, editor, fixture.isolated)), { status: 403 });

    const { project } = await mutate(createProject, editor, { name: "Fictional browser integration" });
    const other = await mutate(createProject, editor, { name: "Fictional second project" });
    const context = { project, environment: "live" };
    const draft = await mutate(savePlan, editor, { ...context, plan });
    let scope = { ...context, ...draft, reason: "Fictional test" };
    await assert.rejects(mutate(start, editor, scope), { status: 409 });
    await act(reviewPlan, editor, "submit", scope);
    await assert.rejects(act(reviewPlan, editor, "approve", scope), { status: 403 });
    await act(reviewPlan, reviewer, "request-changes", scope);
    const revised = await mutate(savePlan, editor, { ...scope, plan: { ...plan, hypothesis: "Revised fictional plan." } });
    await assert.rejects(act(reviewPlan, reviewer, "approve", scope), { status: 409 });
    scope = { ...scope, ...revised };
    await act(reviewPlan, editor, "submit", scope);
    await act(reviewPlan, reviewer, "approve", scope);
    const wrongProject = { ...scope, project: other.project };
    await assert.rejects(mutate(detail, reviewer, wrongProject), { status: 404 });
    await assert.rejects(mutate(start, editor, wrongProject), { status: 404 });
    await assert.rejects(mutate(savePlan, editor, { ...wrongProject, plan }), { status: 404 });
    await assert.rejects(act(reviewPlan, reviewer, "approve", wrongProject), { status: 404 });
    assert.equal((await mutate(detail, reviewer, scope)).runs.length, 0);
    const { run } = await mutate(start, editor, scope);
    await assert.rejects(mutate(start, editor, scope), { status: 409 });
    await assert.rejects(act(runAction, editor, "stop", { ...wrongProject, run }), { status: 404 });
    await assert.rejects(mutate(exportRun, reviewer, { ...wrongProject, run }), { status: 404 });
    const untouched = await mutate(detail, reviewer, { ...scope, run });
    assert.equal(untouched.run.state, "running");
    assert.ok(!untouched.history.some(item => ["Stopped", "Exported CSV"].includes(item.action)));
    const live = await mutate(rotate, admin, context);
    const development = await mutate(rotate, admin, { ...context, environment: "development" });
    const input = { run, experiment: draft.experiment, subject: "synthetic-" + randomUUID() };
    const withKey = (key, fn, data) => transaction(async client => {
      const scope = await runtimeScope(client, new Request("http://localhost/", { headers: { authorization: "Bearer " + key } }));
      return fn(client, scope, data);
    });
    assert.equal((await withKey(development.credential, evaluate, input)).enabled, false);
    assert.equal((await withKey(live.credential, evaluate, { ...input, off: true })).enabled, false);
    const assignments = await Promise.all(Array.from({ length: 5 }, () => withKey(live.credential, evaluate, input)));
    assert.equal(new Set(assignments.map(a => a.receipt)).size, 1);
    const { receipt, arm } = assignments[0];
    const alternateRun = run.toUpperCase();
    const alternate = await withKey(live.credential, evaluate, { ...input, run: alternateRun });
    assert.equal(arm, armFor(run, input.subject, plan.allocation) === 0 ? plan.control : plan.treatment);
    assert.equal(alternate.arm, arm);
    assert.equal(alternate.receipt, receipt);
    const result = () => mutate(detail, reviewer, { ...scope, run });
    assert.deepEqual((await result()).results.exposed, [0, 0]);
    const send = async (event, metric, token = receipt, credential = live.credential, eventRun = run, status = 200) => {
      const response = await POST(new Request("http://localhost/api/trial/event", {
        method: "POST",
        headers: { authorization: "Bearer " + credential, "content-type": "application/json" },
        body: JSON.stringify({ ...input, run: eventRun, receipt: token, event, metric }),
      }), { params: Promise.resolve({ action: "event" }) });
      assert.equal(response.status, status);
      return response.json();
    };
    await send("pre-1", plan.metric, receipt, live.credential, run, 409);
    const exposureResponses = await Promise.all(Array.from({ length: 4 }, () => send("exp-1", "$exposure")));
    assert.equal(exposureResponses.filter(response => !response.duplicate).length, 1);
    for (const response of exposureResponses) {
      assert.equal(response.accepted, true);
      assert.equal(response.counted, true);
    }
    assert.equal((await send("exp-2", "$exposure", receipt, live.credential, alternateRun)).counted, false);
    assert.equal((await send("goal-1", plan.metric, receipt, live.credential, alternateRun)).counted, true);
    assert.deepEqual(await send("goal-2", plan.metric), { accepted: true, counted: false, duplicate: false });
    assert.equal((await send("guardrail-1", plan.guardrail)).counted, true);
    assert.equal((await send("guardrail-2", plan.guardrail)).counted, false);
    const conflict = await send("goal-1", plan.guardrail, receipt, live.credential, run, 409);
    assert.match(conflict.error, /event ID already belongs/);
    const { rows: persisted } = await pool.query("select id, kind, counted from events where run=$1 order by kind", [run]);
    assert.deepEqual(persisted, [
      { id: "exp-1", kind: "exposure", counted: true },
      { id: "guardrail-1", kind: "guardrail", counted: true },
      { id: "goal-1", kind: "primary", counted: true },
    ]);
    const { exposed, primary } = (await result()).results;
    assert.equal(exposed.reduce((a, b) => a + b), 1);
    assert.equal(primary.counts.reduce((a, b) => a + b), 1);
    assert.equal((await db().query("select 1 from events where run=$1 and id='pre-1'", [run])).rowCount, 0);

    await mutate(savePlan, editor, { ...scope, plan: { ...plan, allocation: 10 } });
    assert.equal((await result()).frozen.plan.allocation, 70);
    await act(runAction, editor, "pause", { ...scope, run });
    await send("exp-3", "$exposure", receipt, live.credential, run, 409);
    await act(runAction, editor, "resume", { ...scope, run });
    const resumed = await withKey(live.credential, evaluate, input);
    assert.equal(resumed.arm, arm);
    assert.notEqual(resumed.receipt, receipt);
    await send("exp-4", "$exposure", receipt, live.credential, run, 409);
    const rotated = await mutate(rotate, admin, context);
    assert.equal((await withKey(live.credential, evaluate, input)).enabled, false);
    await send("exp-5", "$exposure", resumed.receipt, rotated.credential, run, 409);
    await act(runAction, editor, "stop", { ...scope, run });
    await assert.rejects(act(runAction, editor, "resume", { ...scope, run }), { status: 409 });
    await assert.rejects(act(runAction, editor, "decision", { ...scope, run, recommendation: "Ship" }));
    await act(runAction, editor, "decision", { ...scope, run, recommendation: "Retest" });
    const stopped = await result();
    assert.equal(stopped.results.inconclusive, true);
    assert.equal(stopped.run.decision.recommendation, "Retest");
    assert.equal((await withKey(rotated.credential, evaluate, input)).enabled, false);
    await assert.rejects(mutate(exportRun, viewer, { ...scope, run }), { status: 403 });
    const csv = await mutate(exportRun, reviewer, { ...scope, run });
    assert.ok(csv.includes(`"'=1+1, équipe <test>"`) && csv.includes("Retest"));
    assert.ok(!csv.includes(input.subject) && !csv.includes(rotated.credential));

    await closePool();
    await local.restart();
    await seed(local.url);
    const { Client } = (await import("pg")).default;
    const readback = new Client({ connectionString: local.url });
    await readback.connect();
    try {
      assert.equal((await readback.query("select decision->>'recommendation' decision from runs where id=$1", [run])).rows[0].decision, "Retest");
      assert.equal((await readback.query("select count(*)::int n from events")).rows[0].n, 50003);
    } finally { await readback.end(); }
  } finally {
    try { await closePool(); }
    finally { await local.close(); }
  }
});
