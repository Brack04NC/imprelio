import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Le fasce del veicolo rispettano gli orari italiani, la manutenzione e le prenotazioni giornaliere esistenti', async t => {
  const db = await openReferenceSchema('202611180023');
  t.after(() => db.close());
  const [org, actor, stranger, site, client, vehicle, staff] = Array.from({ length: 7 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Impresa di prova')", [org]);
  await db.query("insert into auth.users values ($1,'uno@example.test',now()),($2,'due@example.test',now())", [actor, stranger]);
  await db.query("insert into public.organization_members values ($1,$2,'uno@example.test','coordinator',true)", [org, actor]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query("insert into public.sites (id,organization_id,client_id,name,city,status) values ($1,$2,$3,'Cantiere','Roma','active')", [site, org, client]);
  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  const operation = (id, kind, fields) => db.query('select public.imprelio_operation_write($1,$2)', [org,
    JSON.stringify({ action: 'save', id, kind, fields, title: 'Scheda di prova', status: 'active', lines: [] })]);
  const maintenance = (from = '', to = '') => operation(vehicle, 'article', { category: 'vehicles', maintenance_from: from, maintenance_to: to });
  const legacy = async payload => (await db.query('select public.imprelio_vehicle_assignment_write($1,$2) as result', [org, JSON.stringify(payload)])).rows[0].result;
  const current = async payload => (await db.query('select public.imprelio_vehicle_assignment_write_v2($1,$2) as result', [org, JSON.stringify(payload)])).rows[0].result;
  const save = (periods, changes = {}) => ({ action: 'save', id: randomUUID(), vehicle_id: vehicle, site_id: null, assignee_id: staff, periods, ...changes });
  const fullDay = (start_date, end_date = start_date) => ({ start_date, end_date });
  const hours = (date, start_time, end_time, end_date = date) => ({ start_date: date, end_date, start_time, end_time });
  await signIn(actor);
  await maintenance();
  await operation(staff, 'employee', {});
  const previous = save([fullDay('2026-11-20','2026-11-22')]);
  const before = await legacy(previous);
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/202611180024_fasce_orarie_veicoli.sql', import.meta.url), 'utf8'));
  await db.exec("set time zone 'America/New_York'");
  await signIn(actor);
  assert.deepEqual((await current(previous)).periods, before.periods);
  assert.deepEqual((await legacy(previous)).periods, before.periods);
  await assert.rejects(current(save([hours('2026-11-22','23:30','00:00','2026-11-23')])), { code: '23P01' });

  const day = '2026-11-23';
  const morning = hours(day, '08:00','12:00');
  const afternoon = hours(day, '13:00','17:00');
  const work = save([afternoon, morning], { site_id: site, assignee_id: null });
  const first = await current(work);
  assert.deepEqual(first.periods, [morning, afternoon]);
  assert.deepEqual(await current(work), first);
  await assert.rejects(current(save([hours(day,'11:59','12:00')])), { code: '23P01' });
  const lunch = await current(save([hours(day, '12:00','13:00')]));
  assert.ok(lunch.id);
  await assert.rejects(legacy(save([fullDay(day)])), { code: '23P01' });
  await assert.rejects(legacy(save([hours(day,'17:00','18:00')])), { code: '22023' });
  const allDayEdit = { ...work, periods: [fullDay('2026-12-15')] };
  await assert.rejects(legacy(allDayEdit), { code: 'PT409' });
  const remove = { action: 'remove', id: first.id };
  await assert.rejects(legacy(remove), { code: 'PT409' });

  const edited = await current({ ...work, periods: [morning], expected_updated_at: first.updated_at });
  assert.notEqual(edited.updated_at, first.updated_at);
  await assert.rejects(current({ ...allDayEdit, expected_updated_at: first.updated_at }), { code: 'PT409' });
  await assert.rejects(current({ ...remove, expected_updated_at: first.updated_at }), { code: 'PT409' });
  await assert.rejects(current(remove), { code: 'PT409' });
  assert.equal(await current({ ...remove, expected_updated_at: edited.updated_at }), null);
  assert.equal(await current({ ...remove, expected_updated_at: edited.updated_at }), null);
  await assert.rejects(current({ ...work, expected_updated_at: edited.updated_at }), { code: 'PT409' });

  await current(save([hours('2026-11-27','22:00','00:00','2026-11-28')]));
  await maintenance('2026-11-28','2026-11-29');
  await assert.rejects(current(save([hours('2026-11-29','23:59','00:05','2026-11-30')])), { code: '23P01', message: /manutenzione/ });
  await current(save([hours('2026-11-30','00:00','01:00')]));
  await assert.rejects(maintenance('2026-11-27','2026-11-27'), { code: '23P01', message: /manutenzione/ });
  await maintenance();

  for (const bad of [hours('2026-03-29','02:30','03:30'), hours('2026-10-25','01:30','02:30'),
    hours(day,'20:00','12:00'), hours(day,'13:00','13:00'), hours(day,'12:00','24:00'), hours('2026-02-30','12:00','13:00'),
    { ...fullDay(day), start_time: '08:00' }]) {
    await assert.rejects(current(save([bad])), { code: '22023' });
  }
  await current(save([hours('2026-10-25', '01:00','03:30')]));
  await assert.rejects(current(save([hours('2026-10-25','03:15','03:45')])), { code: '23P01' });
  await assert.rejects(current(save([morning,hours(day,'11:00','12:15')])), { code: '23P01' });
  const adjacent = save([hours('2026-12-01','07:00','08:00'),hours('2026-12-01','08:00','08:30')]);
  assert.deepEqual((await current(adjacent)).periods, adjacent.periods);
  await signIn(stranger);
  await assert.rejects(current(save([fullDay('2026-12-31')])), { code: '42501' });
  await assert.rejects(legacy(save([fullDay('2026-12-31')])), { code: '42501' });
  await db.exec('set role anon');
  await assert.rejects(current(save([fullDay('2026-12-31')])), { code: '42501' });
});
