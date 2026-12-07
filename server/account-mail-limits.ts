import { isIP } from "node:net";
import type { PoolClient } from "pg";

export function resetSource(headers: Headers) {
  // Use the peer appended by managed ingress, ignoring earlier forwarded entries.
  const forwarded = process.env.K_SERVICE && headers.get("x-forwarded-for");
  const peer = forwarded ? forwarded.slice(forwarded.lastIndexOf(",") + 1).trim() : "";
  return isIP(peer) ? peer : "unknown";
}

function charge(client: PoolClient, key: string, limit: number) {
  return client.query(`insert into mail_rate_limits(rate_key) values ($1)
    on conflict(rate_key) do update set
      requested_at=case when mail_rate_limits.requested_at<=now()-interval '1 minute' then now() else mail_rate_limits.requested_at end,
      attempts=case when mail_rate_limits.requested_at<=now()-interval '1 minute' then 1 else mail_rate_limits.attempts+1 end
    where mail_rate_limits.attempts<$2 or mail_rate_limits.requested_at<=now()-interval '1 minute'
    returning rate_key`, [key, limit]);
}

export async function admitAccountMail(client: PoolClient, purpose: "verify" | "reset", recipientKey: string, sourceKey: string) {
  if (purpose === "reset" && !(await charge(client, sourceKey, 10)).rowCount) return false;

  await client.query("savepoint recipient_cooldown");
  const recipient = await client.query(`insert into mail_rate_limits(rate_key) values ($1)
    on conflict(rate_key) do update set requested_at=now()
    where mail_rate_limits.requested_at<now()-interval '2 minutes' returning rate_key`, [recipientKey]);
  if (!recipient.rowCount) return false;

  // Preserve the combined allowance of 30 per minute and reserve a share for each purpose.
  const budget = await charge(client, `account-email-budget:${purpose}`, purpose === "reset" ? 20 : 10);
  if (!budget.rowCount) {
    await client.query("rollback to savepoint recipient_cooldown");
    return false;
  }

  await client.query(`delete from mail_rate_limits where rate_key in (
    select rate_key from mail_rate_limits where requested_at<now()-interval '2 days' for update skip locked
  )`);
  return true;
}
