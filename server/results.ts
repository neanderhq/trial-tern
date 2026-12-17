import type { Plan } from "./model.ts";

export type Counts = [number, number];
const z = 1.959963984540054;

function wilson(x: number, n: number) {
  const p = x / n;
  const d = 1 + z * z / n;
  const center = (p + z * z / (2 * n)) / d;
  const radius = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return [center - radius, center + radius];
}

export function comparison(x: Counts, n: Counts) {
  const a = n[0] ? x[0] / n[0] : null;
  const b = n[1] ? x[1] / n[1] : null;
  const rates = [a, b];
  if (a === null || b === null) return { counts: x, rates, delta: null, relative: null, interval: null };
  const [al, au] = wilson(x[0], n[0]);
  const [bl, bu] = wilson(x[1], n[1]);
  const delta = b - a;
  return {
    counts: x, rates, delta, relative: a ? delta / a : null,
    interval: [delta - Math.hypot(au - a, b - bl), delta + Math.hypot(a - al, bu - b)],
  };
}

function erfc(x: number) {
  if (x === 0) return 1;
  const t = 1 / (1 + x / 2);
  return t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 +
    t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 +
    t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
}

export function summarize(plan: Plan, exposed: Counts, converted: Counts, adverse: Counts, runningHours: number) {
  const total = exposed[0] + exposed[1];
  const expected = [total * plan.allocation / 100, total * (100 - plan.allocation) / 100];
  const chiSquare = expected.every(n => n >= 5)
    ? expected.reduce((sum, n, i) => sum + (exposed[i] - n) ** 2 / n, 0) : null;
  const p = chiSquare === null ? null : erfc(Math.sqrt(chiSquare / 2));
  const primary = comparison(converted, exposed);
  const guardrail = plan.guardrail ? comparison(adverse, exposed) : null;
  const threshold = (plan.guardrailLimit ?? 0) / 100;
  const breached = guardrail?.delta != null && guardrail.delta > threshold;
  const guardrailRisk = Boolean(guardrail && (!guardrail.interval || guardrail.interval[1] > threshold));
  const reasons: string[] = [];
  if (exposed.some(count => count < plan.minimum)) reasons.push("Minimum sample per arm has not been met.");
  if (runningHours < plan.hours) reasons.push("Minimum active duration has not been met.");
  if (p === null) reasons.push("Expected arm counts are too low to assess split balance.");
  else if (p < 0.001) reasons.push("Sample ratio mismatch. Investigate assignment and exposure.");
  if (!primary.interval || (primary.interval[0] <= 0 && primary.interval[1] >= 0)) reasons.push("The primary difference is uncertain.");
  return { exposed, runningHours, primary, guardrail, breached, guardrailRisk, chiSquare, p, reasons, inconclusive: reasons.length > 0 };
}
