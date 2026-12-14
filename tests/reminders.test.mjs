import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import { Pool } from "pg";

const server = new URL("../server/", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(server)) {
      if (specifier.startsWith("./")) return next(specifier + ".ts", context);
      if (specifier === "@/lib/close") return next(new URL("../lib/close.ts", import.meta.url).href, context);
    }
    return next(specifier, context);
  },
});
const { tick } = await import("../server/reminders.ts");
hooks.deregister();

test("a scheduled batch serves both workspaces and later ticks skip accepted reminders", async t => {
  const key = randomBytes(32).toString("base64url");
  process.env.CLOSE_BOOK_RUNTIME_SECRET = key;
  process.env.DATABASE_URL = "postgresql://fixture.invalid/close_book_test";
  process.env.CLOSE_BOOK_ORIGIN = "https://close-book.example.test";
  process.env.NEANDER_EMAIL_FROM = "close-book@example.test";
  process.env.AWS_SES_CONFIGURATION_SET = "fixture";
  process.env.CLOSE_BOOK_TEST_RECIPIENTS = "first@example.test, second@example.test";
  const token = createHmac("sha256", key).update("close-book:scheduler").digest("base64url");
  const runTick = () => tick(new Request(new URL("/api/close/jobs/tick", process.env.CLOSE_BOOK_ORIGIN), {
    method: "POST", headers: { authorization: "Bearer " + token },
  }));

  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(`
    create table workspaces (id text primary key, name text, reminders integer);
    create table periods (id text primary key, month text, closed_at text);
    create table members (uid text primary key, email text);
    create table tasks (id text primary key, period_id text, workspace_id text, title text,
      due_on text, owner_id text, reviewer_id text, status text);
    create table reminders (task_id text, due_on text, stage text, recipient_id text, delivery text,
      created_at text default current_timestamp, primary key (task_id,due_on,stage,recipient_id));
    create table activity (period_id text, task_id text, actor_id text, actor_name text, action text, detail text);
    insert into workspaces values ('first', 'First', 1), ('second', 'Second', 1);
    insert into periods values ('first', '2026-01-01', null), ('second', '2026-01-01', null);
    insert into members values ('first', 'first@example.test'), ('second', 'second@example.test');
  `);
  const seed = sqlite.prepare("insert into tasks values (?, ?, ?, ?, '2026-01-02', ?, null, 'open')");
  for (let index = 0; index < 31; index++) {
    const id = `first-${String(index).padStart(2, "0")}`;
    seed.run(id, "first", "first", id, "first");
  }
  seed.run("second-00", "second", "second", "second-00", "second");

  // Run the callback's SQL in memory with equivalent date, array and lock syntax.
  const query = async (sql, values = []) => {
    const statement = sqlite.prepare(sql.replaceAll("(now() at time zone 'UTC')::date+1", "'2026-01-02'")
      .replace(/::(?:text\[\]|text|date)/g, "")
      .replace("=any($1)", " in (select value from json_each($1))")
      .replace(/ for (?:share|update)$/, ""));
    const parameters = Object.fromEntries(values.map((value, index) =>
      [`$${index + 1}`, Array.isArray(value) ? JSON.stringify(value) : value]));
    return { rows: values.length ? statement.all(parameters) : statement.all() };
  };
  t.mock.method(Pool.prototype, "query", query);
  t.mock.method(Pool.prototype, "connect", async () => ({ query, release() {} }));
  const sent = [];
  t.mock.method(SESv2Client.prototype, "send", async command => {
    sent.push({ to: command.input.Destination.ToAddresses[0], subject: command.input.Content.Simple.Subject.Data });
    return { MessageId: "fixture" };
  });

  assert.deepEqual(await runTick(), { accepted: 30, uncertain: 0 });
  assert.equal(sent.filter(message => message.to === "first@example.test").length, 29);
  assert.equal(sent.filter(message => message.to === "second@example.test").length, 1);

  assert.deepEqual(await runTick(), { accepted: 2, uncertain: 0 });
  assert.equal(sent.length, 32);
  assert.equal(new Set(sent.map(message => message.subject)).size, 32);
});
