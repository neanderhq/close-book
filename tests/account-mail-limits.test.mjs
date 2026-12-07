import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admitAccountMail } from '../server/account-mail-limits.ts';

function rateLimits(entries) {
  let rows = new Map(entries);
  let savepoint;
  return {
    async query(sql, [key, limit = 1] = []) {
      if (sql.startsWith('savepoint ')) {
        savepoint = new Map(rows);
        return;
      }
      if (sql.startsWith('rollback to savepoint ')) {
        rows = savepoint;
        return;
      }
      if (sql.startsWith('delete ')) return;
      assert.match(sql, /^insert into mail_rate_limits/);
      const attempts = rows.get(key) ?? 0;
      if (attempts >= limit) return { rowCount: 0 };
      rows.set(key, attempts + 1);
      return { rowCount: 1 };
    },
  };
}

test('a recipient on cooldown leaves reset capacity for another recipient', async () => {
  const client = rateLimits([['account-email-budget:reset', 19], ['first-recipient', 1]]);
  assert.equal(await admitAccountMail(client, 'reset', 'first-recipient', 'source'), false);
  assert.equal(await admitAccountMail(client, 'reset', 'first-recipient', 'source'), false);
  assert.equal(await admitAccountMail(client, 'reset', 'second-recipient', 'source'), true);
});

test('reset admission preserves the verification budget', async () => {
  const client = rateLimits([['account-email-budget:reset', 19], ['source', 10]]);
  assert.equal(await admitAccountMail(client, 'reset', 'first-recipient', 'source'), false);
  assert.equal(await admitAccountMail(client, 'reset', 'first-recipient', 'other-source'), true);
  assert.equal(await admitAccountMail(client, 'reset', 'second-recipient', 'other-source'), false);
  assert.equal(await admitAccountMail(client, 'verify', 'verification-recipient', 'source'), true);
});
