/**
 * Import on the product server. Use a verified environment credential and an
 * opaque, stable ID. Render baseline when disabled. Record exposure only after
 * the client confirms that the evaluated variant was rendered.
 */
export function trialTern({ origin, credential, experiment, run, off = true }) {
  let base;
  try {
    const url = new URL(origin);
    if (url.protocol === "https:" && url.href === url.origin + "/") base = url.origin;
  } catch { /* Incomplete configuration leaves baseline enabled. */ }
  const baseline = { enabled: false, arm: "control", receipt: null };

  async function post(action, subject, data) {
    if (off || !base || !credential || !experiment || !run || !subject) return null;
    try {
      const response = await fetch(`${base}/api/trial/${action}`, {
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

  return {
    async evaluate(subject) { return await post("evaluate", subject) ?? baseline; },
    async exposure(subject, receipt, event) {
      return Boolean(receipt && (await post("event", subject, { receipt, event, metric: "$exposure" }))?.accepted);
    },
    async outcome(subject, receipt, event, metric) {
      return Boolean(receipt && (await post("event", subject, { receipt, event, metric }))?.accepted);
    },
  };
}
