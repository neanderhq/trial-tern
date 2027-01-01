import { z } from "zod";
import { invitationPattern } from "../../../../lib/continuation.ts";
import { transaction } from "../../../../server/db.ts";
import { claim, createWorkspace, invite, manageTeam, membership, profile, updateProfile, redeem, team, type Input } from "../../../../server/workspace.ts";
import { cookieToken, emailSchema, origin, sendLink, session, setPassword, signIn, updatePassword, verify } from "../../../../server/identity.ts";
import { createProject, detail, exportRun, projects, register, reviewPlan, rotate, runAction, savePlan, start } from "../../../../server/experiment.ts";
import { baseline, evaluate, ingest, runtimeScope, sampleScope } from "../../../../server/runtime.ts";
import { id, Problem, text } from "../../../../server/model.ts";

export const dynamic = "force-dynamic";
const inputSchema = z.record(z.string(), z.unknown());
const password = z.string().min(12).max(128);
const token = z.string().regex(invitationPattern);
type Parameters = { params: Promise<{ action: string }> };
const reads = new Set(["profile", "projects", "register", "detail", "team"]);
const cache = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: cache });
}

async function parse(request: Request): Promise<Input> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new Problem(415, "Use JSON for this request.");
  const stream = request.body?.getReader();
  if (!stream) throw new Problem(400, "A request body is required.");
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  while (true) {
    const read = await stream.read();
    if (read.done) break;
    size += read.value.byteLength;
    if (size > 16384) {
      await stream.cancel();
      throw new Problem(413, "This request is too large.");
    }
    body += decoder.decode(read.value, { stream: true });
  }
  try { return inputSchema.parse(JSON.parse(body + decoder.decode())); }
  catch { throw new Problem(400, "Enter a valid JSON object."); }
}

async function dispatch(request: Request, action: string) {
  const read = request.method === "GET";
  if (read !== reads.has(action)) throw new Problem(405, "Use the supported method for this action.");
  const external = action === "evaluate" || action === "event";
  if (!read && !external && request.headers.get("origin") !== origin()) throw new Problem(403, "Submit this action from Neander AB Testing.");
  const input = read ? Object.fromEntries(new URL(request.url).searchParams) : await parse(request);
  if (external) {
    return transaction(async client => {
      const scope = await runtimeScope(client, request);
      return json(action === "evaluate" ? await evaluate(client, scope, input) : await ingest(client, scope, input));
    });
  }

  if (action === "send-link") {
    const email = emailSchema.parse(input.email);
    const entry = z.enum(["signup", "setup", "invite", "signin", "reset"]).parse(input.entry);
    const continuation = z.string().max(2048).optional().parse(input.continueUrl);
    return json(await sendLink(email, entry, entry === "invite" ? token.parse(input.invite) : undefined, continuation));
  }
  if (action === "sign-in") {
    const byLink = input.method === "link";
    const email = emailSchema.parse(input.email);
    const credential = byLink ? text(2048).parse(input.code) : z.string().min(1).max(128).parse(input.password);
    const signed = await signIn(email, credential, byLink);
    if (signed.actor.email !== email) throw new Problem(401, "Sign in with the address that received the link.");
    return session(json(await profile(signed.actor)), signed.token);
  }
  if (action === "reset-password") return json(await updatePassword(text(2048).parse(input.code), password.parse(input.password)));
  if (action === "sign-out") return session(json({ signedIn: false }));

  const sessionToken = cookieToken(request);
  const actor = await verify(sessionToken);
  if ((action === "create-workspace" || action === "set-password") && input.email !== undefined && actor.email !== input.email) {
    throw new Problem(409, "Your account changed. Please sign in again.");
  }
  switch (action) {
    case "set-password": return session(json({ updated: true }), await setPassword(sessionToken, password.parse(input.password)));
    case "update-profile": return json(await updateProfile(actor, input));
    case "profile": return json(await profile(actor));
    case "create-workspace": return json(await createWorkspace(actor, input), 201);
    case "claim": return json(await claim(actor, input), 201);
    case "invite": return json(await invite(actor, input), 201);
    case "redeem": return json(await redeem(actor, token.parse(input.invite)));
  }

  return transaction(async client => {
    const workspace = id.parse(input.workspace);
    if (["member-role", "revoke-member"].includes(action)) {
      await client.query("select id from workspaces where id=$1 for update", [workspace]);
    }
    const member = await membership(client, actor, workspace);
    switch (action) {
      case "projects": return json(await projects(client, member));
      case "register": return json(await register(client, member, input));
      case "detail": return json(await detail(client, member, input));
      case "team": return json(await team(client, member));
      case "create-project": return json(await createProject(client, member, input), 201);
      case "save-plan": return json(await savePlan(client, member, input), 201);
      case "submit": case "approve": case "request-changes":
        return json(await reviewPlan(client, member, action, input));
      case "start": return json(await start(client, member, input), 201);
      case "pause": case "resume": case "stop": case "decision": case "rollout":
        return json(await runAction(client, member, action, input));
      case "revoke-invite": case "revoke-member": case "member-role":
        return json(await manageTeam(client, member, action, input));
      case "rotate": return json(await rotate(client, member, input));
      case "sample-evaluate": case "sample-event": {
        const scope = await sampleScope(client, member, input);
        return json(action === "sample-evaluate" ? await evaluate(client, scope, input) : await ingest(client, scope, input));
      }
      case "export": {
        const csv = await exportRun(client, member, input);
        return new Response(csv, { headers: { ...cache, "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="trial-tern-results.csv"' } });
      }
      default: throw new Problem(404, "This action does not exist.");
    }
  });
}

async function handle(request: Request, params: Parameters) {
  const { action } = await params.params;
  try {
    return await dispatch(request, action);
  } catch (error) {
    if (action === "evaluate") return json(baseline);
    if (error instanceof Problem) return json({ error: error.message }, error.status);
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      const field = issue.path.join(" · ");
      return json({ error: field ? `${field}: ${issue.message}` : issue.message }, 400);
    }
    console.error("Neander AB Testing request failed", action, error instanceof Error ? error.name : "unknown");
    return json({ error: "Neander AB Testing is temporarily unavailable. Try again shortly." }, 503);
  }
}

export const GET = handle;
export const POST = handle;
