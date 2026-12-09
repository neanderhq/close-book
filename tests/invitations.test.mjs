import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { SESv2Client } from "@aws-sdk/client-sesv2";
import { Client, Pool } from "pg";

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

function mockMail(t) {
  process.env.DATABASE_URL = "postgresql://fixture.invalid/close_book_test";
  process.env.CLOSE_BOOK_ORIGIN = "https://close-book.example.test";
  delete process.env.CLOSE_BOOK_TEST_RECIPIENTS;
  process.env.NEANDER_EMAIL_FROM = "close-book@example.test";
  process.env.AWS_SES_CONFIGURATION_SET = "fixture";

  return t.mock.method(SESv2Client.prototype, "send", async () => ({ MessageId: "fixture" }));
}

function fixture(t, connect = query => ({ query, release() {} })) {
  const send = mockMail(t);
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
  const insert = sqlite.prepare(`insert into invites(workspace_id,email,expires_at,used_at,superseded_at)
    values (?, ?, ?, ?, ?)`);
  const seed = (workspace, email, expiry = 604800, { usedAt = null, supersededAt = null } = {}) =>
    insert.run(workspace, email, expiry, usedAt, supersededAt);

  // Execute the reservation SQL in memory, translating PostgreSQL casts, intervals and locks.
  const query = async (sql, values = []) => {
    if (sql.startsWith("select pg_advisory_xact_lock")) return { rows: [] };
    if (sql === "set transaction isolation level read committed") return { rows: [] };
    const statement = sqlite.prepare(sql.replace(/::(?:uuid|text|bytea|int)\b/g, "")
      .replaceAll("interval '168 hours'", "604800")
      .replaceAll("interval '1 hour'", "3600")
      .replace(/ for update$/, ""));
    const parameters = Object.fromEntries(values.map((value, index) => [`$${index + 1}`, value]));
    return { rows: values.length ? statement.all(parameters) : statement.all() };
  };
  t.mock.method(Pool.prototype, "connect", async () => connect(query));
  t.mock.method(Pool.prototype, "query", query);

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

for (const [state, timestamps] of [["used", { usedAt: 0 }], ["revoked", { supersededAt: 0 }]]) {
  for (const [budget, limit] of [["workspace", 30], ["destination", 3], ["deployment", 60]]) {
    test(`a recent ${state} invitation still counts toward the ${budget} budget`, async t => {
      const { seed, send } = fixture(t);
      for (let index = 0; index < limit; index++) {
        const workspace = budget === "workspace" ? first.workspace_id : `previous-${index % 3}`;
        const email = budget === "destination" ? shared : `teammate-${index}@example.test`;
        seed(workspace, email, undefined, index === limit - 1 ? timestamps : undefined);
      }

      await assert.rejects(invite(first, request(shared)), { status: 429 });
      assert.equal(send.mock.callCount(), 0);
    });
  }
}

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

const postgresUrl = process.env.CLOSE_BOOK_INVITATION_TEST_DATABASE_URL;
// In New York, seven calendar days from this instant are only 167 elapsed hours.
const reservationTime = "2025-03-02T08:30:00Z";

for (const budget of ["deployment", "destination"]) {
  test(`PostgreSQL counts the committed last ${budget} reservation across spring-forward`, {
    skip: !postgresUrl && "Set CLOSE_BOOK_INVITATION_TEST_DATABASE_URL to a dedicated PostgreSQL test database",
  }, async t => {
    const send = mockMail(t);
    const schema = `invitation_test_${randomUUID().replaceAll("-", "")}`;
    const clients = Array.from({ length: 3 }, () => new Client({
      connectionString: postgresUrl, connectionTimeoutMillis: 4000, statement_timeout: 6000,
    }));
    const [observer, firstClient, secondClient] = clients;
    let schemaCreated = false;
    t.after(async () => {
      try {
        if (schemaCreated) await observer.query(`drop schema ${schema} cascade`);
      } finally {
        await Promise.all(clients.map(client => client.end()));
      }
    });

    await Promise.all(clients.map(client => client.connect()));
    await observer.query(`create schema ${schema}`);
    schemaCreated = true;
    await Promise.all(clients.map(client => client.query(`set search_path to ${schema}`)));
    await Promise.all(clients.map(client => client.query("set time zone 'America/New_York'")));
    // A stronger session default exercises the isolation level chosen for reservations.
    await Promise.all([firstClient, secondClient].map(client =>
      client.query("set default_transaction_isolation to 'repeatable read'")));
    const backendIds = await Promise.all([firstClient, secondClient].map(async client => {
      const { rows } = await client.query("select pg_backend_pid() as pid");
      return rows[0].pid;
    }));
    await observer.query(`
      create table workspaces (id uuid primary key);
      create table members (uid text, workspace_id uuid, email text);
      create table invites (id bigint generated always as identity primary key,
        workspace_id uuid, email text, role text, token_hash bytea, expires_at timestamptz,
        used_at timestamptz, superseded_at timestamptz, delivery text);
    `);
    const firstController = { ...first, workspace_id: randomUUID() };
    const secondController = { ...second, workspace_id: randomUUID() };
    await observer.query("insert into workspaces values ($1), ($2)",
      [firstController.workspace_id, secondController.workspace_id]);
    const destination = budget === "destination";
    await observer.query(`insert into invites(workspace_id,email,expires_at)
      select case when n % 2 = 0 then $1::uuid else $2::uuid end,
        case when $3::boolean then $4::text else 'teammate-' || n || '@example.test' end,
        $6::timestamptz+interval '168 hours'
      from generate_series(1, $5::int) as seed(n)`,
      [randomUUID(), randomUUID(), destination, shared, destination ? 2 : 59, reservationTime]);

    const readyToCommit = Promise.withResolvers();
    const resumeCommit = Promise.withResolvers();
    const available = [firstClient, secondClient];
    t.mock.method(Pool.prototype, "connect", async () => {
      const client = available.shift();
      assert.ok(client, "unexpected transaction connection");
      return {
        async query(sql, values) {
          if (client === firstClient && sql === "commit") {
            readyToCommit.resolve();
            await resumeCommit.promise;
          }
          if (sql.startsWith("insert into invites")) {
            // Pin the reservation clock while PostgreSQL evaluates the actual interval arithmetic.
            return client.query(sql.replaceAll("statement_timestamp()", "$5::timestamptz"), [...values, reservationTime]);
          }
          return client.query(sql, values);
        },
        release() {},
      };
    });
    t.mock.method(Pool.prototype, "query", (sql, values) => observer.query(sql, values));

    const firstInvite = invite(firstController, request(shared));
    let secondRejected;
    try {
      await Promise.race([
        readyToCommit.promise,
        firstInvite.then(() => assert.fail("first invitation finished before reaching commit")),
      ]);
      secondRejected = assert.rejects(invite(secondController,
        request(destination ? shared.toUpperCase() : "another@example.test")), { status: 429 });
      secondRejected.catch(() => {});

      const deadline = performance.now() + 4000;
      let blocked = false;
      while (!blocked && performance.now() < deadline) {
        const { rows } = await observer.query("select $1::int = any(pg_blocking_pids($2::int)) as blocked", backendIds);
        blocked = rows[0].blocked;
        if (!blocked) await delay(25);
      }
      assert.ok(blocked, "second reservation did not wait for the first transaction");
      assert.equal(send.mock.callCount(), 0);
    } finally {
      resumeCommit.resolve();
      await Promise.allSettled([firstInvite, secondRejected]);
    }

    assert.deepEqual(await firstInvite, { delivery: "accepted" });
    await secondRejected;
    assert.equal(send.mock.callCount(), 1);
    const { rows } = await observer.query("select workspace_id, email, expires_at from invites where token_hash is not null");
    assert.deepEqual(rows, [{
      workspace_id: firstController.workspace_id, email: shared, expires_at: new Date("2025-03-09T08:30:00Z"),
    }]);
  });
}
