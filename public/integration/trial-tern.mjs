const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const environmentKey = /^tt_[A-Za-z0-9_-]{43}$/;
const opaqueId = /^[A-Za-z0-9_-]{1,128}$/;
const planKey = /^[a-z][a-z0-9_-]{0,63}$/;
const receiptKey = /^[a-f0-9]{64}$/;

function matches(pattern, value) {
  return typeof value === "string" && value.trim() === value && pattern.test(value);
}

function enabledAssignment(value) {
  if (value?.enabled !== true || typeof value.treatment !== "boolean"
    || !matches(planKey, value.arm) || !matches(receiptKey, value.receipt)
    || !matches(planKey, value.metric) || !(value.guardrail === null || matches(planKey, value.guardrail))) return null;
  const { enabled, arm, treatment, metric, guardrail, receipt } = value;
  return { enabled, arm, treatment, metric, guardrail, receipt };
}

/**
 * Import on the product server. Use a verified environment credential and an
 * opaque, stable ID. Render baseline when disabled. Record exposure only after
 * the client confirms that the evaluated variant was rendered.
 */
export function trialTern(config) {
  const { origin, credential, experiment, run, off } = config ?? {};
  const url = typeof origin === "string" ? URL.parse(origin) : null;
  const ready = off === false && url?.protocol === "https:" && url.href === url.origin + "/"
    && matches(environmentKey, credential) && matches(uuid, experiment) && matches(uuid, run);

  async function post(action, subject, data) {
    if (!ready || !matches(opaqueId, subject)) return null;
    try {
      const response = await fetch(`${url.origin}/api/trial/${action}`, {
        method: "POST", redirect: "error", cache: "no-store",
        headers: { authorization: `Bearer ${credential}`, "content-type": "application/json" },
        body: JSON.stringify({ experiment, run, subject, ...data }),
        signal: AbortSignal.timeout(1500),
      });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  }

  async function event(subject, receipt, id, metric) {
    return matches(receiptKey, receipt) && matches(opaqueId, id)
      && (await post("event", subject, { receipt, event: id, metric }))?.accepted === true;
  }

  return {
    async evaluate(subject) {
      return enabledAssignment(await post("evaluate", subject)) ?? { enabled: false, arm: "control", receipt: null };
    },
    exposure(subject, receipt, id) { return event(subject, receipt, id, "$exposure"); },
    async outcome(subject, receipt, id, metric) {
      return matches(planKey, metric) && event(subject, receipt, id, metric);
    },
  };
}
