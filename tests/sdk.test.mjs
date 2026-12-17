import assert from "node:assert/strict";
import { test } from "node:test";
import { trialTern } from "../public/integration/trial-tern.mjs";

const config = {
  origin: "https://trial-tern.example",
  credential: "tt_" + "A".repeat(43),
  experiment: "11111111-2222-4333-8444-555555555555",
  run: "11111111-2222-4333-8444-666666666666",
  off: false,
};
const baseline = { enabled: false, arm: "control", receipt: null };
const valid = { enabled: true, arm: "checklist", treatment: true, metric: "project_created", guardrail: null, receipt: "a".repeat(64) };

test("SDK stays off unless explicitly enabled with valid configuration", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(valid));
  const variants = [
    {}, null,
    ...[undefined, null, true, 0, "", "false", []].map(off => ({ ...config, off })),
    { ...config, origin: "https://trial-tern.example/path" },
    { ...config, credential: {} },
    { ...config, experiment: "not-an-id" },
    { ...config, run: null },
  ];
  for (const variant of variants) {
    const sdk = trialTern(variant);
    assert.deepEqual(await sdk.evaluate("person_1"), baseline);
    assert.equal(await sdk.exposure("person_1", valid.receipt, "event"), false);
  }
  assert.deepEqual(await trialTern(config).evaluate(""), baseline);
  assert.equal(fetch.mock.callCount(), 0);
});

test("SDK fails closed on malformed, disabled, or failed evaluator replies", async t => {
  let reply;
  const fetch = t.mock.method(globalThis, "fetch", async () => reply);
  const sdk = trialTern(config);
  for (const response of [
    Response.json({ enabled: true }), Response.json(baseline),
    Response.json({ ...valid, enabled: "true" }), Response.json({ ...valid, receipt: "" }),
    Response.json({ ...valid, arm: 2 }), Response.json({ ...valid, treatment: undefined }),
    Response.json({ ...valid, guardrail: {} }), new Response("{"), new Response(null, { status: 503 }),
  ]) {
    reply = response;
    const result = await sdk.evaluate("person_1");
    assert.deepEqual(result, baseline);
    const calls = fetch.mock.callCount();
    assert.equal(await sdk.exposure("person_1", result.receipt, "exposure_1"), false);
    assert.equal(await sdk.outcome("person_1", result.receipt, "outcome_1", valid.metric), false);
    assert.equal(fetch.mock.callCount(), calls);
  }
});

test("SDK uses a bounded timeout and sends telemetry for a valid assignment", async t => {
  const sdk = trialTern(config);
  const keepAlive = setTimeout(() => {}, 4000);
  t.after(() => clearTimeout(keepAlive));
  let simulateTimeout = true;
  const fetch = t.mock.method(globalThis, "fetch", async (url, request) => {
    if (simulateTimeout) {
      await new Promise((_, reject) => request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true }));
    }
    return Response.json(url.endsWith("/evaluate") ? valid : { accepted: true });
  });
  assert.deepEqual(await sdk.evaluate("person_1"), baseline);
  assert.equal(fetch.mock.calls[0].arguments[1].signal.reason.name, "TimeoutError");
  simulateTimeout = false;
  const assignment = await sdk.evaluate("person_1");
  assert.deepEqual(assignment, valid);
  assert.equal(await sdk.exposure("person_1", assignment.receipt, "exposure_1"), true);
  assert.equal(await sdk.outcome("person_1", assignment.receipt, "outcome_1", assignment.metric), true);
  const bodies = fetch.mock.calls.slice(-2).map(call => JSON.parse(call.arguments[1].body));
  assert.deepEqual(bodies.map(body => body.metric), ["$exposure", "project_created"]);
  assert.ok(bodies.every(body => body.subject === "person_1" && body.receipt === valid.receipt));
});
