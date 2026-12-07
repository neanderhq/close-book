import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import { Pool } from "pg";

const server = new URL("../server/", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    // Next resolves extensionless server imports during the build.
    if (context.parentURL?.startsWith(server) && specifier.startsWith("./")) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});
const { invite } = await import("../server/invitations.ts");
hooks.deregister();

test("invitation budgets span controller workspaces and rejected reservations send no mail", async t => {
  process.env.DATABASE_URL = "postgresql://fixture.invalid/close_book_test";
  process.env.CLOSE_BOOK_ORIGIN = "https://close-book.example.test";
  delete process.env.CLOSE_BOOK_TEST_RECIPIENTS;
  process.env.NEANDER_EMAIL_FROM = "close-book@example.test";
  process.env.AWS_SES_CONFIGURATION_SET = "fixture";

  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.function("now", () => 0);
  sqlite.function("statement_timestamp", () => 0);
  sqlite.exec(`
    create table workspaces (id text primary key);
    insert into workspaces values ('first'), ('second');
    create table members (uid text, workspace_id text, email text);
    create table invites (id integer primary key, workspace_id text, email text, role text,
      token_hash blob, expires_at integer, used_at integer, superseded_at integer, delivery text);
  `);
  const shared = "shared@example.test";
  const seed = sqlite.prepare("insert into invites(workspace_id,email,expires_at) values (?, ?, 604800)");
  for (let index = 0; index < 58; index++) {
    seed.run(`previous-${index % 2}`, index < 2 ? shared : `teammate-${index}@example.test`);
  }

  // Execute the reservation SQL in memory, translating PostgreSQL casts, intervals and locks.
  const query = async (sql, values = []) => {
    if (sql.startsWith("select pg_advisory_xact_lock")) return { rows: [] };
    const statement = sqlite.prepare(sql.replace(/::(?:uuid|text|bytea|int)\b/g, "")
      .replaceAll("interval '7 days'", "604800")
      .replaceAll("interval '6 days 23 hours'", "601200")
      .replace(/ for update$/, ""));
    const parameters = Object.fromEntries(values.map((value, index) => [`$${index + 1}`, value]));
    return { rows: values.length ? statement.all(parameters) : statement.all() };
  };
  t.mock.method(Pool.prototype, "connect", async () => ({ query, release() {} }));
  t.mock.method(Pool.prototype, "query", query);
  const send = t.mock.method(SESv2Client.prototype, "send", async () => ({ MessageId: "fixture" }));

  const first = { role: "controller", workspace_id: "first", workspace: "First", name: "Avery" };
  const second = { role: "controller", workspace_id: "second", workspace: "Second", name: "Quinn" };
  const request = email => ({ email, role: "preparer" });

  assert.deepEqual(await invite(first, request(shared)), { delivery: "accepted" });
  await assert.rejects(invite(second, request(shared.toUpperCase())), { status: 429 });
  assert.equal(send.mock.callCount(), 1);

  assert.deepEqual(await invite(second, request("another@example.test")), { delivery: "accepted" });
  await assert.rejects(invite(first, request("teammate@example.test")), { status: 429 });
  assert.equal(send.mock.callCount(), 2);
});
