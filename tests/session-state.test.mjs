import assert from "node:assert/strict";
import { test } from "node:test";
import { authorizeSession, changeUser } from "../app/ui/session-state.ts";

const first = { uid: "first", email: "first@example.test", verified: true };
const second = { uid: "second", email: "second@example.test", verified: true };
const firstSession = { user: first, member: { uid: first.uid, workspace: "Aster Close" } };
const secondSession = { user: second, member: { uid: second.uid, workspace: "Juniper Close" } };

for (const outcome of ["succeeds", "fails"]) {
  test(`an account switch clears the workspace while the next session lookup waits and then ${outcome}`, async () => {
    let state = authorizeSession({ user: first, session: null }, firstSession);
    assert.equal(state.session.member.workspace, "Aster Close");

    const lookup = Promise.withResolvers();
    const settled = lookup.promise.then(session => {
      state = authorizeSession(state, session);
    });
    state = changeUser(state, second);
    assert.equal(state.user, second);
    assert.equal(state.session, null);
    assert.equal(authorizeSession(state, firstSession).session, null);

    if (outcome === "fails") {
      lookup.reject(new Error("Session lookup failed"));
      await assert.rejects(settled, /Session lookup failed/);
      assert.equal(state.session, null);
    } else {
      lookup.resolve(secondSession);
      await settled;
      assert.equal(state.session.member.workspace, "Juniper Close");
      assert.equal(authorizeSession(state, firstSession).session, secondSession);
    }
  });
}
