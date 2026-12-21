CREATE TABLE "identity_link_budgets" (
	"recipient" text PRIMARY KEY NOT NULL,
	"attempts" timestamp with time zone[] NOT NULL
);
