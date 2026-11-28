import assert from 'node:assert/strict';
import test from 'node:test';
import { createConnectionCheck } from '../lib/pwa-connection.ts';

test('ten navigations reuse a scoped health check and online events share one pending request', async () => {
  let now = 0, requests = 0;
  const connection = createConnectionCheck(value => value.ok, () => now);
  const load = async () => { requests++; return { ok: true }; };
  for (let i = 0; i < 10; i++) await connection.check('session/org/role', load);
  assert.equal(requests, 1);
  connection.invalidate();
  await Promise.all(Array.from({ length: 3 }, () => connection.check('session/org/role', load, true)));
  assert.equal(requests, 2);
  now += 30_000;
  await connection.check('session/org/role', load);
  assert.equal(requests, 3);
  await connection.check('other', load);
  assert.equal(requests, 4);
});

test('logout and tenant changes discard late results; failed or disabled checks are retried', async () => {
  const connection = createConnectionCheck(value => value === 'keep');
  let release;
  const late = connection.check('tenant-a', () => new Promise(resolve => { release = resolve; }));
  await Promise.resolve();
  assert.equal(await connection.check('tenant-b', async () => 'keep'), 'keep');
  release('keep');
  await assert.rejects(late, { name: 'AbortError' });
  connection.invalidate();
  await assert.rejects(connection.check('tenant-b', async () => { throw new Error('503'); }), /503/);
  assert.equal(await connection.check('tenant-b', async () => 'off'), 'off');
  assert.equal(await connection.check('tenant-b', async () => 'new'), 'new');
});

test('catalogue updates retain authorized copies, withdrawals lock them and role changes remove them', async () => {
  const { applyCopyAccess } = await import('../lib/pwa-offline-client.ts');
  const copy = { schema: 2, accountId: 'account', role: 'admin', scopeRevision: 'permissions', catalogScopes: ['edition-a'],
    id: 'device', updatedAt: 'generation-time' };
  const changes = [];
  const vault = {
    blockVault: async (...args) => { changes.push(['lock', ...args]); },
    deleteVault: async (...args) => { changes.push(['delete', ...args]); },
  };
  const access = { accountId: 'account', role: 'admin', scopeRevision: 'permissions', catalogScopes: ['edition-a', 'edition-b'] };
  assert.equal(await applyCopyAccess(vault, copy, access), true);
  assert.deepEqual(changes, []);
  assert.equal(await applyCopyAccess(vault, copy, { ...access, catalogScopes: ['edition-b'] }), false);
  assert.equal(await applyCopyAccess(vault, copy, { ...access, role: 'coordinator' }), false);
  assert.deepEqual(changes, [['lock', 'device', 'generation-time'], ['delete', 'device', 'generation-time']]);
});
