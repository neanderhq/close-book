import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import ts from "typescript";

const task = {
  id: "task", period_id: "period", status: "open", blocker: null,
  owner_id: "preparer", reviewer_id: "reviewer", signed_at: null, signed_by: null,
};
const events = [];
let periodLocked = false;

// Use an in-memory database double so the regression needs no running services.
const client = {
  async query(sql, values) {
    let rows = [];
    if (sql.includes("for update")) {
      periodLocked = true;
      rows = [{ closed_at: null }];
    } else if (sql.startsWith("select t.period_id")) {
      rows = [{ period_id: task.period_id }];
    } else if (sql.includes("from tasks t") && sql.includes("submission_id")) {
      if (sql.startsWith("select t.*")) assert.ok(periodLocked);
      const submission = events.find(event => event.action === "Submitted for review");
      rows = [{ ...task, submission_id: task.status === "review" ? submission?.id ?? null : null }];
    } else if (sql.startsWith("select * from activity")) {
      rows = structuredClone(events);
    } else if (sql.includes("from evidence")) {
      rows = [{ id: "evidence" }];
    } else if (sql.startsWith("update tasks set status=")) {
      assert.ok(periodLocked);
      task.status = sql.match(/status='(\w+)'/)[1];
      if (task.status === "signed_off") {
        task.signed_by = values[1];
        task.signed_at = "2026-01-01T00:00:00Z";
      }
    } else if (sql.startsWith("insert into activity")) {
      assert.ok(periodLocked);
      events.unshift({ id: String(events.length + 1), action: values[4], detail: values[5] });
    } else {
      throw new Error("Unexpected query: " + sql);
    }
    return { rows };
  },
};

export const db = () => client;
export const controller = () => assert.fail("Unexpected controller action");
export const one = async (connection, sql, values) => (await connection.query(sql, values)).rows[0];
export async function transaction(work) {
  try { return await work(client); }
  finally { periodLocked = false; }
}

test("review decisions are bound to the current submission", async () => {
  const server = new URL("../server/", import.meta.url);
  const http = new URL("http.ts", server);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL === new URL("close.ts", server).href) {
        if (specifier === "./auth" || specifier === "./db") return nextResolve(import.meta.url, context);
        if (specifier === "./http") return nextResolve(http.href, context);
        if (specifier === "@/lib/close") return nextResolve(new URL("../lib/close.ts", import.meta.url).href, context);
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url !== http.href) return nextLoad(url, context);
      const { outputText } = ts.transpileModule(readFileSync(http, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    },
  });
  try {
    const { changeTask, getTask } = await import("../server/close.ts");
    const { handle, json } = await import("../server/http.ts");
    const preparer = { uid: "preparer", role: "preparer", workspace_id: "workspace" };
    const reviewer = { uid: "reviewer", role: "reviewer", workspace_id: "workspace" };
    const first = await changeTask(preparer, task.id, { action: "submit" });
    assert.ok(first.submission_id);
    await changeTask(reviewer, task.id, { action: "return", note: "Please update the evidence.", submissionId: first.submission_id });
    const current = await changeTask(preparer, task.id, { action: "submit" });
    assert.equal(current.status, "review");
    assert.ok(current.submission_id);
    assert.notEqual(current.submission_id, first.submission_id);

    for (const decision of [{ action: "approve" }, { action: "return", note: "Please clarify the total." }]) {
      const response = await handle(async () => json(await changeTask(reviewer, task.id, {
        ...decision, submissionId: first.submission_id,
      })));
      assert.equal(response.status, 409);
      assert.deepEqual(await getTask(reviewer, task.id), current);
    }
    const approved = await changeTask(reviewer, task.id, { action: "approve", submissionId: current.submission_id });
    assert.equal(approved.status, "signed_off");
  } finally {
    hooks.deregister();
  }
});
