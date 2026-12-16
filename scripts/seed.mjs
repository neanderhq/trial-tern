import { createHash } from "node:crypto";
import pg from "pg";

export const fixture = {
  workspace: "d1000000-0000-4000-8000-000000000001",
  isolated: "d1000000-0000-4000-8000-000000000002",
  project: "d1000000-0000-4000-8000-000000000003",
  owner: "fictional-avery",
  email: "avery@alderline.example",
};

const sha = value => createHash("sha256").update(value);
const uuid = (slot, index) => `d1000000-0000-4000-8000-${String(slot * 100 + index).padStart(12, "0")}`;
const started = new Date("2026-12-01T12:00:00Z");
const complete = new Date("2026-12-09T12:00:00Z");
const groups = [
  { title: "First project checklist", env: "live", sample: [19000, 19000], conversions: [3800, 4180], adverse: [720, 800], minimum: 1000, stop: complete },
  { title: "Shorter onboarding welcome", env: "live", sample: [100, 100], conversions: [10, 30], minimum: 1000, stop: complete },
  { title: "Inline team invitation", env: "live", sample: [900, 300], conversions: [90, 30], minimum: 100, stop: complete },
  { title: "Checklist instrumentation", env: "development", sample: [200, 200], conversions: [40, 40], minimum: 100, stop: complete },
  { title: "New workspace activation", env: "staging", sample: [200, 200], conversions: [20, 40], minimum: 100, stop: new Date("2026-12-02T12:00:00Z") },
  { title: "Starter tips on the home screen", env: "live", minimum: 500 },
];

export async function seed(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  const db = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 10000 });
  await db.connect();
  try {
    await db.query("begin");
    await db.query("select pg_advisory_xact_lock(7621843)");
    await db.query("insert into workspaces (id,name) values ($1,'Alderline Studio'),($2,'Juniper Desk') on conflict do nothing",
      [fixture.workspace, fixture.isolated]);
    await db.query(`insert into members (workspace,uid,email,role) values
      ($1,$2,$3,'admin'),($1,'fictional-imani','imani@alderline.example','editor'),
      ($1,'fictional-rene','rene@alderline.example','reviewer'),($1,'fictional-kai','kai@alderline.example','viewer'),
      ($4,'fictional-sam','sam@juniperdesk.example','admin') on conflict do nothing`,
    [fixture.workspace, fixture.owner, fixture.email, fixture.isolated]);
    await db.query(`insert into members(workspace,uid,email,role)
      select $1,m.uid,m.email,'admin' from members m join workspaces w on w.id=m.workspace
      where w.first and m.role='admin' and m.active on conflict do nothing`, [fixture.workspace]);
    await db.query("insert into projects (id,workspace,name) values ($1,$2,'Workspace onboarding'),($3,$4,'Billing portal') on conflict do nothing",
      [fixture.project, fixture.workspace, uuid(0, 4), fixture.isolated]);
    for (const [index, group] of groups.entries()) {
      const experiment = uuid(1, index);
      const run = uuid(2, index);
      const created = new Date(started.getTime() - index * 86400000);
      const inserted = await db.query("insert into experiments (id,project,revision,created) values ($1,$2,1,$3) on conflict do nothing",
        [experiment, fixture.project, created]);
      if (!inserted.rowCount) continue;
      const valid = Boolean(group.sample);
      const plan = {
        title: group.title, unit: "account",
        hypothesis: index === 0
          ? "Showing a three-step checklist after workspace creation increases first project creation without increasing dismissals by more than one percentage point."
          : "Clarifying the next action helps new teams create their first project.",
        control: "control", treatment: "checklist", controlLabel: "Current onboarding", treatmentLabel: "Guided checklist",
        allocation: 50, metric: "first_project_created", guardrail: group.adverse ? "checklist_dismissed" : null,
        guardrailLimit: group.adverse ? 1 : null, minimum: group.minimum, hours: 168,
      };
      const approved = valid && group.env === "live";
      await db.query("insert into revisions (experiment,revision,owner,author,plan,review,reviewer) values ($1,1,$2,$2,$3,$4,$5)",
        [experiment, "fictional-imani", plan, approved ? "approved" : "draft", approved ? "fictional-rene" : null]);
      if (!valid) continue;
      const decision = index === 0 ? { recommendation: "Ship", reason: "The checklist improved first project creation within the dismissal limit.", cutoff: group.stop, actor: fixture.email, at: group.stop } : null;
      await db.query(`insert into runs (id,experiment,revision,environment,state,started,stopped,elapsed,decision)
        values ($1,$2,1,$3,'stopped',$4,$5,$6,$7)`, [run, experiment, group.env, started, group.stop,
        (group.stop.getTime() - started.getTime()) / 1000, decision]);
      for (const [offset, action, actor, reason] of [
        [1, "Draft saved", "imani@alderline.example", "Prepared the initial experiment plan."],
        ...(approved ? [[2, "Approved", "rene@alderline.example", "Reviewed the metric, guardrail and minimum thresholds."]] : []),
        [3, "Started", "imani@alderline.example", "Instrumented the selected environment."],
        [4, "Stopped", fixture.email, "Completed the planned observation window."],
        ...(decision ? [[5, "Decision recorded", fixture.email, decision.reason]] : []),
      ]) {
        await db.query(`insert into history (id,workspace,experiment,run,actor,action,environment,revision,reason,created)
          values ($1,$2,$3,$4,$5,$6,$7,1,$8,$9)`,
        [uuid(10 + index, offset), fixture.workspace, experiment, run, actor, action, group.env, reason,
          offset < 3 ? created : offset === 3 ? started : group.stop]);
      }
      const assignments = [];
      const events = [];
      const targets = [...group.sample];
      for (let i = 0; targets.some(x => x > 0); i++) {
        const raw = `fictional-${index}-account-${i}`;
        const subject = sha(run + "\0" + raw).digest("hex");
        const arm = Number(sha(run + "\0" + raw).digest().readUInt32BE(0) / 2 ** 32 >= .5);
        if (!targets[arm]) continue;
        const n = group.sample[arm] - targets[arm]--;
        assignments.push({ subject, arm });
        const types = ["exposure"];
        if (n < group.conversions[arm]) types.push("primary");
        if (n < (group.adverse?.[arm] ?? 0)) types.push("guardrail");
        for (const kind of types) {
          const minute = kind === "exposure" ? 5 : kind === "primary" ? 6 : 7;
          events.push({ id: `${i}-${kind}`, subject, kind, accepted: new Date(started.getTime() + minute * 60000),
            fingerprint: sha(JSON.stringify([subject, kind === "primary" ? plan.metric : kind === "guardrail" ? plan.guardrail : "$exposure"])).digest("hex") });
        }
      }
      await db.query(`insert into assignments (run,subject,arm)
        select $1,subject,arm from jsonb_to_recordset($2::jsonb) as batch(subject text,arm int)`, [run, JSON.stringify(assignments)]);
      await db.query(`insert into events (run,id,subject,kind,fingerprint,accepted,counted)
        select $1,id,subject,kind,fingerprint,accepted,true from jsonb_to_recordset($2::jsonb)
        as batch(id text,subject text,kind text,fingerprint text,accepted timestamptz)`, [run, JSON.stringify(events)]);
    }
    await db.query("commit");
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }
}

if (import.meta.main) await seed();
