import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import ts from "typescript";

const task = {
  id: "task", period_id: "period", status: "open", blocker: null,
  owner_id: "preparer", reviewer_id: "reviewer", signed_at: null, signed_by: null,
};
const events = Array.from({length:8}, (_,index) => ({ id:String(index+1), task_id:"other-task", action:"Updated task" }));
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
      const query = sql.replace(/\s+/g, " ");
      assert.match(query, /\(select a\.id::text from activity a where a\.task_id=t\.id and a\.action='Submitted for review' order by a\.id desc limit 1\) end as submission_id/);
      assert.match(query, /where t\.workspace_id=\$1 and t\.id=\$2\b/);
      assert.equal(values[1], task.id);
      const submission = events.filter(event => event.task_id === values[1] && event.action === "Submitted for review")
        .sort((a,b) => Number(b.id) - Number(a.id))[0];
      rows = [{ ...task, submission_id: task.status === "review" ? submission?.id ?? null : null }];
    } else if (sql.startsWith("select * from activity")) {
      rows = structuredClone(events.filter(event => event.task_id === values[0]));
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
      events.unshift({ id: String(events.length + 1), task_id: values[1], action: values[4], detail: values[5] });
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
    assert.equal(first.submission_id,"9");
    await changeTask(reviewer, task.id, { action: "return", note: "Please update the evidence.", submissionId: first.submission_id });
    const current = await changeTask(preparer, task.id, { action: "submit" });
    assert.equal(current.status, "review");
    assert.equal(current.submission_id,"11");
    assert.notEqual(current.submission_id, first.submission_id);

    events.unshift({ id: String(events.length + 1), task_id: "other-task", action: "Submitted for review" });
    assert.deepEqual(await getTask(reviewer, task.id), current);

    for (const decision of [{ action: "approve" }, { action: "return", note: "Please clarify the total." }]) {
      for (const [caseName, input] of [
        ["stale submission ID", { ...decision, submissionId: first.submission_id }],
        ["missing submission ID", decision],
      ]) {
        const response = await handle(async () => json(await changeTask(reviewer, task.id, input)));
        const context = `${decision.action} with ${caseName}`;
        assert.equal(response.status, 409, context);
        assert.deepEqual(await getTask(reviewer, task.id), current, context);
      }
    }
    const approved = await changeTask(reviewer, task.id, { action: "approve", submissionId: current.submission_id });
    assert.equal(approved.status, "signed_off");
  } finally {
    hooks.deregister();
  }
});

const workspaceModules = {
  "lucide-react": "ArrowLeft PanelLeft CircleAlert Users Settings ChevronDown LoaderCircle BookOpenCheck Check ClipboardList Plus Upload",
  "@/components/ui/alert": "Alert AlertDescription",
  "@/components/ui/badge": "Badge",
  "@/components/ui/button": "Button",
  "@/components/ui/dialog": "Dialog DialogContent DialogDescription DialogHeader DialogTitle DialogTrigger",
  "@/components/ui/dropdown-menu": "DropdownMenu DropdownMenuTrigger DropdownMenuContent DropdownMenuItem DropdownMenuLabel DropdownMenuSeparator",
  "@/components/ui/input": "Input",
  "@/components/ui/label": "Label",
  "@/components/ui/separator": "Separator",
  "@/components/ui/tabs": "Tabs TabsContent TabsList TabsTrigger",
  "@/components/ui/textarea": "Textarea",
  "./close-forms": "ActionDialog InviteForm Pick StartPeriodForm TaskForm",
  "./close-views": "Activity EvidenceLink SettingsSection Stats TaskRows TaskStatus",
};

let reviewRender;
export function useState(initial) {
  const { state } = reviewRender;
  const index = reviewRender.index++;
  if (!(index in state)) state[index] = initial;
  return [state[index], value => { state[index] = value; }];
}
export const useCallback = callback => callback;
export const useEffect = () => {};
export const useRef = current => ({ current });
export const publicError = error => { throw error; };
export async function api(path, user, data) {
  if (path === "/api/close/dashboard") return { periods: [] };
  reviewRender.requests.push({ path, data });
  if (path === "/api/close/tasks/task/evidence/evidence") return reviewRender.evidence;
  return reviewRender.state[4];
}

function findElement(element, predicate) {
  if (Array.isArray(element)) return element.map(child => findElement(child, predicate)).find(Boolean);
  if (!element?.props) return undefined;
  return predicate(element) ? element : findElement(element.props.children, predicate);
}

test("workspace actions stay bound to their captured submission or account", async t => {
  const workspace = new URL("../app/ui/workspace.tsx", import.meta.url);
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL !== workspace.href) return nextResolve(specifier, context);
      if (specifier === "react" || specifier === "./identity") return nextResolve(import.meta.url, context);
      if (specifier === "@/lib/close") return nextResolve(new URL("../lib/close.ts", import.meta.url).href, context);
      const names = workspaceModules[specifier];
      if (!names) return nextResolve(specifier, context);
      const exports = names.split(" ").map(name => `export const ${name} = ${JSON.stringify(name)};`).join("\n");
      return nextResolve("data:text/javascript," + encodeURIComponent(exports), context);
    },
    load(url, context, nextLoad) {
      if (url !== workspace.href) return nextLoad(url, context);
      const { outputText } = ts.transpileModule(readFileSync(workspace, "utf8"), {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
        },
      });
      return { format: "module", source: outputText, shortCircuit: true };
    },
  });
  try {
    const { Workspace } = await import(workspace.href);
    const initialTask = {
      id: "task", title: "First submission", month: "2026-01-01", due_on: "2026-01-02", status: "review",
      reviewer_id: "reviewer", submission_id: "1", files: [], events: [],
    };
    for (const [action, button, confirmation] of [
      ["approve", "Sign off", "Confirm sign-off"],
      ["return", "Request changes", "Return to preparer"],
    ]) {
      // Seed Workspace's route and task state slots so the test can simulate a refresh without effects.
      const state = [{ view: "periods", period: null, task: initialTask.id }];
      state[4] = initialTask;
      reviewRender = { state, index: 0, requests: [] };
      const render = () => {
        reviewRender.index = 0;
        return Workspace({ member: { uid: "reviewer", name: "Nora Reed", role: "reviewer", workspace: "Close" }, user: {}, ownsAccount: () => true });
      };
      const open = findElement(render(), element => element.type === "Button" && [element.props.children].flat().includes(button));
      assert.ok(open);
      open.props.onClick({ currentTarget: {} });
      assert.ok(findElement(render(), element => element.type === "ActionDialog" && element.props.action === confirmation));

      state[4] = { ...initialTask, title: "New submission", submission_id: "2" };
      const refreshed = render();
      assert.ok(findElement(refreshed, element => element.type === "h1" && element.props.children === "New submission"));
      const dialog = findElement(refreshed, element => element.type === "ActionDialog" && element.props.action === confirmation);
      assert.ok(dialog);
      const data = new FormData();
      data.set("note", "Please update the evidence.");
      await dialog.props.submit(data);
      assert.deepEqual(reviewRender.requests, [{
        path: "/api/close/tasks/task",
        data: { action, submissionId: initialTask.submission_id, ...(action === "return" ? { note: data.get("note") } : {}) },
      }]);
    }

    await t.test("an authorized response cannot start a download after the active account changes", async t => {
      const state = [{ view: "periods", period: null, task: initialTask.id }];
      state[4] = { ...initialTask, files: [{ id: "evidence", name: "Evidence.csv", size: 12 }] };
      state[7] = false;
      const response = Promise.withResolvers();
      reviewRender = { state, index: 0, requests: [], evidence: response.promise };
      const auth = { currentUser: { uid: "reviewer" } };
      const user = auth.currentUser;
      const view = Workspace({ member: { uid: user.uid, name: "Nora Reed", role: "reviewer", workspace: "Close" }, user,
        ownsAccount: () => auth.currentUser.uid === user.uid });
      const link = findElement(view, element => element.type === "EvidenceLink");
      assert.ok(link);
      const createDownloadUrl = t.mock.method(URL, "createObjectURL");
      link.props.onClick();
      assert.equal(reviewRender.requests[0].path, "/api/close/tasks/task/evidence/evidence");
      auth.currentUser = { uid: "different" };
      response.resolve(new Blob(["example data"]));
      await setImmediate();
      assert.equal(createDownloadUrl.mock.callCount(), 0);
    });
  } finally {
    reviewRender = undefined;
    hooks.deregister();
  }
});
