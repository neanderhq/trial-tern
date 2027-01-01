import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { db } from "./db.ts";
import { hash, Problem } from "./model.ts";
import { workspaceScope, readContinuation } from "../lib/continuation.ts";

export const emailSchema = z.email().max(254).transform(email => email.toLowerCase());
export const sessionCookie = "trial_tern_session";

export function origin() {
  const url = URL.parse(process.env.TRIAL_TERN_ORIGIN ?? "");
  if (!url || (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
    || url.username || url.password || url.href !== url.origin + "/") throw new Problem(503, "The application origin is unavailable.");
  return url.origin;
}

function config() {
  const { NEANDER_AUTH_PROJECT_ID: project, NEANDER_AUTH_API_KEY: key, NEANDER_AUTH_TENANT_ID: tenant } = process.env;
  if (!project || !key || !tenant) throw new Problem(503, "Managed sign-in is unavailable.");
  return { project, key, tenant };
}

async function identity(action: string, data: Record<string, unknown>) {
  const { key, tenant } = config();
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${encodeURIComponent(key)}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...data, tenantId: tenant }),
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
  }).catch(() => { throw new Problem(503, "Managed sign-in is temporarily unavailable."); });
  if (response.status === 429) throw new Problem(429, "Wait a moment before trying again.");
  if (response.status >= 500) throw new Problem(503, "Managed sign-in is temporarily unavailable.");
  return { ok: response.ok, value: await response.json() };
}

export type Identity = { uid: string; email: string };
export async function verify(token: string): Promise<Identity> {
  const { project, tenant } = config();
  let claims;
  try {
    claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
  } catch {
    throw new Problem(401, "Sign in again to continue.");
  }
  if (!claims || typeof claims.exp !== "number" || claims.aud !== project || claims.iss !== `https://securetoken.google.com/${project}`
    || claims.firebase?.tenant !== tenant || claims.exp <= Date.now() / 1000) {
    throw new Problem(401, "Sign in again to continue.");
  }
  // The provider validates the signature, expiry and account on every protected call.
  const { ok, value } = await identity("lookup", { idToken: token });
  const user = value?.users?.[0];
  const verifiedEmail = user?.emailVerified === true || user?.emailVerified === "true";
  if (!ok || !verifiedEmail || user.disabled === true || user.disabled === "true" || user.localId !== claims.sub
    || typeof user.email !== "string") throw new Problem(401, "Verify your email and sign in again.");
  return { uid: user.localId, email: user.email.toLowerCase() };
}

export function cookieToken(request: Request) {
  const token = request.headers.get("cookie")?.match(/(?:^|; *)trial_tern_session=([^;]+)/)?.[1];
  if (!token) throw new Problem(401, "Sign in to continue.");
  return token;
}

export function session(response: Response, token = "") {
  response.headers.append("Set-Cookie", `${sessionCookie}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 3600 : 0}${origin().startsWith("https:") ? "; Secure" : ""}`);
  return response;
}

const runtimeRequire = createRequire("/run/secrets/publisher.cjs");

async function requestPublisher(url: URL) {
  if (process.env.NEANDER_AUTH_CREDENTIAL_MODE !== "app-pass") {
    throw new Error("Unsupported publisher credential mode");
  }
  const runtime = URL.parse(process.env.NEANDER_PUBLISHED_RUNTIME_URL ?? "");
  if (runtime?.protocol !== "https:" || runtime.href !== runtime.origin + "/"
    || url.href !== new URL("/cloud/auth/first-publisher", runtime).href) {
    throw new Error("The first-publisher binding does not match the published runtime");
  }
  const adapter = runtimeRequire("./publisher.cjs") as { requestFirstPublisher: () => Promise<Response> };
  return adapter.requestFirstPublisher();
}

export async function publisherEmail() {
  const endpoint = process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
  try {
    if (endpoint === undefined) {
      const helper = process.env.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER;
      if (!helper || !isAbsolute(helper)) {
        throw new Problem(503, "Open this app from a Neander deployment with publisher setup enabled.");
      }
      const adapter = runtimeRequire(helper) as { requestPreviewOwner: () => Promise<string | null> };
      const owner = await adapter.requestPreviewOwner();
      if (owner === null) throw new Problem(409, "Open this preview as the project owner with a verified email.");
      return emailSchema.parse(owner);
    }
    const url = URL.parse(endpoint);
    if (!url) throw new Problem(503, "Open this app from a Neander deployment with publisher setup enabled.");
    const response = await requestPublisher(url);
    if (response.status === 409) throw new Problem(409, "Verify your publisher email in Neander before setting up this workspace.");
    if (!response.ok) throw new Error("Unavailable");
    return emailSchema.parse((await response.json()).email);
  } catch (error) {
    if (error instanceof Problem) throw error;
    throw new Problem(503, "Publisher identity is temporarily unavailable.");
  }
}

async function reserveLinkSend(recipient: string, recovery: boolean) {
  // Setup and invitation verification send sign-in links too.
  const flowAttempts = recovery ? "recovery_attempts" : "sign_in_attempts";
  const flowLimit = recovery ? 1 : 2;
  // Both flows reserve on the same row. The combined history also counts
  // reservations made before per-flow tracking was added. Keep it ordered
  // even when concurrent statements acquire the row in a different order.
  const { rowCount } = await db().query(`
    insert into identity_link_budgets as budget (recipient, attempts, ${flowAttempts})
    values ($1, array[statement_timestamp()], array[statement_timestamp()])
    on conflict (recipient) do update
    set
      attempts = array_append(
        case when cardinality(budget.attempts) = 3 then budget.attempts[2:3] else budget.attempts end,
        greatest(excluded.attempts[1], budget.attempts[cardinality(budget.attempts)])
      ),
      ${flowAttempts} = array_append(
        case when cardinality(budget.${flowAttempts}) = $2 then budget.${flowAttempts}[2:] else budget.${flowAttempts} end,
        excluded.attempts[1]
      )
    where (cardinality(budget.${flowAttempts}) = 0
      or budget.${flowAttempts}[cardinality(budget.${flowAttempts})] <= excluded.attempts[1] - interval '30 seconds')
      and (cardinality(budget.${flowAttempts}) < $2 or budget.${flowAttempts}[1] <= excluded.attempts[1] - interval '1 hour')
      and (cardinality(budget.attempts) < 3 or budget.attempts[1] <= excluded.attempts[1] - interval '1 hour')
  `, [recipient, flowLimit]);
  return rowCount === 1;
}

export async function sendLink(email: string, entry: "signup" | "setup" | "invite" | "signin" | "reset", invite?: string, continuation?: string) {
  if (entry === "setup") {
    if ((await db().query("select 1 from workspaces where first")).rowCount) throw new Problem(409, "The workspace is already set up.");
    if (email !== await publisherEmail()) return { sent: true };
  } else if (entry === "signup") {
    // Use the same neutral response for existing and revoked accounts.
    if ((await db().query("select 1 from members where email=$1", [email])).rowCount) return { sent: true };
  } else if (entry === "invite") {
    if (!(await db().query("select 1 from invitations where digest=$1 and email=$2 and used is null and revoked is null and expires>now()", [invite ? hash(invite) : null, email])).rowCount) return { sent: true };
  } else if (!(await db().query("select 1 from members where email=$1 and active", [email])).rowCount) return { sent: true };

  const appOrigin = origin();
  const scope = readContinuation(continuation ?? "", appOrigin);
  const next = new URL("/", appOrigin);
  if (scope && (entry === "signin" || entry === "reset")) next.search = workspaceScope(scope).toString();
  next.searchParams.set("entry", entry);
  if (entry === "invite" && invite) next.searchParams.set("invite", invite);
  // Reserve before contacting the provider. Failed or ambiguous dispatches
  // also consume budget because the provider may already have sent the link.
  if (!await reserveLinkSend(email, entry === "reset")) return { sent: true };
  const { ok, value } = await identity("sendOobCode", entry === "reset"
    ? { requestType: "PASSWORD_RESET", email, continueUrl: next.href }
    : { requestType: "EMAIL_SIGNIN", email, continueUrl: next.href, canHandleCodeInApp: true });
  if (!ok && !(entry === "reset" && value?.error?.message === "EMAIL_NOT_FOUND")) {
    throw new Problem(503, "Unable to send the managed identity link. Try again shortly.");
  }
  return { sent: true };
}

export async function signIn(email: string, credential: string, byLink: boolean) {
  const { ok, value } = await identity(byLink ? "signInWithEmailLink" : "signInWithPassword", {
    email, ...(byLink ? { oobCode: credential } : { password: credential, returnSecureToken: true }),
  });
  if (!ok || typeof value.idToken !== "string") throw new Problem(401, byLink
    ? "This link is invalid or expired. Request a new link." : "Check your email and password.");
  return { actor: await verify(value.idToken), token: value.idToken as string };
}

export async function updatePassword(code: string, password: string) {
  const { ok } = await identity("resetPassword", { oobCode: code, newPassword: password });
  if (!ok) throw new Problem(400, "The reset link or password is invalid. Request a fresh link and try again.");
  return { updated: true };
}

export async function setPassword(token: string, password: string) {
  await verify(token);
  const { ok, value } = await identity("update", { idToken: token, password, returnSecureToken: true });
  if (!ok || typeof value.idToken !== "string") throw new Problem(400, "Unable to update the password. Sign in again and try a new password.");
  await verify(value.idToken);
  return value.idToken as string;
}
