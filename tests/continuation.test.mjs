import assert from "node:assert/strict";
import { test } from "node:test";
import { readContinuation, returnPath, workspaceScope } from "../lib/continuation.ts";

test("auth continuation accepts the application root and preserves only product scope", () => {
  const origin = "https://trial-tern.example";
  assert.equal(readContinuation("https://other.example/?workspace=outside", origin), null);
  assert.equal(readContinuation(origin + "/api/trial/detail", origin), null);
  assert.equal(readContinuation("https://user@trial-tern.example/?workspace=outside", origin), null);
  const scope = readContinuation(origin + "/?workspace=w&project=p&env=live&experiment=e&view=results&run=r&oobCode=used&redirect=https://other.example", origin);
  assert.equal(workspaceScope(scope).toString(), "workspace=w&project=p&env=live&experiment=e&view=results&run=r");
  assert.equal(returnPath(scope), "/?workspace=w&project=p&env=live&experiment=e&view=results&run=r");
  assert.equal(returnPath(new URLSearchParams({ invite: "invalid", oobCode: "used" })), "/");
  const token = "a".repeat(43);
  assert.equal(returnPath(new URLSearchParams({ invite: token, oobCode: "used" })), "/?invite=" + token);
});
