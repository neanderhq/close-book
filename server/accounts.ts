import { createHmac } from "node:crypto";
import { z } from "zod";
import { managedAccountCode } from "./account-links";
import { type Actor, findMember } from "./auth";
import { allowedRecipient, origin, secret } from "./config";
import { one, transaction } from "./db";
import { sendMail } from "./mail";

export const email = z.email().max(254).transform(value => value.toLowerCase());
const profile = z.object({ name: z.string().trim().min(1).max(80), workspace: z.string().trim().min(1).max(100) });

export async function createWorkspace(identity: Actor, data: unknown) {
  const input = profile.parse(data);
  return transaction(async client => {
    await client.query("select pg_advisory_xact_lock(hashtextextended($1, 71701))", [identity.uid]);
    const existing = await findMember(identity.uid, client);
    if (existing) return existing;
    const workspace = await one<{ id: string }>(client, "insert into workspaces(name) values ($1) returning id", [input.workspace]);
    await client.query("insert into members(uid,workspace_id,email,name,role) values ($1,$2,$3,$4,'controller')",
      [identity.uid, workspace.id, identity.email, input.name]);
    return findMember(identity.uid, client);
  });
}

export async function accountMail(purpose: "verify" | "reset", recipient: string) {
  if (!allowedRecipient(recipient)) return;
  const key = createHmac("sha256", secret("account-email")).update(purpose + ":" + recipient).digest("hex");
  const admitted = await transaction(async client => {
    const total = await one(client, `insert into mail_rate_limits(rate_key) values ('account-email-budget')
      on conflict(rate_key) do update set
        requested_at=case when mail_rate_limits.requested_at<=now()-interval '1 minute' then now() else mail_rate_limits.requested_at end,
        attempts=case when mail_rate_limits.requested_at<=now()-interval '1 minute' then 1 else mail_rate_limits.attempts+1 end
      where mail_rate_limits.attempts<30 or mail_rate_limits.requested_at<=now()-interval '1 minute'
      returning rate_key`);
    if (!total) return false;
    const limited = await one(client, `insert into mail_rate_limits(rate_key) values ($1)
      on conflict(rate_key) do update set requested_at=now()
      where mail_rate_limits.requested_at<now()-interval '2 minutes' returning rate_key`, [key]);
    await client.query("delete from mail_rate_limits where rate_key<>'account-email-budget' and requested_at<now()-interval '2 days'");
    return Boolean(limited);
  });
  if (!admitted) return;
  const code = await managedAccountCode(purpose, recipient);
  if (!code) return;
  const verify = purpose === "verify";
  const link = new URL("/account-action", origin());
  link.hash = new URLSearchParams({ mode: purpose, code }).toString();
  await sendMail({
    to: recipient, subject: verify ? "Verify your Neander Month-End Close email" : "Reset your Neander Month-End Close password",
    heading: verify ? "Verify your email" : "Reset your password",
    text: verify ? "Confirm your email address to create or join a close workspace." : "Use this link to choose a new password for your Neander Month-End Close account.",
    action: verify ? "Verify email address" : "Choose a new password", url: link.href,
    footer: "This link can be used once. If you did not request it, you can ignore this message.",
  });
}

export async function reset(data: unknown) {
  const input = z.object({ email }).parse(data);
  // The public endpoint has the same outcome for unknown accounts and mail failures.
  await accountMail("reset", input.email).catch(() => undefined);
}
