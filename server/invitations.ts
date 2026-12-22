import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { email } from "./accounts";
import { controller, findMember, type Actor, type Member, type Role } from "./auth";
import { allowedRecipient, origin } from "./config";
import { db, one, transaction } from "./db";
import { Problem } from "./http";
import { sendMail } from "./mail";

export async function team(member: Member) {
  const people = await db().query("select uid,name,role from members where workspace_id=$1 order by name", [member.workspace_id]);
  const invitations = member.role === "controller" ? await db().query(
    `select id,email,role,expires_at,delivery from invites where workspace_id=$1 and used_at is null
     and superseded_at is null and expires_at>now() order by expires_at desc`, [member.workspace_id]) : { rows: [] };
  return { people: people.rows, invitations: invitations.rows };
}

export async function invite(member: Member, value: unknown) {
  controller(member);
  const input = z.object({ email, role: z.enum(["preparer", "reviewer"]) }).parse(value);
  if (!allowedRecipient(input.email)) throw new Problem(400, "Choose an authorized test mailbox.");
  const token = randomBytes(32).toString("base64url");
  const link = new URL("/", origin());
  link.hash = new URLSearchParams({ invite: token }).toString();
  const reservation = await transaction(async client => {
    // The budget statement needs a fresh snapshot after the advisory lock wait.
    await client.query("set transaction isolation level read committed");
    await client.query("select id from workspaces where id=$1 for update", [member.workspace_id]);
    if (await one(client, "select uid from members where workspace_id=$1 and email=$2", [member.workspace_id, input.email])) {
      throw new Problem(409, "This person is already in the workspace.");
    }
    if (await one(client, `select id from invites where workspace_id=$1 and email=$2 and used_at is null
      and superseded_at is null and expires_at>now()`, [member.workspace_id, input.email])) {
      throw new Problem(409, "This address already has an active invitation.");
    }
    // Serialize the shared budget check and reservation across workspaces.
    await client.query("select pg_advisory_xact_lock(71701, 1)");
    // Use a fixed elapsed lifetime so expiry can also recover the reservation time.
    const reserved = await one<{ id: string }>(client, `insert into invites(workspace_id,email,role,token_hash,expires_at)
      select $1::uuid,$2::text,$3::text,$4::bytea,statement_timestamp()+interval '168 hours'
      from (
        select count(*) as deployment_total,
          count(*) filter (where workspace_id=$1) as workspace_total,
          count(*) filter (where email=$2) as destination_total
        from invites where expires_at-interval '168 hours'>statement_timestamp()-interval '1 hour'
      ) as budget
      where deployment_total<60 and workspace_total<30 and destination_total<3 returning id`,
      [member.workspace_id, input.email, input.role, createHash("sha256").update(token).digest()]);
    if (!reserved) throw new Problem(429, "You have sent the hourly invitation limit.");
    return reserved;
  });
  let delivery = "accepted";
  try {
    await sendMail({
      to: input.email, subject: "Join " + member.workspace + " in Neander Month-End Close",
      heading: "You’re invited to " + member.workspace,
      text: `${member.name} invited you to help with month-end close as a ${input.role}. Use this email address to join the workspace.`,
      action: "Join workspace", url: link.href, footer: "This invitation expires in seven days and can be used once.",
    });
  } catch { delivery = "uncertain"; }
  await db().query("update invites set delivery=$2 where id=$1", [reservation.id, delivery]);
  return { delivery };
}

export async function acceptInvite(identity: Actor, value: unknown) {
  const data = z.object({ token: z.string().regex(/^[\w-]{43}$/), name: z.string().trim().min(1).max(80) }).parse(value);
  return transaction(async client => {
    await client.query("select pg_advisory_xact_lock(hashtextextended($1, 71701))", [identity.uid]);
    const item = await one<{ id: string; email: string; workspace_id: string; role: Role; used_at: string | null }>(client,
      `select id,email,workspace_id,role,used_at from invites where token_hash=$1 and superseded_at is null and expires_at>now() for update`,
      [createHash("sha256").update(data.token).digest()]);
    if (!item || item.email !== identity.email) throw new Problem(404, "This invitation is unavailable for your signed-in email.");
    const existing = await findMember(identity.uid, client);
    if (item.used_at) {
      if (existing?.workspace_id === item.workspace_id && existing.role === item.role) return existing;
      throw new Problem(404, "This invitation has already been used.");
    }
    if (existing) throw new Problem(409, "This account already belongs to a workspace.");
    const added = await one(client, `insert into members(uid,workspace_id,email,name,role) values ($1,$2,$3,$4,$5)
      on conflict(workspace_id,email) do nothing returning uid`, [identity.uid, item.workspace_id, identity.email, data.name, item.role]);
    if (!added) throw new Problem(409, "This address already belongs to the workspace.");
    await client.query("update invites set used_at=clock_timestamp() where id=$1", [item.id]);
    return findMember(identity.uid, client);
  });
}

export async function revokeInvite(member: Member, id: string) {
  controller(member);
  const result = await db().query(`update invites set superseded_at=clock_timestamp()
    where workspace_id=$1 and id=$2 and used_at is null and superseded_at is null and expires_at>now() returning id`,
    [member.workspace_id, id]);
  if (!result.rowCount) throw new Problem(404, "This invitation is unavailable.");
  return { revoked: true };
}
