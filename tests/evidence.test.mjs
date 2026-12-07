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
  let nextOwner;
  const scopedTask = (_query, [workspace, id, role, uid]) => ({
    rows: workspace === preparer.workspace_id && id === 'task' && role === 'preparer' && uid === task.owner_id ? [{ ...task }] : [],
  });
  const poolQuery = t.mock.method(pg.Pool.prototype, 'query', scopedTask);
  let periodLocked = false;
  const connect = t.mock.method(pg.Pool.prototype, 'connect', async () => ({
    async query(query, args) {
      if (query === 'begin' || query === 'rollback') return;
      if (query.includes('from periods') && query.endsWith('for update')) {
        assert.equal(nextOwner, 'replacement');
        // The reassignment becomes visible when the upload acquires the period lock.
        task.owner_id = nextOwner;
        periodLocked = true;
        return { rows: [{ closed_at: null }] };
      }
      return scopedTask(query, args);
    },
    release() {},
  }));
  const save = t.mock.fn();
  t.mock.method(Storage.prototype, 'bucket', () => ({ file: () => ({ save }) }));

  const request = new Request('https://example.test', {
    method: 'POST',
    headers: { 'x-file-name': 'support.txt' },
    body: new ReadableStream({
      pull(controller) {
        nextOwner = 'replacement';
        controller.enqueue(new Uint8Array([1]));
        controller.close();
      },
    }, { highWaterMark: 0 }),
    duplex: 'half',
  });
  const getReader = t.mock.method(request.body, 'getReader');

  await assert.rejects(uploadEvidence({ ...preparer, uid: 'other-member' }, 'task', request), { status: 404 });
  assert.equal(getReader.mock.callCount(), 0);
  assert.equal(connect.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 0);

  await assert.rejects(uploadEvidence(preparer, 'task', request), { status: 404 });
  assert.equal(poolQuery.mock.callCount(), 2);
  assert.equal(getReader.mock.callCount(), 1);
  assert.equal(periodLocked, true);
  assert.equal(save.mock.callCount(), 0);
});
