import { sql } from "drizzle-orm";
import { pgTable, text, uuid, timestamp, integer, jsonb, primaryKey, unique, index, boolean, doublePrecision, foreignKey, uniqueIndex, check } from "drizzle-orm/pg-core";

const time = (name: string) => timestamp(name, { withTimezone: true });
export const workspaces = pgTable("workspaces", {
  id: uuid().primaryKey(), name: text().notNull(), first: boolean().default(false).notNull(),
}, t => [uniqueIndex("one_publisher_claim").on(t.first).where(sql`${t.first}`)]);
export const members = pgTable("members", {
  workspace: uuid().notNull().references(() => workspaces.id), uid: text().notNull(),
  displayName: text("display_name"), email: text().notNull(), role: text().notNull(), active: boolean().default(true).notNull(),
}, (t) => [primaryKey({ columns: [t.workspace, t.uid] }), unique().on(t.workspace, t.email)]);
export const identityLinkBudgets = pgTable("identity_link_budgets", {
  recipient: text().primaryKey(),
  attempts: time("attempts").array().notNull(),
  signInAttempts: time("sign_in_attempts").array().default(sql`'{}'::timestamp with time zone[]`).notNull(),
  recoveryAttempts: time("recovery_attempts").array().default(sql`'{}'::timestamp with time zone[]`).notNull(),
});
export const invitations = pgTable("invitations", {
  id: uuid().primaryKey(), workspace: uuid().notNull().references(() => workspaces.id),
  email: text().notNull(), role: text().notNull(), digest: text().notNull().unique(),
  expires: time("expires").notNull(), used: time("used"), revoked: time("revoked"),
  delivery: text().default("pending").notNull(),
});
export const projects = pgTable("projects", {
  id: uuid().primaryKey(), workspace: uuid().notNull().references(() => workspaces.id), name: text().notNull(),
});
export const experiments = pgTable("experiments", {
  id: uuid().primaryKey(), project: uuid().notNull().references(() => projects.id),
  revision: integer().notNull(), created: time("created").defaultNow().notNull(),
});
export const revisions = pgTable("revisions", {
  experiment: uuid().notNull().references(() => experiments.id), revision: integer().notNull(),
  owner: text().notNull(), author: text().notNull(), plan: jsonb().notNull(),
  review: text().default("draft").notNull(), reviewer: text(),
}, (t) => [primaryKey({ columns: [t.experiment, t.revision] })]);
export const runs = pgTable("runs", {
  id: uuid().primaryKey(), experiment: uuid().notNull(), revision: integer().notNull(),
  environment: text().notNull(), state: text().notNull(),
  epoch: integer().default(1).notNull(), started: time("started").notNull(),
  resumed: time("resumed"), stopped: time("stopped"), elapsed: doublePrecision().default(0).notNull(),
  decision: jsonb(), rollout: jsonb(),
}, (t) => [
  foreignKey({ columns: [t.experiment, t.revision], foreignColumns: [revisions.experiment, revisions.revision] }),
  index().on(t.experiment, t.environment),
  uniqueIndex("one_open_run_per_environment").on(t.experiment, t.environment).where(sql`${t.state} in ('running','paused')`),
  check("run_environment", sql`${t.environment} in ('development','staging','live')`),
  check("run_state", sql`${t.state} in ('running','paused','stopped')`),
]);
export const credentials = pgTable("credentials", {
  project: uuid().notNull().references(() => projects.id), environment: text().notNull(),
  digest: text().notNull().unique(), version: uuid().notNull(),
}, (t) => [primaryKey({ columns: [t.project, t.environment] })]);
export const assignments = pgTable("assignments", {
  run: uuid().notNull().references(() => runs.id), subject: text().notNull(),
  arm: integer().notNull(), receipt: uuid(), epoch: integer(),
}, (t) => [primaryKey({ columns: [t.run, t.subject] })]);
export const events = pgTable("events", {
  run: uuid().notNull().references(() => runs.id), id: text().notNull(), subject: text().notNull(),
  kind: text().notNull(), fingerprint: text().notNull(), accepted: time("accepted").notNull(),
  counted: boolean().notNull(),
}, (t) => [
  primaryKey({ columns: [t.run, t.id] }),
  foreignKey({ columns: [t.run, t.subject], foreignColumns: [assignments.run, assignments.subject] }),
  index().on(t.run, t.subject, t.kind),
  uniqueIndex("one_counted_event_per_kind").on(t.run, t.subject, t.kind).where(sql`${t.counted}`),
]);
export const history = pgTable("history", {
  id: uuid().primaryKey(), workspace: uuid().notNull().references(() => workspaces.id),
  experiment: uuid().references(() => experiments.id), run: uuid().references(() => runs.id),
  actor: text().notNull(), action: text().notNull(), environment: text(), revision: integer(),
  reason: text(), created: time("created").defaultNow().notNull(),
}, (t) => [index().on(t.workspace, t.experiment)]);
