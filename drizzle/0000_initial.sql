CREATE TABLE "assignments" (
	"run" uuid NOT NULL,
	"subject" text NOT NULL,
	"arm" integer NOT NULL,
	"receipt" uuid,
	"epoch" integer,
	CONSTRAINT "assignments_run_subject_pk" PRIMARY KEY("run","subject")
);
--> statement-breakpoint
CREATE TABLE "credentials" (
	"project" uuid NOT NULL,
	"environment" text NOT NULL,
	"digest" text NOT NULL,
	"version" uuid NOT NULL,
	CONSTRAINT "credentials_project_environment_pk" PRIMARY KEY("project","environment"),
	CONSTRAINT "credentials_digest_unique" UNIQUE("digest")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"run" uuid NOT NULL,
	"id" text NOT NULL,
	"subject" text NOT NULL,
	"kind" text NOT NULL,
	"fingerprint" text NOT NULL,
	"accepted" timestamp with time zone NOT NULL,
	"counted" boolean NOT NULL,
	CONSTRAINT "events_run_id_pk" PRIMARY KEY("run","id")
);
--> statement-breakpoint
CREATE TABLE "experiments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"project" uuid NOT NULL,
	"revision" integer NOT NULL,
	"created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace" uuid NOT NULL,
	"experiment" uuid,
	"run" uuid,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"environment" text,
	"revision" integer,
	"reason" text,
	"created" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"digest" text NOT NULL,
	"expires" timestamp with time zone NOT NULL,
	"used" timestamp with time zone,
	"revoked" timestamp with time zone,
	"delivery" text DEFAULT 'pending' NOT NULL,
	CONSTRAINT "invitations_digest_unique" UNIQUE("digest")
);
--> statement-breakpoint
CREATE TABLE "members" (
	"workspace" uuid NOT NULL,
	"uid" text NOT NULL,
	"email" text NOT NULL,
	"role" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "members_workspace_uid_pk" PRIMARY KEY("workspace","uid"),
	CONSTRAINT "members_workspace_email_unique" UNIQUE("workspace","email")
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace" uuid NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "revisions" (
	"experiment" uuid NOT NULL,
	"revision" integer NOT NULL,
	"owner" text NOT NULL,
	"author" text NOT NULL,
	"plan" jsonb NOT NULL,
	"review" text DEFAULT 'draft' NOT NULL,
	"reviewer" text,
	CONSTRAINT "revisions_experiment_revision_pk" PRIMARY KEY("experiment","revision")
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"experiment" uuid NOT NULL,
	"revision" integer NOT NULL,
	"environment" text NOT NULL,
	"state" text NOT NULL,
	"epoch" integer DEFAULT 1 NOT NULL,
	"started" timestamp with time zone NOT NULL,
	"resumed" timestamp with time zone,
	"stopped" timestamp with time zone,
	"elapsed" double precision DEFAULT 0 NOT NULL,
	"decision" jsonb,
	"rollout" jsonb,
	CONSTRAINT "run_environment" CHECK ("runs"."environment" in ('development','staging','live')),
	CONSTRAINT "run_state" CHECK ("runs"."state" in ('running','paused','stopped'))
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"first" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_run_runs_id_fk" FOREIGN KEY ("run") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credentials" ADD CONSTRAINT "credentials_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_run_runs_id_fk" FOREIGN KEY ("run") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_run_subject_assignments_run_subject_fk" FOREIGN KEY ("run","subject") REFERENCES "public"."assignments"("run","subject") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiments" ADD CONSTRAINT "experiments_project_projects_id_fk" FOREIGN KEY ("project") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history" ADD CONSTRAINT "history_workspace_workspaces_id_fk" FOREIGN KEY ("workspace") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history" ADD CONSTRAINT "history_experiment_experiments_id_fk" FOREIGN KEY ("experiment") REFERENCES "public"."experiments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "history" ADD CONSTRAINT "history_run_runs_id_fk" FOREIGN KEY ("run") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_workspace_workspaces_id_fk" FOREIGN KEY ("workspace") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_workspace_workspaces_id_fk" FOREIGN KEY ("workspace") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_workspace_workspaces_id_fk" FOREIGN KEY ("workspace") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revisions" ADD CONSTRAINT "revisions_experiment_experiments_id_fk" FOREIGN KEY ("experiment") REFERENCES "public"."experiments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_experiment_revision_revisions_experiment_revision_fk" FOREIGN KEY ("experiment","revision") REFERENCES "public"."revisions"("experiment","revision") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_run_subject_kind_index" ON "events" USING btree ("run","subject","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "one_counted_event_per_kind" ON "events" USING btree ("run","subject","kind") WHERE "events"."counted";--> statement-breakpoint
CREATE INDEX "history_workspace_experiment_index" ON "history" USING btree ("workspace","experiment");--> statement-breakpoint
CREATE INDEX "runs_experiment_environment_index" ON "runs" USING btree ("experiment","environment");--> statement-breakpoint
CREATE UNIQUE INDEX "one_open_run_per_environment" ON "runs" USING btree ("experiment","environment") WHERE "runs"."state" in ('running','paused');--> statement-breakpoint
CREATE UNIQUE INDEX "one_publisher_claim" ON "workspaces" USING btree ("first") WHERE "workspaces"."first";