import { CreateScheduleCommand, GetScheduleCommand, SchedulerClient, UpdateScheduleCommand } from "@aws-sdk/client-scheduler";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { dateLabel, monthLabel } from "@/lib/close";
import { controller, type Member } from "./auth";
import { allowedRecipient, origin, recipientAllowlist, secret } from "./config";
import { event } from "./close";
import { db, one, transaction } from "./db";
import { Problem } from "./http";
import { sendMail } from "./mail";

const name = "close-book-due-reminders";
const schedulerToken = () => secret("scheduler").toString("base64url");
let scheduler: SchedulerClient | undefined;

async function reconcileSchedule() {
  const { CLOSE_BOOK_TICK_ARN: arn, AWS_SCHEDULER_GROUP: group, AWS_SCHEDULER_EXECUTION_ROLE_ARN: role } = process.env;
  if (!arn || !group || !role || (!origin().startsWith("https:") && !process.env.CLOSE_BOOK_LOCAL_AUTH_URL)) {
    throw new Problem(503, "Managed reminders need an HTTPS Close Book origin and a scheduler binding.");
  }
  const client = scheduler ??= new SchedulerClient({ maxAttempts: 2 });
  const target = { Arn: arn, RoleArn: role, Input: JSON.stringify({ token: schedulerToken() }),
    RetryPolicy: { MaximumRetryAttempts: 1, MaximumEventAgeInSeconds: 120 } };
  const options = { Name: name, GroupName: group, ScheduleExpression: "rate(5 minutes)", State: "ENABLED" as const,
    FlexibleTimeWindow: { Mode: "OFF" as const }, Target: target };
  const signal = { abortSignal: AbortSignal.timeout(6500) };
  try {
    const existing = await client.send(new GetScheduleCommand({ Name: name, GroupName: group }), signal);
    if (existing.Target?.Arn !== arn || existing.Target?.RoleArn !== role || existing.Target?.Input !== target.Input ||
        existing.State !== "ENABLED" || existing.ScheduleExpression !== options.ScheduleExpression) {
      await client.send(new UpdateScheduleCommand(options), signal);
    }
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "ResourceNotFoundException") throw error;
    try { await client.send(new CreateScheduleCommand(options), signal); }
    catch (cause) {
      if (!(cause instanceof Error) || cause.name !== "ConflictException") throw cause;
      await client.send(new UpdateScheduleCommand(options), signal);
    }
  }
}

export async function setReminders(member: Member, value: unknown) {
  controller(member);
  const { enabled } = z.object({ enabled: z.boolean() }).parse(value);
  if (enabled) await reconcileSchedule();
  await db().query("update workspaces set reminders=$2 where id=$1", [member.workspace_id, enabled]);
  return { enabled };
}

type Candidate = {
  id: string; period_id: string; workspace_id: string; workspace: string; month: string; title: string;
  due: string; recipient: string; email: string; stage: "prepare" | "review";
};

const candidate = `select t.id,t.period_id,t.workspace_id,w.name as workspace,p.month::text,t.title,t.due_on::text as due,
  m.uid as recipient,m.email,case when t.status='review' then 'review' else 'prepare' end as stage
  from tasks t join periods p on p.id=t.period_id join workspaces w on w.id=t.workspace_id
  join members m on m.uid=case when t.status='review' then t.reviewer_id else t.owner_id end
  where w.reminders and p.closed_at is null and t.status<>'signed_off'
  and t.due_on=(now() at time zone 'UTC')::date+1`;
const key = (item: Candidate) => [item.id, item.due, item.stage, item.recipient];
const reserve = `insert into reminders(task_id,due_on,stage,recipient_id,delivery)
  values ($1,$2,$3,$4,'sending') on conflict do nothing returning task_id`;
const update = "update reminders set delivery=$5 where task_id=$1 and due_on=$2 and stage=$3 and recipient_id=$4";

export async function tick(request: Request) {
  const expected = Buffer.from("Bearer " + schedulerToken());
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new Problem(401, "Invalid scheduled callback.");
  // Take one reminder from each workspace per round, starting with those least recently served.
  const { rows } = await db().query<Candidate>(`with served as (
    select t.workspace_id,max(r.created_at) as last_reserved
    from reminders r join tasks t on t.id=r.task_id
    where r.due_on=(now() at time zone 'UTC')::date+1
    group by t.workspace_id
  ) select c.* from (${candidate}) c left join served s on s.workspace_id=c.workspace_id
    where not exists (select 1 from reminders r where (r.task_id,r.due_on,r.stage,r.recipient_id)=(c.id,c.due::date,c.stage,c.recipient))
    and ($1::text[] is null or lower(c.email)=any($1))
    order by row_number() over (partition by c.workspace_id order by c.due,c.id),
      s.last_reserved nulls first,c.due,c.id limit 30`, [recipientAllowlist()]);
  const state = { accepted: 0, uncertain: 0 };
  const stopAt = Date.now() + 17_000;
  for (const item of rows) {
    if (Date.now() >= stopAt) break;
    if (!allowedRecipient(item.email) || !await one(db(), reserve, key(item))) continue;
    const result = await transaction(async client => {
      await client.query("select id from workspaces where id=$1 for share", [item.workspace_id]);
      await client.query("select id from periods where id=$1 for update", [item.period_id]);
      const current = await one<Candidate>(client, `${candidate} and t.id=$1`, [item.id]);
      if (!current || key(current).some((part, index) => part !== key(item)[index])) {
        await client.query("delete from reminders where task_id=$1 and due_on=$2 and stage=$3 and recipient_id=$4", key(item));
        return null;
      }
      const href = new URL("/", origin());
      href.searchParams.set("period", item.period_id);
      href.searchParams.set("task", item.id);
      let result: keyof typeof state = "accepted";
      try {
        await sendMail({
          to: item.email, subject: "Close Book reminder: " + item.title,
          heading: item.stage === "review" ? "Review due tomorrow" : "Preparation due tomorrow",
          text: `${item.title} is due ${dateLabel(item.due)} in ${monthLabel(item.month)} · ${item.workspace}.`,
          action: "Open your task", url: href.href, footer: "You received this reminder because you’re assigned to this close task.",
        });
      } catch { result = "uncertain"; }
      await client.query(update, [...key(item), result]);
      await event(client, item.period_id, item.id, null, result === "accepted" ? "Due reminder sent" : "Due reminder delivery uncertain",
        item.stage === "review" ? "Reviewer" : "Preparer");
      return result;
    });
    if (result) state[result]++;
  }
  return state;
}
