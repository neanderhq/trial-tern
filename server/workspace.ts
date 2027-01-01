import { randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { db, transaction } from "./db.ts";
import { type Identity, emailSchema, origin, publisherEmail } from "./identity.ts";
import { deliverInvitation, invitationMessage } from "./mail.ts";
import { hash, id, Problem, text } from "./model.ts";

export const roles = z.enum(["admin", "editor", "reviewer", "viewer"]);
export type Role = z.infer<typeof roles>;
export type Member = Identity & { workspace: string; role: Role };
export type Input = Record<string, unknown>;

export async function membership(client: PoolClient, actor: Identity, workspace: string, allowed?: Role[]) {
  const { rows } = await client.query("select role from members where workspace=$1 and uid=$2 and email=$3 and active for share",
    [workspace, actor.uid, actor.email]);
  const role = rows[0]?.role as Role | undefined;
  if (!role || (allowed && !allowed.includes(role))) throw new Problem(403, "This account doesn’t have access to that action.");
  return { ...actor, workspace, role };
}

export async function updateProfile(actor: Identity, input: Input) {
  const displayName = text(80).parse(input.displayName);
  const result = await db().query(
    "update members set display_name=$1 where workspace=$2 and uid=$3 and email=$4 and active",
    [displayName, id.parse(input.workspace), actor.uid, actor.email]);
  if (!result.rowCount) throw new Problem(403, "This workspace is unavailable.");
  return { displayName };
}

export async function profile(actor: Identity) {
  const { rows } = await db().query(
    "select w.id,w.name,m.role,m.display_name as \"displayName\" from workspaces w join members m on m.workspace=w.id where m.uid=$1 and m.email=$2 and m.active order by w.name",
    [actor.uid, actor.email]);
  const claimed = Boolean((await db().query("select 1 from workspaces where first")).rowCount);
  return { email: actor.email, uid: actor.uid, workspaces: rows, claimed };
}

// A verified newcomer can own one new, empty workspace. Only claim() can
// provision the publisher workspace and only redeem() can join another team.
export async function createWorkspace(actor: Identity, input: Input) {
  const name = text(120).parse(input.name);
  return transaction(async client => {
    await client.query("select pg_advisory_xact_lock(7621842)");
    if ((await client.query("select 1 from members where uid=$1 or email=$2", [actor.uid, actor.email])).rowCount) {
      throw new Problem(409, "This account already belongs to a workspace. Sign in or ask your administrator for access.");
    }
    const workspace = randomUUID();
    await client.query("insert into workspaces (id,name,first) values ($1,$2,false)", [workspace, name]);
    await client.query("insert into members (workspace,uid,email,role,display_name) values ($1,$2,$3,'admin',$4)", [workspace, actor.uid, actor.email, text(80).parse(input.displayName)]);
    return { workspace };
  });
}

export async function claim(actor: Identity, input: Input) {
  const name = text(120).parse(input.name);
  if (actor.email !== await publisherEmail()) throw new Problem(403, "Sign in with the verified email used to publish this app.");
  return transaction(async client => {
    await client.query("select pg_advisory_xact_lock(7621842)");
    if ((await client.query("select 1 from workspaces where first")).rowCount) throw new Problem(409, "The workspace is already set up.");
    const workspace = randomUUID();
    await client.query("insert into workspaces (id,name,first) values ($1,$2,true)", [workspace, name]);
    await client.query("insert into members (workspace,uid,email,role) values ($1,$2,$3,'admin')", [workspace, actor.uid, actor.email]);
    await client.query(`insert into members (workspace,uid,email,role)
      select id,$1,$2,'admin' from workspaces where id='d1000000-0000-4000-8000-000000000001'
      on conflict do nothing`, [actor.uid, actor.email]);
    return { workspace };
  });
}

export async function invite(actor: Identity, input: Input) {
  const workspace = id.parse(input.workspace);
  const email = emailSchema.parse(input.email);
  const role = roles.parse(input.role);
  const token = randomBytes(32).toString("base64url");
  const invitation = randomUUID();
  const name = await transaction(async client => {
    await client.query("select id from workspaces where id=$1 for update", [workspace]);
    await membership(client, actor, workspace, ["admin"]);
    if ((await client.query("select 1 from members where workspace=$1 and email=$2 and active", [workspace, email])).rowCount) {
      throw new Problem(409, "This address already belongs to an active member.");
    }
    await client.query("update invitations set revoked=clock_timestamp() where workspace=$1 and email=$2 and used is null and revoked is null", [workspace, email]);
    await client.query("insert into invitations (id,workspace,email,role,digest,expires) values ($1,$2,$3,$4,$5,clock_timestamp()+interval '48 hours')",
      [invitation, workspace, email, role, hash(token)]);
    return (await client.query("select name from workspaces where id=$1", [workspace])).rows[0].name as string;
  });
  const link = new URL("/", origin());
  link.searchParams.set("invite", token);
  try {
    await deliverInvitation(email, invitationMessage(name, role, link.href));
  } catch (error) {
    await db().query("update invitations set delivery='failed',revoked=coalesce(revoked,clock_timestamp()) where id=$1 and used is null", [invitation]);
    throw error;
  }
  await db().query("update invitations set delivery='sent' where id=$1", [invitation]);
  return { invitation };
}

export async function redeem(actor: Identity, token: string) {
  return transaction(async client => {
    const { rows: [invitation] } = await client.query(
      "select * from invitations where digest=$1 and used is null and revoked is null and expires>clock_timestamp() for update",
      [hash(token)]);
    if (!invitation || invitation.email !== actor.email) throw new Problem(403, "This invitation is invalid, expired or belongs to a different email.");
    const result = await client.query(`insert into members (workspace,uid,email,role) values ($1,$2,$3,$4)
      on conflict (workspace,email) do update set active=true, role=excluded.role
      where not members.active and members.uid=excluded.uid`, [invitation.workspace, actor.uid, actor.email, invitation.role]);
    if (!result.rowCount) throw new Problem(409, "This account already has workspace access or needs an administrator to restore it.");
    await client.query("update invitations set used=clock_timestamp() where id=$1", [invitation.id]);
    return { workspace: invitation.workspace };
  });
}

export async function team(client: PoolClient, member: Member) {
  const { rows: members } = await client.query("select uid,email,role,active,display_name as name from members where workspace=$1 order by email", [member.workspace]);
  if (member.role !== "admin") return { members: members.filter(m => m.active), invitations: [] };
  const { rows: invitations } = await client.query(
    "select id,email,role,expires,used,revoked,delivery from invitations where workspace=$1 order by expires desc", [member.workspace]);
  return { members, invitations };
}

export async function manageTeam(client: PoolClient, member: Member, action: string, input: Input) {
  if (member.role !== "admin") throw new Problem(403, "Only an administrator can manage access.");
  if (action === "revoke-invite") {
    const result = await client.query("update invitations set revoked=clock_timestamp() where workspace=$1 and id=$2 and revoked is null and used is null",
      [member.workspace, id.parse(input.invitation)]);
    if (!result.rowCount) throw new Problem(404, "No pending invitation was found.");
  } else {
    const uid = text(128).parse(input.uid);
    if (uid === member.uid) throw new Problem(400, "Ask another administrator to change your access.");
    if (action === "member-role") {
      const role = roles.parse(input.role);
      const result = await client.query("update members set role=$3 where workspace=$1 and uid=$2 and active", [member.workspace, uid, role]);
      if (!result.rowCount) throw new Problem(404, "Active member not found.");
    } else {
      const result = await client.query("update members set active=false where workspace=$1 and uid=$2 and active", [member.workspace, uid]);
      if (!result.rowCount) throw new Problem(404, "Active member not found.");
    }
  }
  return { saved: true };
}
