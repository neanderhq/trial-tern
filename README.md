# Neander AB Testing

Neander AB Testing lets verified users create isolated workspaces for in-product A/B experiments. Existing workspaces remain invitation-only. A growth team can agree on a plan, connect one product interaction, check the result, and record the rollout recommendation.

## Run and verify

Use Node **24.22.3** and pnpm **11.18.0**. Neander AB Testing publishes through the Neander Compose v2 contract with provisioned PostgreSQL, Identity Platform and SES. Store local environment values in ignored files. Use a disposable database for development and testing.

```sh
pnpm install --frozen-lockfile
pnpm verify
pnpm exec playwright install --with-deps chromium
pnpm test:production
pnpm gallery
```

Run `pnpm build` before `pnpm test:production`. The browser check uses a disposable PostgreSQL instance and fictional Identity Platform responses. If `NEANDER_TEMPLATE_IMAGE` is provided, it tests that Docker image. The gallery command builds and starts the standalone server with those fixtures, then writes the declared PNG files to `.neander/screenshots/`.

For local manual work with a managed test environment, export the values in `.env.example`, run `pnpm migrate`, optionally run `pnpm seed`, then `pnpm dev`. The fictional seed adds a separate workspace and 50,000 events. Repeat runs preserve saved records. Seed only a disposable workspace. A first-use check starts with a migrated, blank database.

## Create a separate workspace

Choose **Create an account**, verify your email, then enter a workspace name and password. This creates a separate admin workspace. To join a team, use its invitation. Publisher setup remains separate.

After preparing the standalone build, run `node scripts/verify-production.mjs --signup` with the disposable identity and database fixtures to check this flow.

## Workspace workflow

1. Open the Neander deployment and use **Set up as publisher**. Redeem the managed email link with the same verified address used to publish. The first verified publisher can claim the workspace once.
2. On **Team**, invite an Editor or Reviewer with their work address. The intended invitee opens the link, verifies their email and accepts the invitation. To retry delivery, reissue the invitation in the workspace. A fresh link revokes the earlier one.
3. Create a project and draft the plan. Development and Staging permit instrumentation without a second reviewer. For Live, submit the revision for independent review and start it explicitly after approval. Any edits create a new revision.
4. Use **Integration** to connect a server-side environment key. Run the browser sample in Development to evaluate, confirm rendered exposure, then record a conversion.
5. Use **Results** for exposure counts, conversion rates, lift, the 95% interval, and quality warnings. Review fixed-horizon results after stopping. Record Ship, Hold, or Retest and track external release separately. CSV contains aggregate results and the cutoff.

## Server-side sample

Download `public/integration/trial-tern.mjs` or copy the integration from the selected experiment. Keep the credential on the product server and use an opaque, stable subject ID. Select the currently intended run and supply `off: false` explicitly when ready to evaluate.

```js
import { trialTern } from "./trial-tern.mjs";

const sample = trialTern({
  origin: process.env.TRIAL_TERN_ORIGIN,
  credential: process.env.TRIAL_TERN_ENV_KEY,
  experiment: process.env.TRIAL_TERN_EXPERIMENT_ID,
  run: process.env.TRIAL_TERN_RUN_ID,
  off: process.env.PROJECT_CHECKLIST_EXPERIMENT !== "on",
});

const assignment = await sample.evaluate(opaqueAccountId);
// Render baseline when assignment.enabled is false.
// Otherwise render the variant matching assignment.arm.

// Call on your server after the browser confirms that it rendered the variant.
const exposed = await sample.exposure(opaqueAccountId, assignment.receipt, exposureEventId);

// Call on your server after the declared conversion actually happens.
if (exposed && projectWasCreated) {
  await sample.outcome(opaqueAccountId, assignment.receipt, conversionEventId, "first_project_created");
}
```

Reuse an event ID when retrying the same event. Use a new ID for a separate event. The receiver requires committed exposure before conversion and enforces one counted exposure and one counted outcome per configured metric for each subject. After resume, evaluate again for a fresh receipt. Credential rotation revokes the previous key. Pause and stop fence existing receipts and future evaluations return baseline. A variant previously rendered on a client stays visible until that client updates.

## Managed verification

The isolated certifier `.neander/certify.mjs` uses the staging origin and publisher mailbox supplied by the runner. It uses a second run-scoped mailbox, also supplied by the runner, for the invited Editor, confirms the actual invitation and verification links, recovers the Editor password, and checks saved results, export history and access revocation. Staging provider calls and the runtime certificate run through the hosted workflow.

For manual staging acceptance, have the verified owner publish a fresh project through Neander and record the deployed revision. Run the workspace workflow above with separate synthetic actors. Capture the invitation sent through SES and the provider-managed sign-in and password reset messages. Check both inbox routes, link redemption, expiry and reissue. Inspect desktop/mobile rendering with images off, compare the HTML and plaintext invitation, then restart the app and reopen the saved data. Check the seeded and blank projects separately. Verify preview separately when managed Auth and the publisher identity binding are available before Publish.

Neander AB Testing uses source-owned shadcn/ui New York primitives with a neutral light theme, Lucide icons, and the shared blue primary-action gradient. Selected workspace and experiment destinations use a muted blue background and blue icon. The product’s main job is experiment review and interpretation. It uses a register and results-oriented details rather than a CRM or issue-tracker layout.

Application source is MIT-licensed. Third-party packages and shadcn/ui components retain their respective licenses. See [acceptance and public release](docs/acceptance.md) and [starter provenance](docs/starter-provenance.json).
