import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

let fixture;
export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const readBytes = async request => Buffer.from(await request.arrayBuffer());
export const origin = () => "http://127.0.0.1:3000";
export const lockTask = async (_client, member, id, lock) => {
  assert.equal(lock, "nowait");
  const task = fixture.tasks[id];
  assert.equal(member.workspace_id, task.workspace_id);
  if (fixture.blockFinalization && [...fixture.rows.values()].some(row => row.taskId === id && row.session)) {
    throw Object.assign(new Error("Period is locked"), { code: "55P03" });
  }
  return task;
};
export function checkPreparer(member, task) {
  assert.equal(member.role, "preparer");
  assert.equal(member.uid, task.owner_id);
}
export const checkTaskPreparer = async (member, id) => checkPreparer(member, fixture.tasks[id]);
export const event = async () => undefined;
export const getTask = async (_member, id) => fixture.tasks[id];
export const db = () => assert.fail("Unexpected query outside a transaction");

export async function transaction(work) {
  let unlock;
  let commit;
  let finalized = false;
  try {
    const result = await work({
      async query(sql, args) {
        if (sql.includes("pg_try_advisory_xact_lock")) {
          const [workspace] = args;
          if (fixture.locks.has(workspace)) return { rows: [{ acquired: false }] };
          fixture.locks.add(workspace);
          unlock = () => fixture.locks.delete(workspace);
          return { rows: [{ acquired: true }] };
        } else if (sql.startsWith("insert into evidence")) {
          const [id, taskId, size, , session] = args;
          commit = () => fixture.rows.set(id, { taskId, size, session });
        } else if (sql.startsWith("delete from evidence")) {
          commit = () => fixture.rows.delete(args[0]);
        } else {
          assert.match(sql, /^update evidence set name=/);
          assert.ok(fixture.rows.has(args[0]));
          commit = () => { fixture.rows.get(args[0]).session = null; };
          finalized = true;
          return { rowCount: 1 };
        }
      },
    });
    commit?.();
    if (fixture.loseCommit && finalized) {
      fixture.loseCommit = false;
      throw new Error("Lost commit response");
    }
    return result;
  } finally {
    unlock?.();
  }
}

export async function one(client, sql, args) {
  if (sql.includes("pg_try_advisory_xact_lock")) return (await client.query(sql, args)).rows[0];
  const [workspace, taskId, maxObjects, size, maxBytes] = args;
  if (sql.includes("e.upload_session")) {
    assert.match(sql, /e\.name=''[\s\S]*for update of e skip locked/);
    const pending = [...fixture.rows.entries()].find(([id, row]) =>
      fixture.tasks[row.taskId].workspace_id === workspace && row.session && (taskId ? id === taskId : row.stale));
    return pending ? { id: pending[0], task_id: pending[1].taskId, upload_session: pending[1].session } : undefined;
  }
  assert.match(sql, /count\(\*\) >= \$3 or coalesce\(sum\(e.size\),0\)\+\$4::bigint > \$5 as full/);
  assert.match(sql, /from evidence e join tasks t on t.id=e.task_id where t.workspace_id=\$1/);
  const rows = [...fixture.rows.values()].filter(row => fixture.tasks[row.taskId].workspace_id === workspace);
  return {
    task_count: rows.filter(row => row.taskId === taskId).length,
    full: rows.length >= maxObjects || rows.reduce((total, row) => total + row.size, size) > maxBytes,
  };
}

export class Storage {
  bucket() {
    return { file: key => {
      const [, workspace, task, id] = key.split("/");
      return {
        createResumableUpload: async () => [`https://storage.googleapis.com/upload/storage/v1/b/fixture/o?upload_id=${id}`],
        save: async () => {
          const { taskId, size, session } = fixture.rows.get(id);
          assert.equal(taskId, task);
          assert.equal(size, 1);
          assert.ok(session.endsWith(id));
          if (fixture.failSave) throw new Error("Unacknowledged storage write");
          fixture.writes.push(workspace);
        },
        exists: async () => [false],
        delete: async options => {
          assert.deepEqual(options, { ignoreNotFound: true });
          fixture.deleted.push(id);
        },
      };
    } };
  }
}

test("parallel evidence admissions share both limits across periods only within their workspace", async t => {
  const subject = new URL("../server/evidence.ts", import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === subject && ["@google-cloud/storage", "./close", "./config", "./db", "./http"].includes(specifier)) {
        return { url: import.meta.url, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const originalBucket = process.env.NEANDER_STORAGE_BUCKET;
  process.env.NEANDER_STORAGE_BUCKET = "test-bucket";
  t.after(() => {
    if (originalBucket === undefined) delete process.env.NEANDER_STORAGE_BUCKET;
    else process.env.NEANDER_STORAGE_BUCKET = originalBucket;
  });
  const { uploadEvidence } = await import(subject);
  for (const [limit, sizes] of [
    ["object count", Array(999).fill(1)],
    ["bytes", [...Array(204).fill(5 * 1024 * 1024), 4 * 1024 * 1024 - 1]],
  ]) {
    await t.test(limit, async () => {
      const task = (workspace_id, period_id) => ({ workspace_id, period_id, owner_id: workspace_id });
      fixture = {
        tasks: { first: task("one", "January"), second: task("one", "February"), other: task("two", "January") },
        rows: new Map(), locks: new Set(), writes: [], deleted: [],
      };
      for (const [index, size] of sizes.entries()) {
        const taskId = `existing-${Math.floor(index / 10)}`;
        fixture.tasks[taskId] = task("one", "December");
        fixture.rows.set(index, { taskId, size });
      }
      const upload = (workspace_id, id) => uploadEvidence({ workspace_id, uid: workspace_id, role: "preparer" }, id,
        new Request("https://example.test", { method: "POST", headers: { "x-file-name": "support.txt" }, body: "x" }));
      const [first, second, other] = await Promise.allSettled([upload("one", "first"), upload("one", "second"), upload("two", "other")]);
      assert.equal(other.status, "fulfilled");
      assert.equal([first, second].filter(result => result.status === "fulfilled").length, 1);
      const rejected = first.status === "rejected" ? first : second;
      assert.match(rejected.reason.message, /uploads are busy/i);
      assert.equal(rejected.reason.status, 503);
      await assert.rejects(upload("one", first === rejected ? "first" : "second"), {
        status: 409, message: "This workspace has reached its evidence storage limit.",
      });
      assert.deepEqual(fixture.writes.sort(), ["one", "two"]);
    });
  }
  await t.test("failed writes release quota only after cancellation and committed attachments survive", async t => {
    fixture = {
      tasks: { first: { workspace_id: "one", period_id: "January", owner_id: "one" } },
      rows: new Map(), locks: new Set(), writes: [], deleted: [], failSave: true,
    };
    let storageStatus = 503;
    const cancel = t.mock.method(globalThis, "fetch", async (url, options) => {
      assert.equal(url.origin, "https://storage.googleapis.com");
      assert.equal(options.method, "DELETE");
      return new Response(null, { status: storageStatus });
    });
    const upload = () => uploadEvidence({ workspace_id: "one", uid: "one", role: "preparer" }, "first",
      new Request("https://example.test", { method: "POST", headers: { "x-file-name": "support.txt" }, body: "x" }));
    await assert.rejects(upload(), /Unacknowledged storage write/);
    assert.equal(fixture.rows.size, 1);
    assert.deepEqual(fixture.deleted, []);
    const [pending] = fixture.rows.keys();
    fixture.rows.get(pending).stale = true;
    storageStatus = 499;
    fixture.failSave = false;
    fixture.loseCommit = true;
    await assert.rejects(upload(), /Lost commit response/);
    assert.deepEqual(fixture.deleted, [pending]);
    assert.equal(fixture.rows.size, 1);
    assert.equal([...fixture.rows.values()][0].session, null);
    assert.equal(cancel.mock.callCount(), 2);
  });
  await t.test("a busy finalization cancels the reservation before releasing quota", async t => {
    fixture = {
      tasks: { first: { workspace_id: "one", period_id: "January", owner_id: "one" } },
      rows: new Map(), locks: new Set(), writes: [], deleted: [], blockFinalization: true,
    };
    const cancel = t.mock.method(globalThis, "fetch", async (_url, options) => {
      assert.equal(options.method, "DELETE");
      assert.equal(fixture.rows.size, 1, "Quota stays reserved until cancellation");
      return new Response(null, { status: 499 });
    });
    await assert.rejects(uploadEvidence({ workspace_id: "one", uid: "one", role: "preparer" }, "first",
      new Request("https://example.test", { method: "POST", headers: { "x-file-name": "support.txt" }, body: "x" })), {
      status: 503, message: "Evidence uploads are busy. Try again shortly.",
    });
    assert.equal(cancel.mock.callCount(), 1);
    assert.equal(fixture.rows.size, 0);
    assert.equal(fixture.deleted.length, 1);
    assert.deepEqual(fixture.writes, []);
  });
});
