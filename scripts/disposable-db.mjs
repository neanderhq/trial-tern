import EmbeddedPostgres from "embedded-postgres";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { freePort } from "./test-server.mjs";

export async function disposableDatabase() {
  const directory = await mkdtemp(join(tmpdir(), "trial-tern-pg-"));
  const port = await freePort();
  const password = randomUUID();
  const pg = new EmbeddedPostgres({
    databaseDir: join(directory, "database"), port, user: "trial_tern", password,
    persistent: true, authMethod: "scram-sha-256",
    // The gallery runner installs locked packages with lifecycle scripts disabled.
    autoRehydrateSymlinks: true,
    initdbFlags: ["--no-locale"], postgresFlags: ["-h", "127.0.0.1", "-k", directory],
    onLog: () => {}, onError: error => { console.error(String(error)); },
  });
  const url = `postgres://trial_tern:${password}@127.0.0.1:${port}/postgres`;
  let running = false;
  try {
    await pg.initialise();
    await pg.start();
    running = true;
  } catch (error) {
    if (running) await pg.stop();
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  return {
    url,
    migrate() { execFileSync(process.execPath, [".neander/migrate.mjs"], { env: { ...process.env, DATABASE_URL: url }, stdio: "inherit" }); },
    async restart() { await pg.stop(); await pg.start(); },
    async close() {
      try { if (running) await pg.stop(); }
      finally { await rm(directory, { recursive: true, force: true }); }
    },
  };
}
