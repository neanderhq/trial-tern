import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { request as https } from "node:https";
import { setTimeout as delay } from "node:timers/promises";

const url = new URL(process.env.NEANDER_CERTIFICATION_ORIGIN ?? "");
assert.equal(url.protocol, "https:");
assert.equal(url.href, url.origin + "/");
const origin = url.origin;
const publisher = { email: process.env.NEANDER_CERTIFICATION_INBOX?.toLowerCase() };
const mailboxToken = process.env.NEANDER_CERTIFICATION_MAIL_TOKEN;
assert.ok(publisher.email && mailboxToken && process.argv[2], "Provide the staging publisher inbox and evidence path");

async function app(action, { data, actor, credential, query, status = 200, csv = false } = {}) {
  const path = "/api/trial/" + action;
  const response = await fetch(origin + path + (query ? "?" + new URLSearchParams(query) : ""), {
    method: data ? "POST" : "GET",
    headers: { ...(data ? { origin, "content-type": "application/json" } : {}),
      ...(actor?.cookie ? { cookie: actor.cookie } : {}), ...(credential ? { authorization: "Bearer " + credential } : {}) },
    body: data ? JSON.stringify(data) : undefined, redirect: "error", signal: AbortSignal.timeout(15000),
  });
  const target = `${data ? "POST" : "GET"} ${path}`;
  if (Array.isArray(status)) assert.ok(status.includes(response.status), target);
  else assert.equal(response.status, status, target);
  const cookie = response.headers.getSetCookie().find(value => value.startsWith("trial_tern_session="));
  if (cookie && actor) actor.cookie = cookie.split(";")[0];
  if (Array.isArray(status)) return response.status;
  return csv ? response.text() : response.json();
}

async function publisherMail(path) {
  const response = await fetch("https://api.mail.tm" + path, {
    headers: { authorization: "Bearer " + mailboxToken },
    redirect: "error", signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200, "Read the supplied publisher mailbox");
  return response.json();
}

// The publisher inbox belongs to the staging harness. The invitee uses a
// separate disposable mailbox, created and removed by this probe.
async function disposableMail(path, { method = "GET", body, token, status = 200 } = {}) {
  assert.match(path, /^\/(?:domains|token|accounts|messages)(?:\/[A-Za-z0-9_-]+)?$/);
  return new Promise((resolve, reject) => {
    const req = https(new URL("https://api.mail.tm" + path), {
      method, signal: AbortSignal.timeout(10000),
      headers: { ...(token ? { authorization: "Bearer " + token } : {}), ...(body ? { "content-type": "application/json" } : {}) },
    }, response => {
      let content = "";
      response.setEncoding("utf8");
      response.on("data", chunk => {
        content += chunk;
        if (content.length > 1024 * 1024) req.destroy(new Error("Mailbox response exceeded size limit"));
      });
      response.on("error", reject);
      response.on("end", () => {
        try {
          assert.equal(response.statusCode, status, "Use separate disposable invitee mailbox");
          resolve(content ? JSON.parse(content) : null);
        } catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

async function withEditor(work) {
  const domains = await disposableMail("/domains");
  const domain = domains["hydra:member"].find(row => row.isActive && !row.isPrivate)?.domain;
  assert.match(domain ?? "", /^[a-z0-9][a-z0-9.-]+\.[a-z]+$/i);
  const credentials = { address: `trial-tern-${randomUUID()}@${domain}`, password: randomUUID() + "aA9!" };
  const { id } = await disposableMail("/accounts", { method: "POST", body: credentials, status: 201 });
  const { token } = await disposableMail("/token", { method: "POST", body: credentials });
  try {
    const editor = { email: credentials.address };
    return await work(editor, path => disposableMail(path, { token }));
  } finally {
    await disposableMail("/accounts/" + encodeURIComponent(id), { method: "DELETE", token, status: 204 });
  }
}

function links(message) {
  const html = Array.isArray(message.html) ? message.html : [];
  const content = [message.text ?? "", ...html].join("\n");
  return (content.match(/https:\/\/[^\s<>"']+/g) ?? []).map(value => URL.parse(value.replaceAll("&amp;", "&"))).filter(Boolean);
}

async function waitForLink(read, address, matches) {
  const seen = new Set();
  const deadline = Date.now() + 150000;
  while (Date.now() < deadline) {
    for (const item of (await read("/messages"))["hydra:member"]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const message = await read("/messages/" + encodeURIComponent(item.id));
      if (!message.to.some(recipient => recipient.address.toLowerCase() === address)) continue;
      for (const link of links(message)) {
        const result = matches(link, message);
        if (result) return result;
      }
    }
    await delay(2500);
  }
  assert.fail("The expected origin-scoped message did not arrive");
}

function actionCode(link, entry, mode, invite) {
  const action = URL.parse(link.searchParams.get("link") ?? "") ?? link;
  const next = URL.parse(action.searchParams.get("continueUrl") ?? "") ?? action;
  if (next.origin === origin && next.searchParams.get("entry") === entry
    && (!invite || next.searchParams.get("invite") === invite)
    && action.searchParams.get("mode") === mode) return action.searchParams.get("oobCode");
}

async function emailSignIn(actor, entry, mail, invite, requested = false) {
  if (!requested) await app("send-link", { data: { email: actor.email, entry, ...(invite ? { invite } : {}) } });
  const code = await waitForLink(mail, actor.email, link => actionCode(link, entry, "signIn", invite));
  const identity = await app("sign-in", { actor, data: { email: actor.email, method: "link", code } });
  assert.equal(identity.email, actor.email);
  assert.ok(actor.cookie);
  return identity;
}

assert.equal((await fetch(origin + "/api/ready", { signal: AbortSignal.timeout(10000) })).status, 200, "GET /api/ready");
await app("profile", { status: 401 });
const label = "Fictional Alderline équipe ";
const setup = await app("send-link", {
  data: { email: publisher.email, entry: "setup" }, status: [200, 409],
});
let workspace;
if (setup === 200) {
  await emailSignIn(publisher, "setup", publisherMail, undefined, true);
  ({ workspace } = await app("claim", {
    actor: publisher, data: { name: label + randomUUID().slice(0, 8) }, status: 201,
  }));
} else {
  // Retrying the same disposable deployment must preserve the original claim.
  const profile = await emailSignIn(publisher, "signin", publisherMail);
  const matching = profile.workspaces.filter(item => item.role === "admin" && item.name.startsWith(label));
  assert.equal(matching.length, 1, "Reopen the workspace created by this probe");
  workspace = matching[0].id;
}
await app("claim", { actor: publisher, data: { name: "Duplicate workspace" }, status: 409 });
assert.equal((await app("profile", { actor: publisher })).workspaces.find(item => item.id === workspace)?.role, "admin");

const proof = await withEditor(async (editor, editorMail) => {
  const invitee = { workspace, email: editor.email, role: "editor" };
  const { invitation } = await app("invite", { actor: publisher, data: invitee, status: 201 });
  const invite = await waitForLink(editorMail, editor.email, (link, message) =>
    link.origin === origin && message.subject === "Your Neander Split Testing workspace invitation" && link.searchParams.get("invite"));
  await app("redeem", { actor: publisher, data: { invite }, status: 403 });
  await app("send-link", { data: { email: editor.email, entry: "invite", invite } });
  const recoveryReadyAt = performance.now() + 30_000;
  await emailSignIn(editor, "invite", editorMail, invite, true);
  await app("claim", { actor: editor, data: { name: "Unauthorized workspace" }, status: 403 });
  await app("projects", { actor: editor, query: { workspace }, status: 403 });
  assert.equal((await app("redeem", { actor: editor, data: { invite } })).workspace, workspace);
  await app("redeem", { actor: editor, data: { invite }, status: 403 });
  assert.equal((await app("profile", { actor: editor })).workspaces.find(item => item.id === workspace)?.role, "editor");
  const initialPassword = randomUUID() + "aA9!";
  const recoveredPassword = randomUUID() + "bB9!";
  await app("set-password", { actor: editor, data: { password: initialPassword } });
  // Invitation and recovery sends share the same recipient cooldown.
  await delay(Math.max(0, Math.ceil(recoveryReadyAt - performance.now())));
  await app("send-link", { data: { email: editor.email, entry: "reset" } });
  const reset = await waitForLink(editorMail, editor.email, link => actionCode(link, "reset", "resetPassword"));
  await app("reset-password", { data: { code: reset, password: recoveredPassword } });
  await app("sign-out", { actor: editor, data: {} });
  await app("sign-in", { actor: editor, data: { email: editor.email, password: recoveredPassword } });

  const { project } = await app("create-project", { actor: editor, data: { workspace, name: "Fictional onboarding" }, status: 201 });
  const plan = {
    title: "Fictional onboarding checklist", hypothesis: "A short checklist increases completed projects.",
    unit: "account", control: "control", treatment: "checklist", controlLabel: "Current onboarding", treatmentLabel: "Guided checklist",
    allocation: 70, metric: "project_created", guardrail: "checklist_dismissed", guardrailLimit: 1, minimum: 1000, hours: 168,
  };
  const live = { workspace, project, environment: "live" };
  const draft = await app("save-plan", { actor: editor, data: { ...live, plan }, status: 201 });
  const scope = { ...live, ...draft, reason: "Fictional certification" };
  await app("start", { actor: editor, data: scope, status: 409 });
  await app("submit", { actor: editor, data: scope });
  await app("approve", { actor: editor, data: scope, status: 403 });
  await app("approve", { actor: publisher, data: scope });
  const { run } = await app("start", { actor: editor, data: scope, status: 201 });
  const { credential } = await app("rotate", { actor: publisher, data: live });
  const other = await app("rotate", { actor: publisher, data: { ...live, environment: "staging" } });
  const input = { experiment: draft.experiment, run, subject: "fictional-acct-" + randomUUID() };
  assert.equal((await app("evaluate", { credential: other.credential, data: input })).enabled, false);
  assert.equal((await app("evaluate", { credential, data: { ...input, off: true } })).enabled, false);
  const assigned = await app("evaluate", { data: input, credential });
  assert.equal(assigned.enabled, true);
  assert.equal((await app("evaluate", { data: input, credential })).receipt, assigned.receipt);
  const alternateRun = run.toUpperCase();
  const alternate = await app("evaluate", { credential, data: { ...input, run: alternateRun } });
  assert.equal(alternate.arm, assigned.arm);
  assert.equal(alternate.receipt, assigned.receipt);
  const detail = () => app("detail", { actor: editor, query: { ...live, experiment: draft.experiment, run } });
  assert.deepEqual((await detail()).results.exposed, [0, 0]);
  const event = { ...input, receipt: assigned.receipt };
  await app("event", { credential, data: { ...event, event: "too-early", metric: plan.metric }, status: 409 });
  const exposure = { ...event, event: "exposure", metric: "$exposure" };
  await Promise.all([app("event", { credential, data: exposure }), app("event", { credential, data: exposure })]);
  const alternateExposure = { ...exposure, run: alternateRun, event: "exposure-repeat" };
  assert.equal((await app("event", { credential, data: alternateExposure })).counted, false);
  const conversion = { ...event, run: alternateRun, event: "conversion", metric: plan.metric };
  assert.equal((await app("event", { credential, data: conversion })).counted, true);
  const repeatedConversion = { ...conversion, run, event: "conversion-duplicate" };
  assert.equal((await app("event", { credential, data: repeatedConversion })).counted, false);
  await app("event", { credential, data: { ...event, event: "conversion", metric: plan.guardrail }, status: 409 });
  const running = (await detail()).results;
  assert.equal(running.exposed.reduce((a, b) => a + b), 1);
  assert.equal(running.primary.counts.reduce((a, b) => a + b), 1);
  assert.equal(running.inconclusive, true);
  await app("pause", { actor: editor, data: { ...scope, run } });
  assert.equal((await app("evaluate", { data: input, credential })).enabled, false);
  await app("event", { credential, data: exposure, status: 409 });
  await app("resume", { actor: editor, data: { ...scope, run } });
  const resumed = await app("evaluate", { data: input, credential });
  assert.equal(resumed.arm, assigned.arm);
  assert.notEqual(resumed.receipt, assigned.receipt);
  await app("event", { credential, data: exposure, status: 409 });
  await app("stop", { actor: editor, data: { ...scope, run } });
  await app("decision", { actor: editor, data: { ...scope, run, recommendation: "Retest" } });
  assert.equal((await app("evaluate", { data: input, credential })).enabled, false);
  const saved = await detail();
  assert.equal(saved.run.decision.recommendation, "Retest");
  assert.deepEqual(saved.results.exposed, running.exposed);
  assert.equal(saved.frozen.revision, draft.revision);
  assert.ok(saved.history.some(item => item.action === "Approved" && item.revision === draft.revision));
  const csv = await app("export", { actor: editor, csv: true, data: { ...scope, run } });
  assert.ok(csv.includes(plan.title) && csv.includes("Retest") && !csv.includes(input.subject));
  const afterExport = await detail();
  assert.equal(afterExport.draft.plan.title, plan.title);
  assert.equal(afterExport.draft.revision, draft.revision);
  assert.equal(afterExport.run.state, "stopped");
  assert.deepEqual(afterExport.run.decision, saved.run.decision);
  assert.equal(afterExport.run.decision.cutoff, afterExport.results.cutoff);
  assert.deepEqual(afterExport.results, saved.results);
  assert.ok(afterExport.history.some(item =>
    item.action === "Exported CSV" && item.run === run && item.reason === afterExport.results.cutoff));
  const signedOut = await app("sign-out", { actor: editor, data: {} });
  assert.equal(signedOut.signedIn, false);
  await app("sign-in", { actor: editor, data: { email: editor.email, password: recoveredPassword } });
  // This is a fresh app session. A runtime restart requires separate platform evidence.
  const reopened = await detail();
  assert.deepEqual(reopened, afterExport);
  await app("revoke-member", { actor: publisher, data: { workspace, uid: (await app("profile", { actor: editor })).uid } });
  await app("projects", { actor: editor, query: { workspace }, status: 403 });
  return { project, run, invitation };
});

await writeFile(process.argv[2], JSON.stringify({
  auth: { status: "passed", reference: "Verified managed publisher claimed once; distinct intended invitee redeemed once, recovered password and was revoked." },
  email: { status: "passed", reference: "Received the managed sender invitation for this origin in the intended test inbox and redeemed its link. Invitation " + proof.invitation },
  database: { status: "passed", reference: "Equivalent run UUID representations preserved assignment and receipt, accepted telemetry with that receipt, and counted one exposure and one conversion. The invited editor reopened saved results, decision and audited CSV in a fresh session. Runtime restart was not exercised. Run " + proof.run },
}));
