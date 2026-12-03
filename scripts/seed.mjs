import { readFile } from "node:fs/promises";
import pg from "pg";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required to seed Close Book.");

const sample = JSON.parse(await readFile(new URL("../fixtures/close-book-sample.json", import.meta.url), "utf8"));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
const controller = sample.people.find(person => person.role === "controller");
const preparer = sample.people.find(person => person.role === "preparer");
const reviewer = sample.people.find(person => person.role === "reviewer");

async function log(periodId, taskId, actor, action, happenedAt, detail = null) {
  await db.query(`
    insert into activity(period_id, task_id, actor_id, actor_name, action, detail, happened_at)
    values ($1,$2,$3,$4,$5,$6,$7)
  `, [periodId, taskId, actor.uid, actor.name, action, detail, happenedAt]);
}

async function insertPeriod(period) {
  const { workspace } = sample;
  await db.query(`
    insert into periods(id, workspace_id, month, created_at, closed_at, closed_by)
    values ($1,$2,$3,$4,$5,$6)
  `, [period.id, workspace.id, period.month, period.createdAt, period.closedAt ?? null, period.closedAt ? controller.uid : null]);
  await log(period.id, null, controller, "Period started", period.createdAt, "Fictional recurring checklist");
  const events = [];
  for (const [position, task] of period.tasks.entries()) {
    const { rows: [saved] } = await db.query(`
      insert into tasks(workspace_id, period_id, title, description, area, position, due_on, owner_id, reviewer_id,
        status, blocker, signed_by, signed_at, updated_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id
    `, [
      workspace.id, period.id, task.title, task.description, task.area, position, task.due, preparer.uid, reviewer.uid,
      task.status, task.blocker ?? null, task.signedAt ? reviewer.uid : null, task.signedAt ?? null,
      task.signedAt ?? task.returnedAt ?? task.submittedAt ?? task.blockedAt ?? period.createdAt,
    ]);
    events.push([saved.id, controller, "Assignment updated", period.createdAt, `Preparer: ${preparer.name}. Reviewer: ${reviewer.name}. Due: ${task.due}.`]);
    if (task.submittedAt) events.push([saved.id, preparer, "Submitted for review", task.submittedAt]);
    if (task.returnedAt) events.push([saved.id, reviewer, "Changes requested", task.returnedAt, task.returnNote]);
    if (task.blockedAt) events.push([saved.id, preparer, "Blocker recorded", task.blockedAt, task.blocker]);
    if (task.signedAt) events.push([saved.id, reviewer, "Signed off", task.signedAt]);
  }
  events.sort((left, right) => left[3].localeCompare(right[3]));
  for (const args of events) await log(period.id, ...args);
  if (period.closedAt) await log(period.id, null, controller, "Period closed", period.closedAt);
}

try {
  await db.connect();
  await db.query("begin");
  const { rowCount } = await db.query(`
    insert into workspaces(id, name, reminders, created_at) values ($1,$2,false,$3)
    on conflict (id) do nothing
  `, [sample.workspace.id, sample.workspace.name, sample.periods[0].createdAt]);
  if (rowCount) {
    for (const person of sample.people) {
      await db.query("insert into members(uid,workspace_id,email,name,role) values ($1,$2,$3,$4,$5)",
        [person.uid, sample.workspace.id, person.email, person.name, person.role]);
    }
    for (const period of sample.periods) await insertPeriod(period);
  }
  await db.query("commit");
  process.stderr.write(rowCount ? "Fictional Close Book workspace seeded.\n" : "Fictional Close Book workspace already exists.\n");
} catch (error) {
  await db.query("rollback").catch(() => undefined);
  throw error;
} finally {
  await db.end();
}
