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

test('I ruoli operativi richiedono un dispositivo personale approvato nell’azienda corretta', async t => {
  const db = await openReferenceSchema('202611180084');
  t.after(() => db.close());
  const [org, otherOrg, admin, foreman, manager, accounting, foreignAdmin] = Array.from({ length: 7 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Azienda'),($2,'Altra azienda')", [org, otherOrg]);
  await db.query('insert into auth.users(id) select unnest($1::uuid[])', [[admin, foreman, manager, accounting, foreignAdmin]]);
  await db.query(`insert into public.organization_members(organization_id,user_id,role,email)
    values ($1,$3,'admin','admin@example.test'),($1,$4,'foreman','foreman@example.test'),
      ($1,$5,'site_manager','manager@example.test'),($1,$6,'accounting','accounting@example.test'),
      ($2,$7,'admin','foreign@example.test')`, [org, otherOrg, admin, foreman, manager, accounting, foreignAdmin]);

  async function actor(id) {
    await db.exec('reset role; set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  }
  async function manage(action, device = null, hash = null, organization = org) {
    return (await db.query('select public.imprelio_pwa_offline_manage($1,$2,$3,$4,$5) as id',
      [organization, action, device, 'Telefono', hash])).rows[0].id;
  }
  const devices = async () => (await db.query('select id,state,revision from public.pwa_offline_devices where organization_id = $1 order by id', [org])).rows;
  const policies = async () => (await db.query('select enabled from public.pwa_offline_policies where organization_id = $1', [org])).rows;

  await actor(admin);
  await manage('enable');
  await actor(foreman);
  assert.deepEqual(await policies(), [{ enabled: true }]);
  const device = await manage('request', null, 'a'.repeat(64));
  assert.equal(await manage('request', null, 'a'.repeat(64)), device);
  assert.equal((await devices())[0].state, 'pending');
  await assert.rejects(manage('approve', device), { code: '42501' });
  await assert.rejects(manage('disable'), { code: '42501' });

  await actor(manager);
  const managerDevice = await manage('request', null, 'b'.repeat(64));
  assert.deepEqual((await devices()).map(row => row.id), [managerDevice]);
  await assert.rejects(manage('revoke', device), { code: 'P0002' });
  await actor(accounting);
  assert.deepEqual(await devices(), []);
  assert.deepEqual(await policies(), []);
  await assert.rejects(manage('request', null, 'c'.repeat(64)), { code: '42501' });
  await actor(foreignAdmin);
  await manage('enable', null, null, otherOrg);
  assert.deepEqual(await devices(), []);
  assert.deepEqual(await policies(), []);
  await assert.rejects(manage('approve', device), { code: '42501' });
  await assert.rejects(manage('approve', device, null, otherOrg), { code: 'P0002' });

  await actor(admin);
  assert.equal((await devices()).length, 2);
  await manage('approve', device);
  await actor(foreman);
  const [approved] = await devices();
  assert.equal(approved.id, device);
  assert.equal(approved.state, 'approved');
  await manage('revoke', device);
  const [revoked] = await devices();
  assert.equal(revoked.state, 'revoked');
  assert.notEqual(revoked.revision, approved.revision);
  const replacement = await manage('request', null, 'a'.repeat(64));
  assert.notEqual(replacement, device);

  await db.exec('reset role');
  await db.query("update public.organization_members set role = 'accounting' where organization_id = $1 and user_id = $2", [org, foreman]);
  await actor(foreman);
  assert.deepEqual(await devices(), []);
  await assert.rejects(manage('request', null, 'a'.repeat(64)), { code: '42501' });
  await actor(admin);
  await assert.rejects(manage('approve', replacement), { code: 'P0002' });
  await manage('revoke', replacement);
  assert.equal((await devices()).find(row => row.id === replacement).state, 'revoked');
});
