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
export const lockTask = async (_client, member, id) => {
  const task = fixture.tasks[id];
  assert.equal(member.workspace_id, task.workspace_id);
  return task;
};
export function checkPreparer(member, task) {
  assert.equal(member.role, "preparer");
  assert.equal(member.uid, task.owner_id);
}
export const event = async () => undefined;
export const getTask = async (_member, id) => fixture.tasks[id];
export const db = () => assert.fail("Unexpected query outside a transaction");

export async function transaction(work) {
  let unlock;
  let commit;
  try {
    const result = await work({
      async query(sql, args) {
        if (sql.includes("pg_advisory_xact_lock")) {
          const [workspace] = args;
          const previous = fixture.locks.get(workspace);
          const next = Promise.withResolvers();
          unlock = next.resolve;
          fixture.locks.set(workspace, next.promise);
          await previous;
        } else if (sql.startsWith("insert into evidence")) {
          const [id, taskId, size] = args;
          commit = () => fixture.rows.set(id, { taskId, size });
        } else {
          assert.match(sql, /^update evidence set name=/);
          assert.ok(fixture.rows.has(args[0]));
        }
      },
    });
    commit?.();
    return result;
  } finally {
    unlock?.();
  }
}

export async function one(_client, sql, [workspace, taskId, maxObjects, size, maxBytes]) {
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
    return { file: key => ({ save: async () => {
      const [, workspace, task, id] = key.split("/");
      assert.deepEqual(fixture.rows.get(id), { taskId: task, size: 1 });
      fixture.writes.push(workspace);
    } }) };
  }
}

test("parallel evidence admissions share both limits across periods only within their workspace", async t => {
  const subject = new URL("../server/evidence.ts", import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === subject && ["@google-cloud/storage", "./close", "./db", "./http"].includes(specifier)) {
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
        rows: new Map(), locks: new Map(), writes: [],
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
      const rejected = [first, second].find(result => result.status === "rejected");
      assert.equal(rejected.reason.status, 409);
      assert.deepEqual(fixture.writes.sort(), ["one", "two"]);
    });
  }
});
