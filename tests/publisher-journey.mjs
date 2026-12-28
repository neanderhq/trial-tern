import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "pg";

const publisher = "avery@alderline.example";
const unrelated = "invited@alderline.example";
const runtime = "https://publisher-runtime.example";
const endpoint = runtime + "/cloud/auth/first-publisher";

export async function verifyPublisher({ origin, database, start, stop, actions, calls, metadataHost, previewHelper }) {
  const declaration = readFileSync(".neander/compose.yaml", "utf8");
  assert.match(declaration, /^    - \{service: web, name: NEANDER_AUTH_FIRST_PUBLISHER_URL, required: false, source: provisioned, provider: IdentityPlatform\}$/m);
  assert.match(declaration, /^    - \{service: web, name: NEANDER_AUTH_CREDENTIAL_MODE, required: false, source: provisioned, provider: IdentityPlatform\}$/m);

  const pool = new Pool({ connectionString: database });
  const settings = {
    NEANDER_AUTH_FIRST_PUBLISHER_URL: endpoint,
    NEANDER_PUBLISHED_RUNTIME_URL: runtime,
    NEANDER_AUTH_CREDENTIAL_MODE: undefined,
    NEANDER_PREVIEW_ACCOUNT_LINK_HELPER: undefined,
    GCE_METADATA_HOST: metadataHost,
    METADATA_SERVER_DETECTION: "assume-present",
    GOOGLE_APPLICATION_CREDENTIALS: "",
    TRIAL_TERN_TEST_PUBLISHER: "available",
    TRIAL_TERN_TEST_UNVERIFIED_EMAIL: undefined,
  };
  const post = (action, data, cookie) => fetch(origin + "/api/trial/" + action, {
    method: "POST", headers: { origin, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(data), signal: AbortSignal.timeout(12000),
  });
  async function signIn(email) {
    const uid = email === publisher ? "fictional-avery" : "fictional-invited-editor";
    const response = await post("sign-in", { method: "link", email, code: "fictional-verification-" + uid });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).email, email);
    return response.headers.getSetCookie()[0].split(";")[0];
  }
  async function run(overrides, adapter, test) {
    calls.length = 0;
    actions.length = 0;
    try {
      await start({ ...settings, ...overrides }, adapter);
      return await test();
    } finally { await stop(); }
  }
  const send = email => post("send-link", { entry: "setup", email });
  const claim = cookie => post("claim", { name: "Fictional publisher test" }, cookie);
  const published = { NEANDER_AUTH_CREDENTIAL_MODE: "app-pass", NEANDER_PREVIEW_ACCOUNT_LINK_HELPER: previewHelper };
  const preview = {
    NEANDER_AUTH_FIRST_PUBLISHER_URL: undefined,
    NEANDER_PUBLISHED_RUNTIME_URL: undefined,
    NEANDER_PREVIEW_ACCOUNT_LINK_HELPER: previewHelper,
  };
  const modes = [
    [{ NEANDER_AUTH_CREDENTIAL_MODE: "unknown" }, false, 503, []],
    [{ NEANDER_AUTH_CREDENTIAL_MODE: "" }, false, 503, []],
    [{ ...published, NEANDER_AUTH_FIRST_PUBLISHER_URL: "https://wrong.example/cloud/auth/first-publisher" }, true, 503, []],
    [{ ...published, NEANDER_AUTH_FIRST_PUBLISHER_URL: "" }, true, 503, []],
    [{ NEANDER_AUTH_CREDENTIAL_MODE: "app-pass", NEANDER_PUBLISHED_RUNTIME_URL: runtime + "/unexpected" }, true, 503, []],
    [{ NEANDER_AUTH_CREDENTIAL_MODE: "app-pass" }, false, 503, []],
    [{ ...published, TRIAL_TERN_TEST_PUBLISHER: "adapter-error" }, true, 503, [{ path: "app-pass" }]],
    [{ NEANDER_AUTH_CREDENTIAL_MODE: "app-pass", TRIAL_TERN_TEST_PUBLISHER: "invalid-response" }, true, 503, [{ path: "app-pass" }]],
    [{ NEANDER_AUTH_CREDENTIAL_MODE: "app-pass", TRIAL_TERN_TEST_PUBLISHER: "unverified" }, true, 409, [{ path: "app-pass" }]],
    [{ ...published, NEANDER_AUTH_CREDENTIAL_MODE: "google-id-token" }, true, 503, []],
    [{ ...published, NEANDER_AUTH_CREDENTIAL_MODE: undefined }, true, 503, []],
    [{ ...preview, NEANDER_PREVIEW_ACCOUNT_LINK_HELPER: undefined }, false, 503, []],
    [{ ...preview, NEANDER_PREVIEW_ACCOUNT_LINK_HELPER: "/missing-preview-helper.cjs" }, false, 503, []],
    [{ ...preview, TRIAL_TERN_TEST_PUBLISHER: "adapter-error" }, true, 503, [{ path: "preview" }]],
    [{ ...preview, TRIAL_TERN_TEST_PUBLISHER: "invalid-response" }, true, 503, [{ path: "preview" }]],
  ];
  try {
    for (const [overrides, adapter, status, requests] of modes) {
      await run(overrides, adapter, async () => {
        assert.equal((await send(publisher)).status, status, JSON.stringify(overrides));
        assert.deepEqual(calls, requests, JSON.stringify(overrides));
        assert.deepEqual(actions, []);
      });
    }
    await run({ ...preview, TRIAL_TERN_TEST_PUBLISHER: "unverified" }, true, async () => {
      assert.equal((await send(publisher)).status, 409);
      assert.equal((await claim(await signIn(publisher))).status, 409);
      assert.deepEqual(calls, [{ path: "preview" }, { path: "preview" }]);
      assert.deepEqual(actions, []);
      assert.equal((await pool.query("select 1 from workspaces where first")).rowCount, 0);
    });
    for (const [overrides, path] of [[published, "app-pass"], [preview, "preview"]]) {
      const ownerSession = await run(overrides, true, async () => {
        assert.equal((await send(unrelated)).status, 200);
        assert.equal(actions.length, 0);
        assert.equal((await send(publisher)).status, 200);
        assert.deepEqual(actions.map(action => action.email), [publisher]);
        assert.equal((await claim(await signIn(unrelated))).status, 403);
        assert.equal((await claim()).status, 401);
        const owner = await signIn(publisher);
        assert.deepEqual((await Promise.all([claim(owner), claim(owner)])).map(response => response.status).sort(), [201, 409]);
        assert.deepEqual(calls, Array.from({ length: 5 }, () => ({ path })));
        const { rows } = await pool.query(
          "select m.email,m.role from workspaces w join members m on m.workspace=w.id where w.first",
        );
        assert.deepEqual(rows, [{ email: publisher, role: "admin" }]);
        return owner;
      });
      // Reset workspace state while retaining the same verified session for the next lookup.
      await pool.query(`delete from members where workspace in (select id from workspaces where first);
        delete from workspaces where first;`);
      await pool.query("delete from identity_link_budgets where recipient=$1", [publisher]);
      await run({ ...overrides, TRIAL_TERN_TEST_UNVERIFIED_EMAIL: publisher }, true, async () => {
        const denied = await claim(ownerSession);
        assert.equal(denied.status, 401, path);
        assert.deepEqual(await denied.json(), { error: "Verify your email and sign in again." });
        assert.deepEqual(calls, []);
        assert.equal((await pool.query("select 1 from workspaces where first")).rowCount, 0);
        assert.equal((await pool.query("select 1 from members where role = 'admin'")).rowCount, 0);
      });
    }

    const workspace = randomUUID();
    await pool.query("insert into workspaces (id, name) values ($1, 'Fictional identity link budget')", [workspace]);
    await pool.query(`insert into members (workspace, uid, email, role)
      values ($1, 'fictional-avery', $2, 'admin'), ($1, 'fictional-invited-editor', $3, 'editor')`,
    [workspace, publisher, unrelated]);
    try {
      await run(published, true, async () => {
        async function requestLink(email, entry) {
          const response = await post("send-link", { email, entry });
          return { status: response.status, body: await response.json() };
        }
        const generic = { status: 200, body: { sent: true } };
        async function concurrentLinks(email, ...entries) {
          const responses = await Promise.all(entries.map((entry, index) =>
            requestLink(index % 2 ? email.toUpperCase() : email, entry)));
          assert.deepEqual(responses, entries.map(() => generic));
        }
        const sentEntries = email => actions.filter(action => action.email === email).map(action =>
          new URL(new URL(action.href).searchParams.get("continueUrl")).searchParams.get("entry"));

        assert.deepEqual(await requestLink("ineligible@alderline.example", "signin"), generic);
        assert.deepEqual(actions, [], "Ineligible recipients receive no link");
        await concurrentLinks(publisher, "signin", "signin");
        assert.deepEqual(sentEntries(publisher), ["signin"], "Sign-in cooldown applies across concurrent requests and address casing");

        // Seed history at realistic intervals so the test need not wait for the cooldown.
        await pool.query(`update identity_link_budgets
          set attempts[1] = statement_timestamp() - interval '31 seconds',
              sign_in_attempts[1] = statement_timestamp() - interval '31 seconds'
          where recipient=$1`, [publisher]);
        await concurrentLinks(publisher, "signin", "signin");
        assert.deepEqual(sentEntries(publisher), ["signin", "signin"], "Sign-in resumes after the cooldown");

        // Clear the cooldown while keeping both reservations inside the rolling hour.
        await pool.query(`update identity_link_budgets
          set attempts = array[statement_timestamp() - interval '62 seconds', statement_timestamp() - interval '31 seconds'],
              sign_in_attempts = array[statement_timestamp() - interval '62 seconds', statement_timestamp() - interval '31 seconds']
          where recipient=$1`, [publisher]);
        assert.deepEqual(await requestLink(publisher, "signin"), generic);
        assert.deepEqual(sentEntries(publisher), ["signin", "signin"], "The rolling sign-in allowance caps delivery after the cooldown");
        await concurrentLinks(publisher, "reset", "reset");
        assert.deepEqual(sentEntries(publisher), ["signin", "signin", "reset"], "Sign-in at capacity leaves a recovery send");

        await concurrentLinks(unrelated, "reset", "reset");
        assert.deepEqual(sentEntries(unrelated), ["reset"], "A separate eligible recipient has an independent budget");
        await pool.query(`update identity_link_budgets
          set attempts[1] = statement_timestamp() - interval '31 seconds',
              recovery_attempts[1] = statement_timestamp() - interval '31 seconds'
          where recipient=$1`, [unrelated]);
        assert.deepEqual(await requestLink(unrelated, "reset"), generic);
        assert.deepEqual(sentEntries(unrelated), ["reset"], "The rolling recovery allowance caps delivery after the cooldown");
        await concurrentLinks(unrelated, "signin", "signin");
        assert.deepEqual(sentEntries(unrelated), ["reset", "signin"], "Recovery at capacity leaves a sign-in send");

        await pool.query(`update identity_link_budgets
          set attempts = array[
                statement_timestamp() - interval '93 seconds', statement_timestamp() - interval '62 seconds',
                statement_timestamp() - interval '31 seconds'
              ],
              sign_in_attempts = array[statement_timestamp() - interval '93 seconds', statement_timestamp() - interval '62 seconds'],
              recovery_attempts = array[statement_timestamp() - interval '31 seconds']
          where recipient=$1`, [publisher]);
        await concurrentLinks(publisher, "signin", "reset", "signin", "reset");
        assert.deepEqual(sentEntries(publisher), ["signin", "signin", "reset"], "The combined ceiling holds under concurrency after both cooldowns");

        await pool.query(`update identity_link_budgets
          set attempts[1] = statement_timestamp() - interval '61 minutes',
              sign_in_attempts[1] = statement_timestamp() - interval '61 minutes'
          where recipient=$1`, [publisher]);
        await concurrentLinks(publisher, "signin", "reset", "signin");
        assert.deepEqual(sentEntries(publisher), ["signin", "signin", "reset", "signin"], "One send becomes available as the oldest reservation expires");

        // A row from before per-flow tracking still counts against the combined ceiling.
        await pool.query("delete from identity_link_budgets where recipient=$1", [publisher]);
        await pool.query(`insert into identity_link_budgets (recipient, attempts) values ($1, array[
          statement_timestamp() - interval '93 seconds', statement_timestamp() - interval '62 seconds',
          statement_timestamp() - interval '31 seconds'
        ])`, [publisher]);
        await concurrentLinks(publisher, "signin", "reset");
        assert.deepEqual(sentEntries(publisher), ["signin", "signin", "reset", "signin"], "Existing reservations count against the combined ceiling");
        await pool.query(`update identity_link_budgets set attempts = array[
          statement_timestamp() - interval '63 minutes', statement_timestamp() - interval '62 minutes',
          statement_timestamp() - interval '61 minutes'
        ] where recipient=$1`, [publisher]);
        await concurrentLinks(publisher, "signin", "reset", "signin", "reset");
        assert.deepEqual(sentEntries(publisher).slice(4).sort(), ["reset", "signin"], "Both flows can reserve concurrently after legacy history expires");
      });
      console.log("Identity link send budget passed: reserved capacity in both directions, rolling ceiling under concurrency, existing reservations, and generic responses.");
    } finally {
      await pool.query("delete from identity_link_budgets where recipient in ($1, $2)", [publisher, unrelated]);
      await pool.query("delete from members where workspace=$1", [workspace]);
      await pool.query("delete from workspaces where id=$1", [workspace]);
    }
  } finally {
    await pool.end();
  }
  actions.length = 0;
  calls.length = 0;
}
