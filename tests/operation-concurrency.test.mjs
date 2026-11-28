import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { localOperations, updateLocalOperation } from '../lib/operations-demo.ts';
import { OperationConflict } from '../lib/operation-types.ts';
import { validateOperation } from '../lib/operations.ts';

function article(id, version, fields) {
  return validateOperation({
    action: 'save', id, kind: 'article', title: 'Telaio ponteggio', status: 'active', site_id: null,
    record_date: null, fields: { category: 'materials', unit: 'pz', ...fields }, expected_updated_at: version,
  });
}

test('La demo conserva la scorta minima dopo un salvataggio da una scheda già superata', t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  const today = '2026-11-28';
  const initial = localOperations(today, 'magazzino').find(row => row.fields.code === 'MAT-001');
  const current = () => localOperations(today, 'magazzino').find(record => record.id === initial.id);
  const first = updateLocalOperation(today, article(initial.id, initial.updated_at, { stock_min: '99' }));
  assert.notEqual(first.updated_at, initial.updated_at);
  assert.throws(() => updateLocalOperation(today, article(initial.id, initial.updated_at, { stock_min: '20', notes: 'Nota nuova' })), OperationConflict);
  assert.throws(() => updateLocalOperation(today, article(initial.id, null, { stock_min: '20' })), OperationConflict);
  assert.equal(current().fields.stock_min, '99');
  assert.equal(current().fields.notes, '');
  updateLocalOperation(today, article(initial.id, first.updated_at, { stock_min: '99', notes: 'Nota nuova' }));
  assert.equal(current().fields.stock_min, '99');
  assert.equal(current().fields.notes, 'Nota nuova');
});

test('PostgreSQL impedisce che due membri sovrascrivano la stessa revisione', async t => {
  const db = await openReferenceSchema('202611180045');
  t.after(() => db.close());
  const [org, admin, coordinator, item, freshItem] = Array.from({ length: 5 }, randomUUID);
  await db.query('insert into public.organizations(id, name) values ($1, $2)', [org, 'Collaudo magazzino']);
  await db.query(`insert into auth.users (id, email) values ($1, 'admin@example.test'), ($2, 'coordinator@example.test')`, [admin, coordinator]);
  await db.query(`
    insert into public.organization_members (organization_id, user_id, email, role, active)
    values ($1, $2, 'admin@example.test', 'admin', true), ($1, $3, 'coordinator@example.test', 'coordinator', true)
  `, [org, admin, coordinator]);
  await db.exec('set role authenticated');
  const signIn = user => db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  const write = async (payload, procedure = 'imprelio_operation_write_checked') =>
    (await db.query(`select public.${procedure}($1, $2) as record`, [org, JSON.stringify(payload)])).rows[0].record;

  await signIn(admin);
  const initial = await write(article(item, null, { stock_min: '20' }));
  const first = await write(article(item, initial.updated_at, { stock_min: '99' }));
  assert.notEqual(first.updated_at, initial.updated_at);

  await signIn(coordinator);
  await assert.rejects(write(article(item, initial.updated_at, { stock_min: '20', notes: 'Nota nuova' })), { code: 'PT409' });
  const { expected_updated_at: _, ...legacy } = article(item, null, { stock_min: '20' });
  await assert.rejects(write(legacy, 'imprelio_operation_write'), { code: 'PT409' });
  await write({ ...legacy, id: freshItem }, 'imprelio_operation_write');
  const second = await write(article(item, first.updated_at, { stock_min: '99', notes: 'Nota nuova' }));
  assert.equal(second.fields.stock_min, '99');
  assert.equal(second.fields.notes, 'Nota nuova');
  assert.equal((await write({ action: 'archive', id: item, kind: 'article' })).archived, true);
  assert.equal((await write({ action: 'restore', id: item, kind: 'article' })).archived, false);

  await db.exec('reset role');
  await db.query('update public.organization_members set active = false where user_id = $1', [coordinator]);
  await db.exec('set role authenticated');
  await assert.rejects(write(article(item, second.updated_at, { stock_min: '1' })), { code: '42501' });
});
