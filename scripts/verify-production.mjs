import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { freePort, waitReady } from "./test-server.mjs";
import { disposableDatabase } from "./disposable-db.mjs";
import { seed, fixture } from "./seed.mjs";
import { verifyPublisher } from "../tests/publisher-journey.mjs";

const gallery = process.argv.includes("--gallery");
const image = gallery ? undefined : process.env.NEANDER_TEMPLATE_IMAGE;
const directory = gallery ? ".neander/screenshots" : "test-results";
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const runtimeName = "trial-tern-" + randomUUID();
const fixtureModule = resolve("tests/identity-fixture.mjs");
const fixtureAdapter = resolve("tests/publisher-adapter.cjs");
const previewHelper = image ? "/fixture-preview.cjs" : fixtureAdapter;
const postgres = await disposableDatabase();
let server;
let browser;
let container = false;
const sent = [];
const identityActions = [];
const publisherCalls = [];
const ses = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (request.method === "GET" && url.pathname === "/computeMetadata/v1/instance/service-accounts/default/identity"
    && request.headers["metadata-flavor"] === "Google") {
    publisherCalls.push({ path: "metadata", audience: url.searchParams.get("audience") });
    response.writeHead(403, { "Metadata-Flavor": "Google" }).end();
    return;
  }
  if (request.method !== "POST" || !["/v2/email/outbound-emails", "/identity-action", "/publisher-path"].includes(url.pathname)) {
    response.writeHead(404).end();
    return;
  }
  let body = "";
  for await (const chunk of request) body += chunk;
  if (url.pathname === "/identity-action" || url.pathname === "/publisher-path") {
    (url.pathname === "/identity-action" ? identityActions : publisherCalls).push(JSON.parse(body));
    response.writeHead(204).end();
    return;
  }
  sent.push(JSON.parse(body));
  response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ MessageId: randomUUID() }));
});
let sesPort;

async function start(overrides = {}, withAdapter = false) {
  const settings = {
    DATABASE_URL: postgres.url, TRIAL_TERN_ORIGIN: origin, PORT: String(port), HOSTNAME: "127.0.0.1",
    NEANDER_AUTH_PROJECT_ID: "local-fixture", NEANDER_AUTH_TENANT_ID: "local-fixture-tenant",
    NEANDER_AUTH_API_KEY: "fictional-key", NEANDER_EMAIL_FROM: "hello@alderline.example",
    AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: "fictional-ses-key", AWS_SECRET_ACCESS_KEY: "fictional-ses-secret",
    AWS_SES_CONFIGURATION_SET: "fictional-invites", AWS_ENDPOINT_URL: `http://127.0.0.1:${sesPort}`,
    NODE_OPTIONS: "--import=" + (image ? "/fixture.mjs" : fixtureModule),
    ...overrides,
  };
  if (image) {
    execFileSync("docker", ["run", "--detach", "--name", runtimeName, "--network", "host",
      "--mount", `type=bind,src=${fixtureModule},dst=/fixture.mjs,readonly`,
      ...(withAdapter ? [
        "--mount", `type=bind,src=${fixtureAdapter},dst=/run/secrets/publisher.cjs,readonly`,
        "--mount", `type=bind,src=${fixtureAdapter},dst=${previewHelper},readonly`,
      ] : []),
      ...Object.keys(settings).filter(name => settings[name] !== undefined).flatMap(name => ["--env", name]), image], {
      env: { ...process.env, ...settings }, stdio: "pipe",
    });
    container = true;
  } else {
    server = spawn(process.execPath, [".next/standalone/server.js"], {
      env: { ...process.env, ...settings, TRIAL_TERN_TEST_ADAPTER_PATH: withAdapter ? fixtureAdapter : undefined },
      stdio: "inherit",
    });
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
  if (!gallery && !process.argv.includes("--signup")) {
    await verifyPublisher({
      origin, database: postgres.url, start, stop, actions: identityActions, calls: publisherCalls,
      metadataHost: `127.0.0.1:${sesPort}`, previewHelper,
    });
  }
  await seed(postgres.url);
  await start();
  assert.deepEqual(await (await fetch(origin + "/api/health")).json(), { status: "ok" });
  assert.equal((await fetch(origin + "/api/missing")).status, 404);
  assert.equal((await fetch(origin + "/api/ready")).status, 200);

  await mkdir(directory, { recursive: true });
  browser = await chromium.launch();
  if (process.argv.includes("--signup")) {
    const { signupJourney } = await import("../tests/signup-journey.mjs");
    await signupJourney({browser, origin, identityActions, sent, fixture, directory});
  } else {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  async function inspect(name, width, height) {
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(scrollWidth <= width, `${name} at ${width}×${height} has document width ${scrollWidth}`);
    const issues = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    assert.deepEqual(issues.violations.map(issue => ({ id: issue.id, targets: issue.nodes.map(node => node.target) })), [], `${name} at ${width}×${height}`);
    await page.screenshot({ path: `${directory}/${name.toLowerCase()}-${width}x${height}.png`, fullPage: true });
  }
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const base = `/?workspace=${fixture.workspace}&project=${fixture.project}&env=live`;
  const deepLink = origin + base + "&experiment=d1000000-0000-4000-8000-000000000100&view=results&run=d1000000-0000-4000-8000-000000000200";
  async function passwordSignIn(target) {
    await target.getByRole("button", { name: "Use a password" }).click();
    await target.getByLabel("Work email").fill(fixture.email);
    await target.getByLabel("Password", { exact: true }).fill("Fictional only 123!");
    await target.getByRole("button", { name: "Sign in", exact: true }).click();
  }
  async function requestVerification(target, email) {
    const before = identityActions.length;
    await target.getByLabel("Work email").fill(email);
    await target.getByRole("button", { name: "Email me a link" }).click();
    await target.getByText("If this email is eligible", { exact: false }).waitFor();
    assert.equal(identityActions.length, before + 1);
    assert.equal(identityActions.at(-1).email, email);
    return identityActions.at(-1).href;
  }
  async function verifyIdentity(target, email) {
    await target.getByLabel("Work email").fill(email);
    await target.getByRole("button", { name: "Continue with verification" }).click();
  }
  await page.goto(deepLink);
  await page.getByRole("button", { name: "Use a password" }).waitFor();
  if (!gallery) {
    await inspect("sign-in", 1440, 900);
    await page.setViewportSize({ width: 375, height: 812 });
    await inspect("sign-in", 375, 812);
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await passwordSignIn(page);
  await page.getByRole("heading", { name: "Primary outcome" }).waitFor();
  assert.equal(page.url(), deepLink);
  await page.goto(origin + base);
  await page.getByRole("link", { name: "First project checklist", exact: true }).waitFor();
  await expect(page).toHaveTitle("Experiments · Trial Tern");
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
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export CSV" }).click(),
    ]);
    assert.equal(download.suggestedFilename(), "trial-tern-results.csv");
    await expect(page.getByText("Results exported.", { exact: true })).toBeVisible();

    const guest = await browser.newContext();
    try {
      const signedOut = await guest.newPage();
      await signedOut.goto(deepLink);
      const action = await requestVerification(signedOut, fixture.email);
      const callback = await guest.newPage();
      await callback.goto(action);
      await verifyIdentity(callback, fixture.email);
      await callback.getByRole("heading", { name: "Primary outcome" }).waitFor();
      assert.equal(callback.url(), deepLink);

      await guest.clearCookies();
      const denied = deepLink.replace(fixture.workspace, fixture.isolated);
      await signedOut.goto(denied);
      await passwordSignIn(signedOut);
      await signedOut.getByRole("heading", { name: "Workspace unavailable" }).waitFor();
      assert.equal(signedOut.url(), denied);
    } finally { await guest.close(); }

    async function activeDestination(nav, name) {
      const workspace = nav === workspaceNav;
      const phone = workspace && await menu.isVisible();
      if (phone) await menu.click();
      const active = nav.getByRole("link", { name, exact: true });
      await expect(active).toHaveAttribute("aria-current", "page");
      const highlight = workspace ? page.locator("[data-app-sidebar]:visible > [data-slide-mark]") : active;
      await expect(highlight).toHaveCSS("background-color", "rgb(239, 246, 255)");
      if (workspace) {
        await expect.poll(async () => {
          const box = await active.boundingBox();
          const mark = await highlight.boundingBox();
          return box && mark && Math.abs(box.y - mark.y) < 2 && Math.abs(box.height - mark.height) < 2;
        }).toBe(true);
      }
      await expect(active).toHaveCSS("font-weight", workspace ? "500" : "600");
      await expect(active.locator("svg")).toHaveCSS("color", workspace ? "rgb(23, 23, 23)" : "rgb(29, 78, 216)");
      assert.equal(await nav.locator('[aria-current="page"]').count(), 1);
      if (phone) {
        await page.keyboard.press("Escape");
        await expect(nav).toBeHidden();
      }
    }
    const menu = page.getByRole("button", { name: "Open menu" });
    const workspaceNav = page.getByRole("navigation", { name: "Main navigation" });
    const experimentNav = page.getByRole("navigation", { name: "Experiment sections" });
    for (const [width, height] of [[375, 812], [1440, 900], [820, 900], [1280, 600], [375, 600]]) {
      await page.setViewportSize({ width, height });
      for (const section of ["Plan", "Results", "Integration", "History"]) {
        await page.getByRole("navigation", { name: "Experiment sections" }).getByRole("link", { name: section }).click();
        await page.getByRole("heading", { name: "First project checklist", exact: true }).waitFor();
        await activeDestination(workspaceNav, "Experiments");
        await activeDestination(experimentNav, section);
        if (section === "Results") {
          await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCSS("background-image", "none");
          await expect(experimentNav.getByRole("link", { name: "Plan", exact: true }).locator("svg"))
            .not.toHaveCSS("color", "rgb(29, 78, 216)");
        }
        await inspect(section, width, height);
      }
      await page.goto(origin + base);
      await page.getByRole("link", { name: "First project checklist", exact: true }).waitFor();
      await page.mouse.move(0, 0);
      await expect(page.getByRole("link", { name: "New experiment" })).toHaveCSS("background-color", "rgb(37, 99, 235)");
      await inspect("register", width, height);
      if (await menu.isVisible()) await menu.click();
      await workspaceNav.getByRole("link", { name: "Team" }).click();
      await page.getByRole("heading", { name: "Workspace team" }).waitFor();
      await activeDestination(workspaceNav, "Team");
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

    const stoppedRunUrl = page.url();
    const stopButton = page.getByRole("button", { name: "Stop run" });
    await stopButton.focus();
    await page.keyboard.press("Enter");
    const stopDialog = page.getByRole("dialog", { name: "Stop run" });
    await stopDialog.getByLabel("Reason").fill("End this fictional instrumentation run.");
    await page.keyboard.press("Tab");
    await expect(stopDialog.getByRole("button", { name: "Stop permanently" })).toBeFocused();
    await page.keyboard.press("Enter");
    const decisionHeading = page.getByRole("heading", { name: "Decision and rollout" });
    await expect(decisionHeading).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Record decision" })).toBeFocused();
    await page.screenshot({ path: directory + "/stopped-keyboard.png", fullPage: true });
    await page.getByRole("button", { name: "Record decision" }).click();
    const decisionDialog = page.getByRole("dialog", { name: "Record decision" });
    await decisionDialog.getByLabel("Recommendation").selectOption("Retest");
    await decisionDialog.getByLabel("Reason").fill("Collect a larger fictional sample.");
    await decisionDialog.getByRole("button", { name: "Save recommendation" }).click();
    await expect(page.getByText("Retest · Collect a larger fictional sample.")).toBeVisible();
    await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export CSV" }).click()]);
    await expect(page.getByText("Results exported.", { exact: true })).toBeVisible();

    async function readExperiment(target, address) {
      const { searchParams } = new URL(address);
      searchParams.set("environment", searchParams.get("env"));
      const response = await target.request.get(origin + "/api/trial/detail?" + searchParams);
      assert.equal(response.status(), 200);
      return response.json();
    }
    const savedRun = await readExperiment(page, stoppedRunUrl);
    assert.equal(savedRun.run.state, "stopped");
    assert.equal(savedRun.run.decision.recommendation, "Retest");
    assert.equal(savedRun.run.decision.cutoff, savedRun.results.cutoff);
    assert.equal(savedRun.results.exposed.reduce((total, count) => total + count, 0), 1);
    assert.equal(savedRun.results.primary.counts.reduce((total, count) => total + count, 0), 1);
    assert.ok(savedRun.history.some(event =>
      event.action === "Exported CSV" && event.run === savedRun.run.id && event.reason === savedRun.results.cutoff));

    if (await menu.isVisible()) await menu.click();
    await workspaceNav.getByRole("link", { name: "Team" }).click();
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
    const token = invitation.searchParams.get("invite");
    assert.ok(token);
    const redeem = target => target.request.post(origin + "/api/trial/redeem", {
      data: { invite: token }, headers: { origin },
    });
    assert.equal((await redeem(page)).status(), 403);
    const editor = await browser.newContext({ viewport: { width: 375, height: 812 } });
    let editorDraftUrl;
    let savedDraft;
    let editorLinkReadyAt;
    try {
      const entry = await editor.newPage();
      await entry.goto(invitation.href);
      const action = await requestVerification(entry, "invited@alderline.example");
      editorLinkReadyAt = performance.now() + 30_000;
      assert.equal(new URL(new URL(action).searchParams.get("continueUrl")).searchParams.get("invite"), token);
      const callback = await editor.newPage();
      await callback.goto(action);
      await verifyIdentity(callback, "invited@alderline.example");
      await callback.getByRole("button", { name: "Accept invitation" }).click();
      await callback.getByRole("heading", { name: "Experiments", exact: true }).waitFor();
      assert.equal((await redeem(callback)).status(), 403);
      const teamState = await (await page.request.get(origin + "/api/trial/team?workspace=" + fixture.workspace)).json();
      assert.equal(teamState.members.find(member => member.email === "invited@alderline.example")?.role, "editor");
      await callback.getByRole("link", { name: "New experiment" }).click();
      await callback.getByLabel("Experiment name").fill("Invited editor’s fictional draft");
      await callback.getByLabel("Hypothesis").fill("A shorter checklist helps a fictional team.");
      await callback.getByLabel("Primary conversion event").fill("project_created");
      await callback.getByRole("button", { name: "Create draft" }).click();
      const draft = callback.getByRole("heading", { name: "Invited editor’s fictional draft" });
      await draft.waitFor();
      await callback.reload();
      await draft.waitFor();
      await expect(callback.getByRole("paragraph").filter({ hasText: /^A shorter checklist helps a fictional team\.$/ })).toBeVisible();
      editorDraftUrl = callback.url();
      savedDraft = await readExperiment(callback, editorDraftUrl);
      assert.equal(savedDraft.run, null);
    } finally { await editor.close(); }

    await stop();
    await postgres.restart();
    await seed(postgres.url);
    await start();
    const reopenedEditor = await browser.newContext();
    try {
      const signedOut = await reopenedEditor.newPage();
      await signedOut.goto(editorDraftUrl);
      await delay(Math.max(0, Math.ceil(editorLinkReadyAt - performance.now())));
      const action = await requestVerification(signedOut, "invited@alderline.example");
      const callback = await reopenedEditor.newPage();
      await callback.goto(action);
      await verifyIdentity(callback, "invited@alderline.example");
      await callback.getByRole("heading", { name: "Invited editor’s fictional draft" }).waitFor();
      assert.equal(callback.url(), editorDraftUrl);
      assert.deepEqual(await readExperiment(callback, editorDraftUrl), savedDraft);

      const reopenedRun = await readExperiment(callback, stoppedRunUrl);
      assert.deepEqual(reopenedRun, savedRun);
    } finally { await reopenedEditor.close(); }
    await page.goto(stoppedRunUrl);
    await page.getByRole("heading", { name: "Decision and rollout" }).waitFor();
    const outcome = page.getByRole("region", { name: "Primary outcome by variant" });
    await expect(outcome.getByRole("cell", { name: "100.00%" })).toHaveCount(1);
    await page.goto(resultsUrl);
    await page.getByRole("heading", { name: "Primary outcome" }).waitFor();
    assert.equal(await page.getByText("38,000", { exact: true }).count(), 1);
  }
  assert.deepEqual(errors, []);
  console.log(gallery ? "Captured fictional workspace and results PNGs." : "Built runtime, seeded results, browser layout, axe, keyboard dialog, invitation redemption, sample telemetry, and restart checks passed.");
  }
} finally {
  await browser?.close();
  try { await stop(); }
  finally {
    if (ses.listening) await new Promise(resolve => ses.close(resolve));
    await postgres.close();
  }
}
