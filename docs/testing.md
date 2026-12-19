# Verification

| Check | Coverage |
| --- | --- |
| `pnpm verify` | Types, lint, product and repository tests, and production build |
| `pnpm test` | Disposable PostgreSQL migration, 50,000 repeatable synthetic events, revision approval, access boundaries, sticky allocation, idempotency, result math, controls, CSV and restart |
| `REPOSITORY_PRIVATE=false pnpm test:policy` | License and release policy for this enrolled application |
| `pnpm test:production` | Built server with fictional identity and seeded PostgreSQL, responsive experiment pages, axe, keyboard dialog and reopen after restart |
| `pnpm gallery` | Workspace and outcome captures from the built app |
| `.neander/certify.mjs` | Actual managed auth, invitation inbox delivery, and saved staging experiment workflow |

Local tests do not certify provider delivery, managed Preview or Publish.

The disposable database helper restores its PostgreSQL binary symlinks when installed with lifecycle scripts disabled. The database restart check waits for pooled clients to disconnect before taking the fixture down.

The managed Identity Platform REST sender is in `server/identity.ts`. Sign-in messages use `EMAIL_SIGNIN`; recovery uses `PASSWORD_RESET` with the configured absolute application origin. Provider template presentation is configured by the managed tenant. The application invitation’s matched text and HTML are in `server/mail.ts` and use the provisioned SES sender and configuration set. Activity, review and decision history stay inside the app.

The production suite exercises first-admin setup on a blank database with
fictional identities. It checks the mounted app-pass adapter for Publish and
the mounted owner helper for Preview. Missing or legacy published modes are
rejected without requesting a workload token. Invalid bindings and unverified
identities cannot claim the workspace. A staging owner Publish and republish
separately verify the managed worker and persistence.

Run the gallery after a UI change. Inspect the ordered captures at full width and representative thumbnail scale. Keep contact addresses and fixture names fictional.

The standalone suite restarts the app and disposable database, then verifies
the Editor's draft and stopped result, including the logged export, in a fresh
Editor session. Published database certification compares the stopped result,
decision and export history after a fresh sign-in.
For hosted restart acceptance, record those values
and the running image digest, have the platform restart that same disposable
deployment while retaining its database and tenant, then sign in again and match
the cutoff, counts, decision and export history. Record the platform restart
evidence and the readback together.
