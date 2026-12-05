import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { weeklyProgramData } from '../lib/weekly-program.ts';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Il Programma conserva più fasce del giorno e applica insieme tutti i controlli', async t => {
  // These legacy writer contracts were exposed through 074. New clients use v6.
  const db = await openReferenceSchema('202611180074');
  t.after(() => db.close());
  const [org, otherOrg, actor, stranger, client, site, secondSite, worker, crew, article, vehicle, spare] = Array.from({ length: 12 }, randomUUID);
  const day = '2026-03-25';
  const secondDay = '2026-03-26';
  const time_slots = [{ start_time: '08:00', end_time: '12:00' }, { start_time: '13:00', end_time: '17:00' }];
  const periods = date => time_slots.map(slot => ({ start_date: date, end_date: date, ...slot }));
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'uno@example.test',now()),($2,'altro@example.test',now())", [actor, stranger]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'uno@example.test','admin',true),($3,$4,'altro@example.test','admin',true)`, [org, actor, otherOrg, stranger]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Piazza Roma','Roma','active'),($1,$4,$3,'Via Torino','Roma','planned')`, [org, site, client, secondSite]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Luca','worker','active','{}','[]'),($1,$3,'Squadra Nord','crew','available','{"team_type":"internal"}','[]'),
    ($1,$4,'Avvitatore','article','active','{"category":"equipment","unit":"pz"}','[]'),
    ($1,$5,'Furgone','article','active','{"category":"vehicles"}','[]'),
    ($1,$6,'Camion','article','active','{"category":"vehicles"}','[]')`, [org, worker, crew, article, vehicle, spare]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  const call = (name, payload) => db.query(`select public.${name}($1,$2) as result`, [org, JSON.stringify(payload)]).then(r => r.rows[0].result);
  const write = payload => call('imprelio_programme_write_v3', payload);
  const read = () => db.query('select public.imprelio_programme_week_v3($1,$2,null) as result', [org, '2026-03-23']).then(r => r.rows[0].result);
  const staff = { action: 'staff_save', site_id: site, assignee_id: worker, work_date: day, time_slots, expected_updated_at: null };
  const saved = await write(staff);
  assert.deepEqual(saved.periods, periods(day));
  await assert.rejects(call('imprelio_programme_write_v2', { ...staff, time_slots: undefined, start_time: '09:00', end_time: '11:00' }), { code: 'PT409' });
  await assert.rejects(call('imprelio_site_staff_assignment_write_v2', { action: 'save', id: saved.id, site_id: site, assignee_id: worker, periods: [periods(day)[0]], expected_updated_at: saved.updated_at }), { code: 'PT409' });
  await write({ ...staff, work_date: secondDay, expected_updated_at: saved.updated_at });
  const current = (await read()).staff[0];
  const edited = await write({ ...staff, action: 'staff_edit', previous_site_id: site, previous_assignee_id: worker, previous_work_date: day,
    time_slots: [{ start_time: '07:00', end_time: '11:00' }, { start_time: '14:00', end_time: '18:00' }], expected_updated_at: current.updated_at });
  assert.deepEqual(edited.periods.filter(p => p.start_date === secondDay), periods(secondDay));
  const bad = { ...staff, assignee_id: crew, time_slots: [{ start_time: '09:00', end_time: '12:00' }, { start_time: '11:00', end_time: '13:00' }] };
  await assert.rejects(write(bad), { code: '23P01' });
  assert.equal((await read()).staff.some(row => row.assignee_id === crew), false);
  await assert.rejects(write({ ...staff, time_slots, start_time: '08:00', end_time: '09:00' }), { code: '22023' });
  await assert.rejects(write({ ...staff, time_slots: [{ start_time: '', end_time: '12:00' }] }), { code: '22023' });
  const equipment = { action: 'equipment_save', id: randomUUID(), site_id: site, assignee_id: worker, article_id: article, quantity: '2', work_date: day, time_slots, expected_updated_at: null };
  const allocated = await write(equipment);
  assert.deepEqual(allocated.time_slots, time_slots);
  assert.equal(allocated.start_time, '08:00');
  assert.deepEqual((await read()).equipment[0].time_slots, time_slots);
  assert.equal(weeklyProgramData(await read(), '2026-03-23').equipment[0].time_slots.length, 2);
  const singleInput = { ...equipment, id: randomUUID(), work_date: secondDay,
    time_slots: null, start_time: '10:00', end_time: '11:00' };
  const single = await write(singleInput);
  assert.equal(single.time_slots, null);
  const legacyChanged = await call('imprelio_programme_write_v2', { ...singleInput,
    start_time: '11:00', end_time: '12:00', expected_updated_at: single.updated_at });
  const changedSingle = (await read()).equipment.find(row => row.id === single.id);
  assert.equal(changedSingle.start_time, '11:00');
  assert.equal(changedSingle.end_time, '12:00');
  assert.equal(changedSingle.time_slots, null);
  assert.notEqual(legacyChanged.updated_at, single.updated_at);
  await assert.rejects(call('imprelio_programme_write_v2', { ...equipment, expected_updated_at: allocated.updated_at, time_slots: undefined, start_time: '08:00', end_time: '10:00' }), { code: 'PT409' });
  const booking = { action: 'vehicle_save', id: randomUUID(), site_id: site, assignee_id: worker, vehicle_id: vehicle, work_date: day, time_slots, expected_updated_at: null };
  const booked = await write(booking);
  assert.deepEqual(booked.periods, periods(day));
  assert.equal(booked.booked_by, 'uno');
  const lunch = await write({ ...booking, id: randomUUID(), site_id: secondSite, assignee_id: crew, add_staff: true,
    time_slots: [{ start_time: '12:00', end_time: '13:00' }] });
  assert.deepEqual(lunch.periods, [{ start_date: day, end_date: day, start_time: '12:00', end_time: '13:00' }]);
  const moved = await write({ ...booking, work_date: secondDay, previous_work_date: day, expected_updated_at: booked.updated_at });
  assert.deepEqual(moved.periods, periods(secondDay));
  await assert.rejects(write({ ...booking, id: randomUUID(), site_id: secondSite, assignee_id: crew, work_date: secondDay, add_staff: true }), { code: '23P01' });
  assert.equal((await read()).staff.some(row => row.assignee_id === crew && row.periods.some(p => p.start_date === secondDay)), false);
  await write({ action: 'vehicle_remove', id: moved.id, work_date: secondDay, expected_updated_at: moved.updated_at });
  assert.equal((await read()).vehicleAssignments.some(row => row.id === moved.id), false);
  const latest = (await read()).staff.find(row => row.assignee_id === worker);
  await write({ action: 'staff_remove', site_id: site, assignee_id: worker, work_date: day, expected_updated_at: latest.updated_at });
  assert.deepEqual((await read()).staff.find(row => row.assignee_id === worker).periods, periods(secondDay));
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [stranger]);
  await assert.rejects(write(staff), { code: '42501' });
});
