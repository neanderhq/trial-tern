import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

test("the certificate probe requires an invitee inbox separate from the publisher's", () => {
  const program = fileURLToPath(new URL("../.neander/certify.mjs", import.meta.url));
  for (const guest of [undefined, "Owner@certification.example"]) {
    const result = spawnSync(process.execPath, [program, "certification-fixture.json"], {
      env: {
        NEANDER_CERTIFICATION_ORIGIN: "https://certification.example",
        NEANDER_CERTIFICATION_INBOX: "owner@certification.example",
        NEANDER_CERTIFICATION_MAIL_TOKEN: "owner-reader",
        ...(guest ? { NEANDER_CERTIFICATION_GUEST_INBOX: guest, NEANDER_CERTIFICATION_GUEST_MAIL_TOKEN: "guest-reader" } : {}),
      },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /separate run-scoped invitee inbox/);
  }
});
