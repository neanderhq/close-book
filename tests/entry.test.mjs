import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { compileFunction } from "node:vm";
import ts from "typescript";
import * as sessionState from "../app/ui/session-state.ts";

const entrySource = readFileSync(new URL("../app/ui/entry.tsx", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(entrySource, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
});
const loadEntry = compileFunction(outputText, ["exports", "require", "location"]);

const first = { uid: "first", email: "first@example.test" };
const second = { uid: "second", email: "second@example.test" };
const firstSession = { user: { ...first, verified: true }, member: { workspace: "Aster Close" } };
const secondSession = { user: { ...second, verified: true }, member: { workspace: "Juniper Close" } };

function findElement(element, predicate) {
  if (Array.isArray(element)) {
    for (const child of element) {
      const match = findElement(child, predicate);
      if (match) return match;
    }
  } else if (element?.props) {
    if (predicate(element)) return element;
    return findElement(element.props.children, predicate);
  }
}

async function mountEntry() {
  const auth = { currentUser: null };
  const hooks = [];
  const effects = [];
  const requests = [];
  const signOuts = [];
  let hook = 0;
  let onTokenChanged;
  const jsx = (type, props, key) => ({ type, props, key });
  // Stub external effects and keep the JSX returned by Entry available for assertions.
  const modules = {
    react: {
      useState(initial) {
        const slot = hook++;
        if (!(slot in hooks)) hooks[slot] = initial;
        return [hooks[slot], update => {
          hooks[slot] = typeof update === "function" ? update(hooks[slot]) : update;
        }];
      },
      useRef(initial) {
        const slot = hook++;
        return hooks[slot] ??= { current: initial };
      },
      useEffect(effect) {
        const slot = hook++;
        if (slot in hooks) return;
        hooks[slot] = effect;
        effects.push(effect);
      },
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@firebase/auth": {
      onIdTokenChanged(_auth, listener) { onTokenChanged = listener; },
      async signOut(client) { signOuts.push(client.currentUser); },
    },
    "lucide-react": { BookOpenCheck: "BookOpenCheck" },
    "@/components/ui/button": { Button: "Button" },
    "@/components/ui/card": { Card: "Card", CardContent: "CardContent", CardDescription: "CardDescription", CardHeader: "CardHeader", CardTitle: "CardTitle" },
    "@/components/ui/input": { Input: "Input" },
    "@/components/ui/label": { Label: "Label" },
    "@/components/ui/alert": { Alert: "Alert", AlertDescription: "AlertDescription" },
    "./identity": {
      loadAuth: async () => auth,
      api(path, user, body) {
        const response = Promise.withResolvers();
        requests.push({ path, user, body, ...response });
        return response.promise;
      },
      publicError: cause => cause.message,
    },
    "./session-state": sessionState,
    "./workspace": { Workspace: "Workspace" },
  };
  const exports = {};
  loadEntry(exports, name => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected Entry import ${name}`);
    return modules[name];
  }, { hash: "" });
  const render = () => {
    hook = 0;
    return exports.Entry();
  };
  render();
  for (const effect of effects.splice(0)) effect();
  await setImmediate();
  return {
    render, requests, signOuts,
    setCurrentUser(user) { auth.currentUser = user; },
    emit(user) {
      auth.currentUser = user;
      onTokenChanged(user);
      return requests.at(-1);
    },
  };
}

const workspaceIn = tree => findElement(tree, element => element.type === "Workspace");

test("Entry immediately revokes workspace download authority when Firebase changes accounts", async () => {
  const entry = await mountEntry();
  entry.emit(first).resolve(firstSession);
  await setImmediate();
  const workspace = workspaceIn(entry.render());
  assert.equal(workspace.props.ownsAccount(), true);

  entry.setCurrentUser(second);
  assert.equal(workspaceIn(entry.render()).props.user.uid, first.uid);
  assert.equal(workspace.props.ownsAccount(), false);
});

test("Entry ignores a stale workspace sign-out before the token listener observes an account switch", async () => {
  const entry = await mountEntry();
  entry.emit(first).resolve(firstSession);
  await setImmediate();
  const workspace = workspaceIn(entry.render());

  entry.setCurrentUser(second);
  await workspace.props.leave();
  assert.deepEqual(entry.signOuts, []);

  entry.emit(second).resolve(secondSession);
  await setImmediate();
  await workspaceIn(entry.render()).props.leave();
  assert.deepEqual(entry.signOuts, [second]);
});

for (const outcome of ["succeeds", "fails"]) {
  test(`Entry removes the previous workspace while the next account lookup waits and then ${outcome}`, async () => {
    const entry = await mountEntry();
    entry.emit(first).resolve(firstSession);
    await setImmediate();
    const workspace = workspaceIn(entry.render());
    assert.equal(workspace.props.member, firstSession.member);
    assert.equal(workspace.key, first.uid);

    const refresh = entry.emit(first);
    assert.equal(workspaceIn(entry.render()).props.member, firstSession.member);
    const next = entry.emit(second);
    const staleLeave = workspace.props.leave();
    assert.equal(workspaceIn(entry.render()), undefined);
    await staleLeave;
    assert.deepEqual(entry.signOuts, []);

    refresh.resolve(firstSession);
    await setImmediate();
    const waiting = entry.render();
    assert.equal(waiting.props.title, "Opening Neander Month-End Close");
    assert.equal(workspaceIn(waiting), undefined);

    if (outcome === "fails") {
      next.reject(new Error("Session lookup failed"));
      await setImmediate();
      const view = entry.render();
      assert.equal(view.props.title, "Workspace unavailable");
      assert.equal(workspaceIn(view), undefined);
    } else {
      next.resolve(secondSession);
      await setImmediate();
      const nextWorkspace = workspaceIn(entry.render());
      assert.equal(nextWorkspace.props.member, secondSession.member);
      assert.equal(nextWorkspace.key, second.uid);
    }
  });
}

test("Entry rejects stale account handlers and discards pending action errors after a switch", async () => {
  const entry = await mountEntry();
  entry.emit(first).resolve({ user: { ...first, verified: false }, member: null });
  await setImmediate();
  const resend = findElement(entry.render(), element => element.props.children === "Resend verification email");
  resend.props.onClick();
  const verification = entry.requests.at(-1);
  assert.equal(verification.user, first);
  assert.deepEqual(verification.body, { action: "verify" });

  const next = entry.emit(second);
  resend.props.onClick();
  assert.equal(entry.requests.at(-1), next);
  next.resolve({ user: { ...second, verified: false }, member: null });
  verification.reject(new Error("Previous verification failed"));
  await setImmediate();

  const view = entry.render();
  assert.match(view.props.description, /second@example\.test/);
  assert.equal(findElement(view, element => element.props.message === "Previous verification failed"), undefined);
  assert.equal(findElement(view, element => element.props.children === "Resend verification email").props.disabled, false);
});
