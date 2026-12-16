import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { freePort, waitReady } from "./test-server.mjs";
import { disposableDatabase } from "./disposable-db.mjs";
import { seed, fixture } from "./seed.mjs";

const gallery = process.argv.includes("--gallery");
const image = gallery ? undefined : process.env.NEANDER_TEMPLATE_IMAGE;
const directory = gallery ? ".neander/screenshots" : "test-results";
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const runtimeName = "trial-tern-" + randomUUID();
const fixtureModule = resolve("tests/identity-fixture.mjs");
const postgres = await disposableDatabase();
let server;
let browser;
let container = false;
const sent = [];
const ses = createServer(async (request, response) => {
  if (request.method !== "POST" || request.url !== "/v2/email/outbound-emails") {
    response.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const chunk of request) body += chunk;
  sent.push(JSON.parse(body));
  response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ MessageId: randomUUID() }));
});
let sesPort;

async function start() {
  const settings = {
    DATABASE_URL: postgres.url, TRIAL_TERN_ORIGIN: origin, PORT: String(port), HOSTNAME: "127.0.0.1",
    NEANDER_AUTH_PROJECT_ID: "local-fixture", NEANDER_AUTH_TENANT_ID: "local-fixture-tenant",
    NEANDER_AUTH_API_KEY: "fictional-key", NEANDER_EMAIL_FROM: "hello@alderline.example",
    AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: "fictional-ses-key", AWS_SECRET_ACCESS_KEY: "fictional-ses-secret",
    AWS_SES_CONFIGURATION_SET: "fictional-invites", AWS_ENDPOINT_URL: `http://127.0.0.1:${sesPort}`,
    NODE_OPTIONS: "--import=" + (image ? "/fixture.mjs" : fixtureModule),
  };
  if (image) {
    execFileSync("docker", ["run", "--detach", "--name", runtimeName, "--network", "host",
      "--mount", `type=bind,src=${fixtureModule},dst=/fixture.mjs,readonly`,
      ...Object.keys(settings).flatMap(name => ["--env", name]), image], {
      env: { ...process.env, ...settings }, stdio: "pipe",
    });
    container = true;
  } else {
    server = spawn(process.execPath, [".next/standalone/server.js"], { env: { ...process.env, ...settings }, stdio: "inherit" });
  }
  await waitReady(origin, () => server ? server.exitCode !== null : false);
}

async function stop() {
  if (container) {
    execFileSync("docker", ["rm", "--force", runtimeName], { stdio: "pipe" });
    container = false;
  }
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, "exit");
    server.kill("SIGTERM");
    await exited;
  }
  server = undefined;
}

try {
  ses.listen(0, "127.0.0.1");
  await once(ses, "listening");
  sesPort = ses.address().port;
  postgres.migrate();
  await seed(postgres.url);
  await start();
  assert.deepEqual(await (await fetch(origin + "/api/health")).json(), { status: "ok" });
  assert.equal((await fetch(origin + "/api/missing")).status, 404);
  assert.equal((await fetch(origin + "/api/ready")).status, 200);

  await mkdir(directory, { recursive: true });
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  async function inspect(name, width, height) {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} at ${width}×${height}`);
    const issues = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    assert.deepEqual(issues.violations.map(issue => ({ id: issue.id, targets: issue.nodes.map(node => node.target) })), [], `${name} at ${width}×${height}`);
    await page.screenshot({ path: `${directory}/${name.toLowerCase()}-${width}x${height}.png`, fullPage: true });
  }
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const base = `/?workspace=${fixture.workspace}&project=${fixture.project}&env=live`;
  await page.goto(origin + base);
  await page.getByRole("button", { name: "Use a password" }).waitFor();
  if (!gallery) {
    await inspect("sign-in", 1440, 900);
    await page.setViewportSize({ width: 375, height: 812 });
    await inspect("sign-in", 375, 812);
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page.getByRole("button", { name: "Use a password" }).click();
  await page.getByLabel("Work email").fill(fixture.email);
  await page.getByLabel("Password", { exact: true }).fill("Fictional only 123!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Experiments", exact: true }).waitFor();
  await page.goto(origin + base);
  await page.getByRole("link", { name: "First project checklist", exact: true }).waitFor();
  assert.equal(await page.title(), "Trial Tern");
  assert.equal((await fetch(new URL(await page.locator('script[src^="/_next/static/"]').first().getAttribute("src"), origin))).status, 200);
  await page.screenshot({ path: directory + "/workspace.png", fullPage: true });
  await page.getByRole("link", { name: "First project checklist", exact: true }).click();
  await page.getByRole("heading", { name: "Primary outcome" }).waitFor();
  assert.equal(await page.getByText("38,000", { exact: true }).count(), 1);
  assert.ok(await page.getByText("2.00 pp", { exact: false }).count());
  await page.screenshot({ path: directory + "/experiment-results.png", fullPage: true });
  const resultsUrl = page.url();
  if (gallery) {
    await page.getByRole("navigation", { name: "Experiment sections" }).getByRole("link", { name: "Plan", exact: true }).click();
    await page.getByRole("heading", { name: "Plan · Revision 1" }).waitFor();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.screenshot({ path: directory + "/cover.png", fullPage: true });
  }
  if (!gallery) {
    for (const [width, height] of [[1440, 900], [820, 900], [375, 812], [1280, 600], [375, 600]]) {
      await page.setViewportSize({ width, height });
      for (const section of ["Plan", "Results", "Integration", "History"]) {
        await page.getByRole("navigation", { name: "Experiment sections" }).getByRole("link", { name: section }).click();
        await page.getByRole("heading", { name: "First project checklist", exact: true }).waitFor();
        await inspect(section, width, height);
      }
      await page.goto(origin + base);
      await page.getByRole("link", { name: "First project checklist", exact: true }).waitFor();
      await inspect("register", width, height);
      await page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Team" }).click();
      await page.getByRole("heading", { name: "Workspace team" }).waitFor();
      await inspect("team", width, height);
      await page.goto(resultsUrl);
      await page.getByRole("heading", { name: "First project checklist", exact: true }).waitFor();
    }
    await page.goto(origin + base);
    await page.getByRole("link", { name: "Shorter onboarding welcome" }).click();
    await page.getByText("Inconclusive", { exact: true }).waitFor();
    await page.getByText("Minimum sample per arm has not been met.").waitFor();

    await page.goto(resultsUrl);
    await page.getByRole("button", { name: "Record decision" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: "Record decision" }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("dialog", { name: "Record decision" }).isVisible(), false);
    assert.equal(await page.getByRole("button", { name: "Record decision" }).evaluate(el => el === document.activeElement), true);

    await page.goto(origin + base.replace("env=live", "env=development"));
    await page.getByRole("link", { name: "New experiment" }).click();
    await page.getByLabel("Experiment name").fill("Fictional sample café — équipe onboarding");
    await page.getByLabel("Hypothesis").fill("A visible checklist helps a fictional team create the first project.");
    await page.getByLabel("Primary conversion event").fill("first_project_created");
    await page.getByRole("button", { name: "Create draft" }).click();
    await page.getByRole("button", { name: "Start run" }).click();
    await page.getByLabel("Reason").fill("Verify the Development browser integration.");
    await page.getByRole("button", { name: "Start experiment" }).click();
    await page.getByRole("navigation", { name: "Experiment sections" }).getByRole("link", { name: "Integration" }).click();
    await page.getByRole("button", { name: "Evaluate variant" }).click();
    await page.getByText("Baseline rendered. Telemetry is off.").waitFor();
    await page.getByRole("checkbox", { name: "Local Off" }).uncheck();
    await page.getByRole("button", { name: "Evaluate variant" }).click();
    await page.getByRole("button", { name: "Confirm rendered exposure" }).click();
    await page.getByText("Exposure accepted.").waitFor();
    await page.getByRole("button", { name: "Create project · record conversion" }).click();
    await page.getByText("Conversion accepted.").waitFor();
    await page.getByRole("navigation", { name: "Experiment sections" }).getByRole("link", { name: "Results" }).click();
    await page.getByRole("heading", { name: "Primary outcome" }).waitFor();
    await page.getByText("Inconclusive", { exact: true }).waitFor();

    await page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Team" }).click();
    await page.getByLabel("Email", { exact: true }).fill("invited@alderline.example");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await page.getByText("Invitation submitted to managed mail.").waitFor();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].FromEmailAddress, "hello@alderline.example");
    assert.equal(sent[0].ConfigurationSetName, "fictional-invites");
    assert.deepEqual(sent[0].Destination.ToAddresses, ["invited@alderline.example"]);
    const invitation = new URL(sent[0].Content.Simple.Body.Text.Data.match(/https?:\/\/[^\s]+/)[0]);
    assert.equal(invitation.origin, origin);
    assert.ok(sent[0].Content.Simple.Body.Html.Data.includes(invitation.href));
    const editor = await browser.newPage({ viewport: { width: 375, height: 812 } });
    try {
      await editor.goto(invitation.href);
      await editor.getByLabel("Work email").fill("invited@alderline.example");
      await editor.getByRole("button", { name: "Email me a link" }).click();
      await editor.getByText("If this email is eligible", { exact: false }).waitFor();
      await editor.goto(origin + "/?entry=invite&oobCode=fictional-invite-verification");
      await editor.getByLabel("Work email").fill("invited@alderline.example");
      await editor.getByRole("button", { name: "Continue with verification" }).click();
      await editor.getByRole("button", { name: "Accept invitation" }).click();
      await editor.getByRole("heading", { name: "Experiments", exact: true }).waitFor();
      const teamState = await (await page.request.get(origin + "/api/trial/team?workspace=" + fixture.workspace)).json();
      assert.equal(teamState.members.find(member => member.email === "invited@alderline.example")?.role, "editor");
    } finally { await editor.close(); }

    await stop();
    await postgres.restart();
    await seed(postgres.url);
    await start();
    await page.goto(resultsUrl);
    await page.getByRole("heading", { name: "Primary outcome" }).waitFor();
    assert.equal(await page.getByText("38,000", { exact: true }).count(), 1);
  }
  assert.deepEqual(errors, []);
  console.log(gallery ? "Captured fictional workspace and results PNGs." : "Built runtime, seeded results, browser layout, axe, keyboard dialog, invitation redemption, sample telemetry, and restart checks passed.");
} finally {
  await browser?.close();
  try { await stop(); }
  finally {
    if (ses.listening) await new Promise(resolve => ses.close(resolve));
    await postgres.close();
  }
}
