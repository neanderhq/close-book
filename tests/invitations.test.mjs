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

const shared = "shared@example.test";
const first = { role: "controller", workspace_id: "first", workspace: "First", name: "Avery" };
const second = { role: "controller", workspace_id: "second", workspace: "Second", name: "Quinn" };
const request = email => ({ email, role: "preparer" });

function fixture(t, connect = query => ({ query, release() {} })) {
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
  const insert = sqlite.prepare("insert into invites(workspace_id,email,expires_at) values (?, ?, ?)");
  const seed = (workspace, email, expiry = 604800) => insert.run(workspace, email, expiry);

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
  t.mock.method(Pool.prototype, "connect", async () => connect(query));
  t.mock.method(Pool.prototype, "query", query);
  const send = t.mock.method(SESv2Client.prototype, "send", async () => ({ MessageId: "fixture" }));

  return { seed, send };
}

test("invitation budgets span controller workspaces and rejected reservations send no mail", async t => {
  const { seed, send } = fixture(t);
  for (let index = 0; index < 58; index++) {
    seed(`previous-${index % 2}`, index < 2 ? shared : `teammate-${index}@example.test`);
  }

  assert.deepEqual(await invite(first, request(shared)), { delivery: "accepted" });
  await assert.rejects(invite(second, request(shared.toUpperCase())), { status: 429 });
  assert.equal(send.mock.callCount(), 1);

  assert.deepEqual(await invite(second, request("another@example.test")), { delivery: "accepted" });
  await assert.rejects(invite(first, request("teammate@example.test")), { status: 429 });
  assert.equal(send.mock.callCount(), 2);
});

test("the workspace budget rejects invitations while both shared budgets have room", async t => {
  const { seed, send } = fixture(t);
  for (let index = 0; index < 30; index++) {
    seed(first.workspace_id, `teammate-${index}@example.test`);
  }

  await assert.rejects(invite(first, request(shared)), { status: 429 });
  assert.equal(send.mock.callCount(), 0);
  assert.deepEqual(await invite(second, request(shared)), { delivery: "accepted" });
  assert.equal(send.mock.callCount(), 1);
});

test("reservations at or before the hourly cutoff do not consume quota", async t => {
  const { seed, send } = fixture(t);
  const cutoff = 7 * 24 * 3600 - 3600;
  for (let index = 0; index < 59; index++) {
    const workspace = index < 29 ? first.workspace_id : "previous";
    const email = index >= 29 && index < 31 ? shared : `teammate-${index}@example.test`;
    seed(workspace, email, cutoff + 1);
  }
  seed(first.workspace_id, "older@example.test", cutoff - 1);
  seed("previous", shared, cutoff);

  assert.deepEqual(await invite(first, request(shared)), { delivery: "accepted" });
  await assert.rejects(invite(second, request("another@example.test")), { status: 429 });
  assert.equal(send.mock.callCount(), 1);
});

for (const budget of ["deployment", "destination"]) {
  test(`overlapping workspaces serialize the last ${budget} reservation`, async t => {
    const firstReservation = Promise.withResolvers();
    const resumeFirst = Promise.withResolvers();
    const secondProgress = Promise.withResolvers();
    let connections = 0;
    let lockOwner;
    const { seed, send } = fixture(t, query => {
      const firstClient = connections++ === 0;
      const transactionEnded = Promise.withResolvers();
      return {
        async query(sql, values) {
          if (sql === "select pg_advisory_xact_lock(71701, 1)") {
            if (lockOwner) {
              secondProgress.resolve("waiting for the lock");
              await lockOwner;
            }
            lockOwner = transactionEnded.promise;
            return { rows: [] };
          }
          // Model the transaction lock per connection while SQLite evaluates the budget SQL.
          const command = sql.trim().toLowerCase();
          if (command === "begin") return { rows: [] };
          if (command === "commit" || command === "rollback") {
            if (lockOwner === transactionEnded.promise) {
              lockOwner = undefined;
              transactionEnded.resolve();
            }
            return { rows: [] };
          }
          if (command.startsWith("insert into invites")) {
            if (firstClient) {
              firstReservation.resolve("ready to reserve");
              await resumeFirst.promise;
            } else {
              secondProgress.resolve("ready to reserve");
            }
          }
          return query(sql, values);
        },
        release() {},
      };
    });

    if (budget === "deployment") {
      for (let index = 0; index < 59; index++) {
        seed("previous", `teammate-${index}@example.test`);
      }
    } else {
      seed("previous", shared);
      seed("previous", shared);
    }

    const firstInvite = invite(first, request(shared));
    let secondRejected;
    try {
      assert.equal(await Promise.race([firstReservation.promise, firstInvite]), "ready to reserve");
      const secondEmail = budget === "destination" ? shared.toUpperCase() : "another@example.test";
      secondRejected = assert.rejects(invite(second, request(secondEmail)), { status: 429 });
      assert.equal(await Promise.race([secondProgress.promise, secondRejected]), "waiting for the lock");
      assert.equal(send.mock.callCount(), 0);
    } finally {
      resumeFirst.resolve();
      await Promise.allSettled([firstInvite, secondRejected]);
    }

    assert.deepEqual(await firstInvite, { delivery: "accepted" });
    await secondRejected;
    assert.equal(send.mock.callCount(), 1);
  });
}
