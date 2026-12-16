import { createHash } from "node:crypto";
import { z } from "zod";

export const environment = z.enum(["development", "staging", "live"]);
export const id = z.uuid();
export const text = (length: number) => z.string().trim().min(1).max(length);
export const key = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
export const planSchema = z.object({
  title: text(160), hypothesis: text(2000), unit: z.enum(["user", "account"]),
  control: key, treatment: key, controlLabel: text(64), treatmentLabel: text(64),
  allocation: z.number().int().min(1).max(99), metric: key,
  guardrail: key.nullable(), guardrailLimit: z.number().min(0).max(100).nullable(),
  minimum: z.number().int().min(1).max(10000000), hours: z.number().min(0.01).max(8760),
}).refine(p => p.control !== p.treatment && p.metric !== p.guardrail
  && (p.guardrail === null) === (p.guardrailLimit === null), "Set distinct arms and metrics and a limit for the guardrail.");
export type Plan = z.infer<typeof planSchema>;

export class Problem extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function armFor(run: string, subject: string, allocation: number) {
  const digest = createHash("sha256").update(run).update("\0").update(subject).digest();
  return digest.readUInt32BE(0) / 2 ** 32 < allocation / 100 ? 0 : 1;
}
