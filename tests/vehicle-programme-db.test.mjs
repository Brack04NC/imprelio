import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { validateVehicleAssignment } from '../lib/vehicle-assignments.ts';

test('La convalida ammette cantiere e utilizzatore insieme e richiede almeno una destinazione', () => {
  const input = {
    action: 'save', id: randomUUID(), vehicle_id: randomUUID(),
    site_id: randomUUID(), assignee_id: randomUUID(),
    periods: [{ start_date: '2026-11-30', end_date: '2026-11-30' }], expected_updated_at: null,
  };
  assert.deepEqual(validateVehicleAssignment(input), input);
  assert.throws(() => validateVehicleAssignment({ ...input, site_id: null, assignee_id: null }), /Seleziona/);
});

test('Il database conserva le assegnazioni veicolo con cantiere e utilizzatore da entrambi i moduli', async t => {
  const db = await openReferenceSchema('202611180047');
  t.after(() => db.close());
  await db.exec(await readFile(new URL('../supabase/migrations/202611180049_veicoli_cantiere_utilizzatore.sql', import.meta.url), 'utf8'));

  const [org, otherOrg, actor, stranger, site, otherSite, vehicle, worker, otherWorker, client, otherClient] =
    Array.from({ length: 11 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'uno@example.test',now()),($2,'due@example.test',now())", [actor, stranger]);
  await db.query(`insert into public.organization_members values
    ($1,$2,'uno@example.test','coordinator',true),($3,$4,'due@example.test','admin',true)`, [org, actor, otherOrg, stranger]);
  await db.query(`insert into public.clients (organization_id,id,name) values
    ($1,$2,'Cliente'),($3,$4,'Altro cliente')`, [org, client, otherOrg, otherClient]);
  await db.query(`insert into public.sites (organization_id,id,name,city,status,client_id) values
    ($1,$2,'Cantiere','Roma','active',$3),($4,$5,'Altro cantiere','Roma','active',$6)`, [org, site, client, otherOrg, otherSite, otherClient]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Mezzo','article','active','{"category":"vehicles","maintenance_from":"2026-12-03","maintenance_to":"2026-12-04"}','[]'),
    ($1,$3,'Operaio','worker','active','{}','[]'),($4,$5,'Altro operaio','worker','active','{}','[]')`, [org, vehicle, worker, otherOrg, otherWorker]);

  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  };
  const write = async (version, payload) => (await db.query(
    `select public.imprelio_vehicle_assignment_write${version}($1,$2) as result`, [org, JSON.stringify(payload)],
  )).rows[0].result;
  const day = date => ({ start_date: date, end_date: date });
  const save = (date, overrides = {}) => ({
    action: 'save', id: randomUUID(), vehicle_id: vehicle, site_id: site, assignee_id: worker,
    periods: [day(date)], expected_updated_at: null, ...overrides,
  });

  await signIn(actor);
  const old = await write('_v2', save('2026-11-28', { site_id: null }));
  assert.equal(old.assignee_id, worker);
  assert.equal(old.site_id, null);

  const request = save('2026-11-30');
  const booking = await write('_v3', request);
  assert.equal(booking.site_id, site);
  assert.equal(booking.assignee_id, worker);
  assert.deepEqual(await write('_v3', request), booking);
  assert.deepEqual((await db.query('select site_id,assignee_id from public.vehicle_assignments where id=$1', [booking.id])).rows,
    [{ site_id: site, assignee_id: worker }]);

  for (const previousVersion of ['', '_v2']) {
    await assert.rejects(write(previousVersion, { ...request, assignee_id: null, expected_updated_at: booking.updated_at }), { code: 'PT409' });
    await assert.rejects(write(previousVersion, { action: 'remove', id: booking.id, expected_updated_at: booking.updated_at }), { code: 'PT409' });
    await assert.rejects(write(previousVersion, save('2026-12-02')), { code: '22023' });
  }
  await assert.rejects(write('_v3', save('2026-11-30', { site_id: null })), { code: '23P01' });
  await assert.rejects(write('_v3', save('2026-12-03')), { code: '23P01', message: /manutenzione/ });
  await assert.rejects(write('_v3', save('2026-12-02', { site_id: otherSite })), { code: 'P0002' });
  await assert.rejects(write('_v3', save('2026-12-02', { assignee_id: otherWorker })), { code: 'P0002' });
  await assert.rejects(write('_v3', save('2026-12-02', { site_id: null, assignee_id: null })), { code: '22023' });

  const hours = { ...day('2026-11-30'), start_time: '13:00', end_time: '16:00' };
  const edited = await write('_v3', { ...request, periods: [hours], expected_updated_at: booking.updated_at });
  assert.equal(edited.site_id, site);
  assert.equal(edited.assignee_id, worker);
  assert.deepEqual(edited.periods, [hours]);
  await assert.rejects(write('_v3', { ...request, expected_updated_at: booking.updated_at }), { code: 'PT409' });

  await signIn(stranger);
  assert.deepEqual((await db.query('select id from public.vehicle_assignments')).rows, []);
  await assert.rejects(write('_v3', save('2026-12-02')), { code: '42501' });
});
