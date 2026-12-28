import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { Storage } from '@google-cloud/storage';
import pg from 'pg';

test('evidence upload checks the assignment before reading and again under the period lock', async t => {
  const server = new URL('../server/', import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL?.startsWith(server)) {
        if (specifier === '@/lib/close') specifier = new URL('../lib/close.ts', import.meta.url).href;
        if (specifier.startsWith('./')) specifier += '.ts';
      }
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { uploadEvidence } = await import('../server/evidence.ts');

  const env = process.env;
  process.env = { ...env, DATABASE_URL: 'postgresql://unused/unused', NEANDER_STORAGE_BUCKET: 'test-evidence' };
  t.after(() => { process.env = env; });

  const preparer = { uid: 'preparer', workspace_id: 'workspace', role: 'preparer' };
  const task = { period_id: 'period', owner_id: preparer.uid, status: 'open', closed_at: null };
  let pendingTaskChange;
  const scopedTask = (query, [workspace, id, role, uid]) => {
    assert.match(query, /\bwhere\s+t\.workspace_id\s*=\s*\$1\b/i);
    assert.match(query, /\band\s+\(\s*\(\s*\$3\s*=\s*'controller'\s*\)\s+or\s+t\.owner_id\s*=\s*\$4\s+or\s+t\.reviewer_id\s*=\s*\$4\s*\)\s*$/i);
    const visible = role === 'controller' || uid === task.owner_id;
    return { rows: workspace === preparer.workspace_id && id === 'task' && visible ? [{ ...task }] : [] };
  };
  const poolQuery = t.mock.method(pg.Pool.prototype, 'query', scopedTask);
  let periodLocks = 0;
  const connect = t.mock.method(pg.Pool.prototype, 'connect', async () => ({
    async query(query, args) {
      if (query === 'begin' || query === 'rollback') return;
      if (query.includes('from periods') && query.endsWith('for update nowait')) {
        assert.ok(pendingTaskChange);
        // The concurrent task change becomes visible when the upload acquires the period lock.
        Object.assign(task, pendingTaskChange);
        pendingTaskChange = undefined;
        periodLocks += 1;
        return { rows: [{ closed_at: null }] };
      }
      return scopedTask(query, args);
    },
    release() {},
  }));
  const save = t.mock.fn();
  t.mock.method(Storage.prototype, 'bucket', () => ({ file: () => ({ save }) }));

  const makeRequest = change => new Request('https://example.test', {
    method: 'POST',
    headers: { 'x-file-name': 'support.txt' },
    body: new ReadableStream({
      pull(controller) {
        pendingTaskChange = change;
        controller.enqueue(new Uint8Array([1]));
        controller.close();
      },
    }, { highWaterMark: 0 }),
    duplex: 'half',
  });
  const request = makeRequest({ owner_id: 'replacement' });
  const getReader = t.mock.method(request.body, 'getReader');

  await assert.rejects(uploadEvidence({ ...preparer, uid: 'other-member' }, 'task', request), { status: 404 });
  await assert.rejects(uploadEvidence({ ...preparer, uid: 'controller', role: 'controller' }, 'task', request), { status: 403 });
  assert.equal(getReader.mock.callCount(), 0);
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 0);

  const crossWorkspaceRequest = makeRequest({});
  const crossWorkspaceReader = t.mock.method(crossWorkspaceRequest.body, 'getReader');
  await assert.rejects(uploadEvidence({ ...preparer, workspace_id: 'other-workspace' }, 'task', crossWorkspaceRequest), { status: 404 });
  assert.equal(crossWorkspaceReader.mock.callCount(), 0);
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 0);

  for (const [label, state] of [
    ['task already in review', { status: 'review', closed_at: null }],
    ['period already closed', { status: 'open', closed_at: '2026-01-31T00:00:00Z' }],
  ]) {
    Object.assign(task, state);
    const conflictRequest = makeRequest({});
    const conflictReader = t.mock.method(conflictRequest.body, 'getReader');
    await assert.rejects(uploadEvidence(preparer, 'task', conflictRequest), { status: 409 }, label);
    assert.equal(conflictReader.mock.callCount(), 0, label);
    assert.equal(connect.mock.callCount(), 0, label);
    assert.equal(save.mock.callCount(), 0, label);
  }
  Object.assign(task, { status: 'open', closed_at: null });

  await assert.rejects(uploadEvidence(preparer, 'task', request), { status: 404 });
  assert.equal(poolQuery.mock.callCount(), 6);
  assert.equal(getReader.mock.callCount(), 1);
  assert.equal(periodLocks, 1);
  assert.equal(save.mock.callCount(), 0);

  task.owner_id = preparer.uid;
  const reviewRequest = makeRequest({ status: 'review' });
  const reviewReader = t.mock.method(reviewRequest.body, 'getReader');
  await assert.rejects(uploadEvidence(preparer, 'task', reviewRequest), { status: 409 });
  assert.equal(reviewReader.mock.callCount(), 1);
  assert.equal(periodLocks, 2);
  assert.equal(save.mock.callCount(), 0);
});
