import type { PoolClient } from "pg";
import { z } from "zod";
import { areas, recurring, type AssignmentPerson, type Event, type Evidence, type Period, type Person, type Task, type TaskDetail } from "@/lib/close";
import { controller, type Member } from "./auth";
import { db, one, transaction } from "./db";
import { Problem } from "./http";

export const uuid = z.uuid();
const month = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month between 2000 and 2099.");
const day = z.iso.date().refine(value => /^20\d\d-/.test(value), "Choose a date between 2000 and 2099.");
const note = z.string().trim().min(1).max(1000);
const option = z.string().min(1).max(128).nullable();
const assignment = { due: day, owner: option, reviewer: option };
const taskInput = z.object({
  title: z.string().trim().min(1).max(160), description: z.string().trim().max(1500),
  area: z.enum(areas), ...assignment,
});

const allowed = "(($3='controller') or t.owner_id=$4 or t.reviewer_id=$4)";
const locked = "This close period is already closed.";
const noTask = "This task is unavailable.";
const submitted = "Submitted for review";
// The submission activity is inserted in the same locked transaction as the status change.
const submissionId = `case when t.status='review' then (select a.id::text from activity a
  where a.task_id=t.id and a.action='${submitted}' order by a.id desc limit 1) end as submission_id`;
const taskFields = `t.id,t.period_id,t.title,t.description,t.area,t.due_on::text,t.status,t.blocker,t.owner_id,t.reviewer_id,
  t.signed_at,s.name as signed_by,t.updated_at,o.name as owner,r.name as reviewer,${submissionId}`;
const peopleJoins = `left join members o on o.uid=t.owner_id left join members r on r.uid=t.reviewer_id
  left join members s on s.uid=t.signed_by`;
const periodFields = `p.id,p.month::text,p.closed_at, count(t.id)::int as total,
  count(*) filter(where t.status='signed_off')::int as signed, count(*) filter(where t.blocker is not null)::int as blocked,
  count(*) filter(where t.status='review')::int as review`;

export function event(client: PoolClient, period: string, task: string | null, actor: Person | null, action: string, detail?: string) {
  return client.query(`insert into activity(period_id,task_id,actor_id,actor_name,action,detail) values ($1,$2,$3,$4,$5,$6)`,
    [period, task, actor?.uid ?? null, actor?.name ?? "Close Book", action, detail ?? null]);
}

export async function dashboard(member: Member) {
  const periods = await db().query<Period>(`select ${periodFields} from periods p
    left join tasks t on t.period_id=p.id and ($2='controller' or t.owner_id=$3 or t.reviewer_id=$3)
    where p.workspace_id=$1 group by p.id order by p.month desc`, [member.workspace_id, member.role, member.uid]);
  const people = member.role === "controller" ? await db().query<AssignmentPerson>(
    "select uid,name,role,email from members where workspace_id=$1 order by name,email", [member.workspace_id]) : { rows: [] };
  const settings = await one<{ reminders: boolean }>(db(), "select reminders from workspaces where id=$1", [member.workspace_id]);
  return { periods: periods.rows, people: people.rows, reminders: settings.reminders };
}

export async function getPeriod(member: Member, id: string) {
  const args = [member.workspace_id, id, member.role, member.uid];
  const period = await one<Period>(db(), `select ${periodFields} from periods p
    left join tasks t on t.period_id=p.id and ${allowed}
    where p.workspace_id=$1 and p.id=$2 group by p.id`, args);
  if (!period) throw new Problem(404, "This close period is unavailable.");
  const tasks = await db().query<Task>(`select ${taskFields} from tasks t ${peopleJoins}
    where t.workspace_id=$1 and t.period_id=$2 and ${allowed} order by t.position,t.id`, args);
  const events = await db().query<Event>(`select a.* from activity a join periods p on p.id=a.period_id left join tasks t on t.id=a.task_id
    where p.workspace_id=$1 and a.period_id=$2 and ($3='controller' or a.task_id is null or t.owner_id=$4 or t.reviewer_id=$4)
    order by a.id desc limit 200`, args);
  return { ...period, tasks: tasks.rows, events: events.rows };
}

export async function getTask(member: Member, id: string): Promise<TaskDetail> {
  const task = await one<TaskDetail>(db(), `select ${taskFields},p.month::text,p.closed_at from tasks t ${peopleJoins}
    join periods p on p.id=t.period_id where t.workspace_id=$1 and t.id=$2 and ${allowed}`,
    [member.workspace_id, id, member.role, member.uid]);
  if (!task) throw new Problem(404, noTask);
  const [events, files] = await Promise.all([
    db().query<Event>("select * from activity where task_id=$1 order by id desc limit 200", [id]),
    db().query<Evidence>("select id,name,size,uploaded_at from evidence where task_id=$1 and name<>'' order by uploaded_at,id", [id]),
  ]);
  return { ...task, events: events.rows, files: files.rows };
}

export async function lockPeriod(client: PoolClient, member: Member, id: string, lock: "wait" | "nowait" = "wait") {
  const row = await one<{ closed_at: string | null; month: string }>(client,
    "select closed_at,month::text from periods where id=$1 and workspace_id=$2 for update" +
      (lock === "nowait" ? " nowait" : ""), [id, member.workspace_id]);
  if (!row) throw new Problem(404, "This close period is unavailable.");
  if (row.closed_at) throw new Problem(409, locked);
  return row;
}

type EditTask = Pick<Task, "id" | "period_id" | "status" | "owner_id" | "reviewer_id" | "blocker" | "submission_id">;
export async function lockTask(client: PoolClient, member: Member, id: string, lock: "wait" | "nowait" = "wait") {
  const args = [member.workspace_id, id, member.role, member.uid];
  const access = await one<{ period_id: string }>(client, `select t.period_id from tasks t
    where t.workspace_id=$1 and t.id=$2 and ${allowed}`, args);
  if (!access) throw new Problem(404, noTask);
  await lockPeriod(client, member, access.period_id, lock);
  const task = await one<EditTask>(client, `select t.*,${submissionId} from tasks t where t.workspace_id=$1 and t.id=$2 and ${allowed}`, args);
  if (!task) throw new Problem(404, noTask);
  return task;
}

export async function checkTaskPreparer(member: Member, id: string) {
  const task = await one<Pick<EditTask, "owner_id" | "status"> & { closed_at: string | null }>(db(),
    `select t.owner_id,t.status,p.closed_at from tasks t join periods p on p.id=t.period_id
    where t.workspace_id=$1 and t.id=$2 and ${allowed}`, [member.workspace_id, id, member.role, member.uid]);
  if (!task) throw new Problem(404, noTask);
  if (task.closed_at) throw new Problem(409, locked);
  checkPreparer(member, task);
}

function checkPreparing(task: Pick<EditTask, "status">) {
  if (task.status !== "open" && task.status !== "changes") throw new Problem(409, "This task is no longer in preparation.");
}

export function checkPreparer(member: Member, task: Pick<EditTask, "owner_id" | "status">) {
  if (member.role !== "preparer" || task.owner_id !== member.uid) {
    throw new Problem(403, "Only this task’s preparer can do that.");
  }
  checkPreparing(task);
}

async function assignees(client: PoolClient, member: Member, owner: string | null, reviewer: string | null) {
  const { rows } = await client.query<Person>(
    "select name,uid,role from members where workspace_id=$1 and uid=any($2::text[])", [member.workspace_id, [owner, reviewer]]);
  const preparer = rows.find(row => row.uid === owner && row.role === "preparer");
  const approver = rows.find(row => row.uid === reviewer && row.role === "reviewer");
  if ((owner && !preparer) || (reviewer && !approver)) throw new Problem(400, "Choose a preparer and reviewer from this workspace.");
  return { preparer, approver };
}

export async function startPeriod(member: Member, value: unknown) {
  controller(member);
  const input = z.object({ month, source: z.union([z.literal("recurring"), uuid]),
    selected: z.array(z.enum(recurring.map(item => item.key))).min(1).max(recurring.length).optional() }).parse(value);
  const first = input.month + "-01";
  return transaction(async client => {
    const id = await one<{ id: string }>(client, `insert into periods(workspace_id,month) values ($1,$2)
      on conflict(workspace_id,month) do nothing returning id`, [member.workspace_id, first]);
    if (!id) throw new Problem(409, "A close already exists for this month.");
    const last = "(($2::date + interval '1 month - 1 day')::date)";
    if (input.source === "recurring") {
      const list = recurring.filter(item => !input.selected || input.selected.includes(item.key));
      await client.query(`insert into tasks(period_id,due_on,workspace_id,title,description,area,position)
        select $1,${last}+x."offset",$3,x.title,x.description,x.area,x.position
        from jsonb_to_recordset($4) as x(title text,description text,area text,"offset" int,position int)`,
        [id.id, first, member.workspace_id, JSON.stringify(list.map((item, position) => ({ ...item, position })))]);
    } else {
      const previous = await one<{ month: string }>(client,
        "select month::text from periods where workspace_id=$1 and id=$2 and month<$3::date for share",
        [member.workspace_id, input.source, first]);
      if (!previous) throw new Problem(400, "Choose an earlier close period from this workspace.");
      await client.query(`insert into tasks(period_id,due_on,workspace_id,title,description,area,position,owner_id,reviewer_id)
        select $1,${last}+(due_on-($5::date+interval '1 month - 1 day')::date),workspace_id,title,description,area,position,owner_id,reviewer_id
        from tasks where period_id=$4 and workspace_id=$3`, [id.id, first, member.workspace_id, input.source, previous.month]);
    }
    await event(client, id.id, null, member, "Period started", input.source === "recurring" ? "Recurring checklist" : "Prior period checklist");
    return id;
  });
}

export async function addTask(member: Member, period: string, value: unknown) {
  controller(member);
  const input = taskInput.parse(value);
  return transaction(async client => {
    await lockPeriod(client, member, period);
    await assignees(client, member, input.owner, input.reviewer);
    const { count, position } = await one<{ count: number; position: number }>(client,
      "select count(*)::int as count, coalesce(max(position)+1,0) as position from tasks where period_id=$1", [period]);
    if (count >= 100) throw new Problem(409, "This period already has 100 tasks.");
    const task = await one<{ id: string }>(client, `insert into tasks(workspace_id,period_id,title,description,area,position,due_on,owner_id,reviewer_id)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
      [member.workspace_id, period, input.title, input.description, input.area, position, input.due, input.owner, input.reviewer]);
    await event(client, period, task.id, member, "Task added", input.title);
    return task;
  });
}

const change = z.discriminatedUnion("action", [
  z.object({ action: z.literal("assign"), ...assignment }),
  z.object({ action: z.literal("blocker"), note: note.nullable() }),
  z.object({ action: z.literal("submit") }),
  z.object({ action: z.literal("return"), note, submissionId: z.string().optional() }),
  z.object({ action: z.literal("approve"), submissionId: z.string().optional() }),
]);

export async function changeTask(member: Member, id: string, value: unknown) {
  const input = change.parse(value);
  await transaction(async client => {
    const task = await lockTask(client, member, id);
    const log = (action: string, detail?: string) => event(client, task.period_id, id, member, action, detail);
    if (input.action === "assign") {
      controller(member);
      checkPreparing(task);
      const { preparer, approver } = await assignees(client, member, input.owner, input.reviewer);
      await client.query("update tasks set owner_id=$2,reviewer_id=$3,due_on=$4,updated_at=clock_timestamp() where id=$1",
        [id, input.owner, input.reviewer, input.due]);
      await log("Assignment updated", `Preparer: ${preparer?.name ?? "unassigned"}. Reviewer: ${approver?.name ?? "unassigned"}. Due: ${input.due}.`);
    } else if (input.action === "blocker") {
      checkPreparer(member, task);
      if (task.blocker === input.note) return;
      await client.query("update tasks set blocker=$2,updated_at=clock_timestamp() where id=$1", [id, input.note]);
      await log(input.note ? "Blocker recorded" : "Blocker cleared", input.note ?? undefined);
    } else if (input.action === "submit") {
      checkPreparer(member, task);
      if (task.blocker) throw new Problem(409, "Clear the blocker before submitting.");
      if (!task.reviewer_id) throw new Problem(409, "Ask the controller to assign a reviewer.");
      if (!await one(client, "select id from evidence where task_id=$1 and name<>'' limit 1", [id])) {
        throw new Problem(409, "Upload supporting evidence before submitting.");
      }
      await client.query("update tasks set status='review',updated_at=clock_timestamp() where id=$1", [id]);
      await log(submitted);
    } else {
      if (member.role !== "reviewer" || member.uid !== task.reviewer_id) throw new Problem(403, "Only this task’s reviewer can do that.");
      if (task.status !== "review") throw new Problem(409, "The preparer must submit this task for review.");
      if (!task.submission_id || input.submissionId !== task.submission_id) {
        throw new Problem(409, "This submission has changed. Refresh the task before reviewing it.");
      }
      if (input.action === "return") {
        await client.query("update tasks set status='changes',updated_at=clock_timestamp() where id=$1", [id]);
        await log("Changes requested", input.note);
      } else {
        await client.query("update tasks set status='signed_off',signed_by=$2,signed_at=clock_timestamp(),updated_at=clock_timestamp() where id=$1",
          [id, member.uid]);
        await log("Signed off");
      }
    }
  });
  return getTask(member, id);
}

export async function closePeriod(member: Member, id: string) {
  controller(member);
  await transaction(async client => {
    await lockPeriod(client, member, id);
    const outstanding = await one<{ total: number; open: number }>(client,
      "select count(*)::int as total,count(*) filter(where status<>'signed_off' or blocker is not null)::int as open from tasks where period_id=$1", [id]);
    if (!outstanding.total || outstanding.open) throw new Problem(409, "Every task needs sign-off before this period can close.");
    await client.query("update periods set closed_at=clock_timestamp(),closed_by=$2 where id=$1", [id, member.uid]);
    await event(client, id, null, member, "Period closed");
  });
  return getPeriod(member, id);
}
