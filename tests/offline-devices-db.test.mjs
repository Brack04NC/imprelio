import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('La consultazione offline richiede approvazione e isola i dispositivi per utente e azienda', async t => {
  const db = await openReferenceSchema('202611180033');
  t.after(() => db.close());
  const [org, otherOrg, admin, worker, other] = Array.from({ length: 5 }, randomUUID);
  const browser = 'a'.repeat(64);
  await db.query("insert into public.organizations values ($1, 'Azienda'), ($2, 'Altra azienda')", [org, otherOrg]);
  await db.query('insert into auth.users(id) values ($1),($2),($3)', [admin, worker, other]);
  await db.query(`insert into public.organization_members(organization_id,user_id,role,email)
    values ($1,$3,'admin','admin@example.test'),($1,$4,'coordinator','worker@example.test'),($2,$5,'admin','other@example.test')`,
  [org, otherOrg, admin, worker, other]);
  async function actor(id) {
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  }
  async function manage(action, device = null, label = null, hash = null) {
    return (await db.query('select public.imprelio_pwa_offline_manage($1,$2,$3,$4,$5) as id',
      [org, action, device, label, hash])).rows[0].id;
  }
  await actor(worker);
  await assert.rejects(manage('enable'), { code: '42501' });
  await assert.rejects(manage('request', null, 'Telefono', browser), { code: '42501' });
  await actor(admin);
  await manage('enable');
  await actor(worker);
  const device = await manage('request', null, 'Telefono', browser);
  assert.equal(await manage('request', null, 'Telefono', browser), device);
  await assert.rejects(manage('approve', device), { code: '42501' });
  await assert.rejects(db.query("update public.pwa_offline_devices set state='approved' where id=$1", [device]), { code: '42501' });
  await actor(other);
  assert.equal((await db.exec('select * from public.pwa_offline_devices'))[0].rows.length, 0);
  await assert.rejects(manage('approve', device), { code: '42501' });
  await actor(admin);
  await manage('approve', device);
  assert.equal((await db.exec('select state from public.pwa_offline_devices'))[0].rows[0].state, 'approved');
  await manage('disable');
  await manage('enable');
  assert.equal((await db.exec('select state from public.pwa_offline_devices'))[0].rows[0].state, 'revoked');
  await assert.rejects(manage('approve', device), { code: 'P0002' });
});
