import type { Plan } from "../../server/model";
import type { summarize } from "../../server/results";

export type Workspace = { displayName?: string | null; id: string; name: string; role: "admin" | "editor" | "reviewer" | "viewer" };
export type Project = { id: string; name: string };
export type Profile = { email: string; uid: string; workspaces: Workspace[]; claimed: boolean };
export type Entry = { id: string; revision: number; current_revision: number; current_review: string; title: string; metric: string; review: string; owner: string; owner_email: string; state?: string; run?: string; started?: string };
export type Revision = { experiment: string; revision: number; owner: string; author: string; reviewer: string | null; review: string; plan: Plan };
export type Run = { id: string; environment: string; revision: number; state: string; started: string; stopped: string | null;
  decision?: { recommendation: string; reason: string; exception?: string; actor: string };
  rollout?: { status: string; reason: string; actor: string };
};
export type History = { id: string; run: string | null; actor: string; action: string; environment: string | null; revision: number; reason: string | null; created: string };
export type Detail = { project: string; draft: Revision; frozen: Revision | null; run: Run | null; runs: Run[];
  results: (ReturnType<typeof summarize> & { cutoff: string }) | null; history: History[] };
export type Member = { name?: string | null; uid: string; email: string; role: Workspace["role"]; active: boolean };
type Invitation = { id: string; email: string; role: string; expires: string; used: string | null; revoked: string | null; delivery: string };
export type Team = { members: Member[]; invitations: Invitation[] };

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function request<T>(action: string, options: { query?: Record<string, string>; data?: object; signal?: AbortSignal } = {}): Promise<T> {
  const path = `/api/trial/${action}${options.query ? "?" + new URLSearchParams(options.query) : ""}`;
  const response = await fetch(path, {
    method: options.data ? "POST" : "GET",
    headers: options.data ? { "content-type": "application/json" } : undefined,
    body: options.data ? JSON.stringify(options.data) : undefined,
    cache: "no-store", signal: options.signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new ApiError(response.status, body.error || "Unable to complete that request.");
  }
  if (response.headers.get("content-type")?.includes("text/csv")) return await response.text() as T;
  return response.json();
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : "Try again shortly.";
}

export function entries(form: HTMLFormElement) {
  return Object.fromEntries(new FormData(form));
}

export const envs = { development: "Development", staging: "Staging", live: "Live" };
export type Environment = keyof typeof envs;

export function route(params: Record<string, string | undefined>) {
  const result = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value) result.set(key, value); });
  return result.size ? "/?" + result : "/";
}

export function dateTime(value: string) {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) + " UTC";
}
