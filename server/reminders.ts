import { CreateScheduleCommand, GetScheduleCommand, SchedulerClient, UpdateScheduleCommand } from "@aws-sdk/client-scheduler";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { dateLabel, monthLabel } from "@/lib/close";
import { controller, type Member } from "./auth";
import { allowedRecipient, origin, secret, testRecipients } from "./config";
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
    throw new Problem(503, "Managed reminders need an HTTPS Neander Month-End Close origin and a scheduler binding.");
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

type Selection = Candidate & {
  cursor: string | null;
  first_in_workspace: boolean;
  workspace_count: number;
};

const selectBatch = `with ranked as (
    select c.*,row_number() over (partition by c.workspace_id order by c.due,c.id) as position
    from (${candidate}) c
    where ($1::text[] is null or lower(c.email)=any($1::text[]))
    and not exists (select from reminders r
      where (r.task_id,r.due_on,r.stage,r.recipient_id)=(c.id,c.due::date,c.stage,c.recipient))
  )
  select ranked.*,rotation.workspace_id as cursor,position=1 as first_in_workspace,
    (count(*) filter (where position=1) over ())::int as workspace_count
  from ranked cross join reminder_rotation rotation
  order by position,ranked.workspace_id <= rotation.workspace_id,ranked.workspace_id
  limit 30`;

export async function tick(request: Request) {
  const expected = Buffer.from("Bearer " + schedulerToken());
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new Problem(401, "Invalid scheduled callback.");
  const { rows } = await db().query<Selection>(selectBatch, [testRecipients()]);
  const state = { accepted: 0, uncertain: 0 };
  const stopAt = Date.now() + 17_000;
  let firstRound = 0;
  let lastWorkspace: string | undefined;
  for (const item of rows) {
    if (Date.now() >= stopAt) break;
    if (item.first_in_workspace) {
      firstRound++;
      lastWorkspace = item.workspace_id;
    }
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
          to: item.email, subject: "Neander Month-End Close reminder: " + item.title,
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
  if (lastWorkspace) {
    const first = rows[0];
    // Advance past the workspaces reached before the cutoff. If all got a turn,
    // move the first workspace to the back so it gives up priority next tick.
    const nextCursor = firstRound === first.workspace_count ? first.workspace_id : lastWorkspace;
    await db().query("update reminder_rotation set workspace_id=$1 where workspace_id is not distinct from $2",
      [nextCursor, first.cursor]);
  }
  return state;
}
