import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { scheduleBlockFailure } from '../lib/schedule-block.ts';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Calendar and Programma block absent staff, unavailable assets, maintenance and real concurrent stock shortages', async t => {
  const db = await openReferenceSchema('202611180068');
  t.after(() => db.close());
  const [org, customer, admin, foreman, first, second, worker, colleague, crew, article, inactive, truck, broken] =
    Array.from({ length: 13 }, randomUUID);

  await db.query("insert into public.organizations values ($1,'Imprelio')", [org]);
  await db.query("insert into auth.users values ($1,'admin@example.test',now()),($2,'foreman@example.test',now())", [admin, foreman]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, customer]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Primo cantiere','Roma','active'),($1,$4,$3,'Secondo cantiere','Roma','active')`, [org, first, customer, second]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active,site_ids) values
    ($1,$2,'admin@example.test','admin',true,'{}'),($1,$3,'foreman@example.test','foreman',true,array[$4]::uuid[])`,
    [org, admin, foreman, first]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Anna','worker','active','{}','[]'),($1,$3,'Giulio','worker','active','{}','[]'),
    ($1,$4,'Squadra Nord','crew','available','{"team_type":"internal"}','[]'),
    ($1,$5,'Avvitatore','article','active','{"category":"equipment","unit":"pz"}','[]'),
    ($1,$6,'Demolitore','article','inactive','{"category":"equipment","unit":"pz"}','[]'),
    ($1,$7,'Autogru','article','active','{"category":"vehicles","maintenance_from":"2026-12-03","maintenance_to":"2026-12-04"}','[]'),
    ($1,$8,'Furgone','article','inactive','{"category":"vehicles"}','[]')`, [org, worker, colleague, crew, article, inactive, truck, broken]);
  await db.query('insert into public.crew_memberships (organization_id,id,crew_id,person_id,start_date) values ($1,$2,$3,$4,$5)',
    [org, randomUUID(), crew, worker, '2026-12-01']);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,record_date,fields,lines)
    values ($1,$2,'Carico avvitatori','movement','recorded',$3,$4,'[]')`,
    [org, randomUUID(), '2026-12-01', { article_id: article, direction: 'in', quantity: '2' }]);

  const day = '2026-12-03';
  const stockDay = '2026-12-12';
  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  async function write(name, payload) {
    return (await db.query('select public.' + name + '($1,$2) as result', [org, JSON.stringify(payload)])).rows[0].result;
  }
  const staff = (site_id, assignee_id, work_date, start_time = '09:00', end_time = '11:00') => ({
    action: 'staff_save', site_id, assignee_id, work_date, start_time, end_time, expected_updated_at: null,
  });
  const job = (overrides = {}) => ({
    action: 'job', id: randomUUID(), site_id: first, due_date: day, time: '10:00', end_time: '11:00',
    kind: 'assembly', zone: 'Zona A', notes: '', status: 'scheduled', ...overrides,
  });
  const programme = payload => write('imprelio_programme_write_v6', payload);
  const calendar = payload => write('imprelio_write', payload);
  const equipment = (assignee_id, start_time, end_time, overrides = {}) => ({
    action: 'equipment_save', id: randomUUID(), site_id: second, assignee_id, work_date: stockDay,
    start_time, end_time, article_id: article, quantity: '1', expected_updated_at: null, ...overrides,
  });
  const vehicle = (vehicle_id, overrides = {}) => ({
    action: 'vehicle_save', id: randomUUID(), site_id: second, assignee_id: crew, work_date: day,
    start_time: '10:00', end_time: '11:00', vehicle_id, expected_updated_at: null, ...overrides,
  });
  async function rejection(promise, code) {
    const error = await promise.then(() => null, failure => failure);
    assert.equal(error?.code, code, error?.message);
    return error;
  }
  async function blocked(promise) {
    const error = await rejection(promise, 'PZ068');
    const parsed = scheduleBlockFailure({ code: error.code, details: error.detail });
    assert.ok(parsed);
    return parsed;
  }
  const absent = (date, kind) => write('imprelio_attendance_write', {
    action: 'save', id: randomUUID(), person_id: worker, work_date: date, kind,
    start_time: '09:30', end_time: '10:30', workplace: null, site_id: null, expected_updated_at: null,
  });

  await signIn(admin);
  await programme(staff(second, crew, day));
  const pending = job({ assignee_ids: [worker] });
  const warning = await rejection(calendar(pending), 'P0420');
  await absent(day, 'sick');
  assert.deepEqual(await blocked(calendar({ ...pending, confirm_conflicts: JSON.parse(warning.detail).token })), {
    resource_name: 'Anna', resource_kind: 'person', reason: 'absence', work_date: day,
    start_time: '09:30', end_time: '10:30', absence_kind: 'sick',
  });
  assert.equal((await blocked(programme(equipment(crew, '10:00', '11:00', { work_date: day })))).reason, 'absence');
  const adjacent = job({ time: '10:30', end_time: '11:00', assignee_ids: [worker] });
  const adjacentWarning = await rejection(calendar(adjacent), 'P0420');
  await calendar({ ...adjacent, confirm_conflicts: JSON.parse(adjacentWarning.detail).token });
  await calendar(job({ time: null, end_time: null })); // A plain reminder is allowed.
  assert.equal((await blocked(calendar(job({ time: null, end_time: null, assignee_ids: [worker] })))).reason, 'absence');
  for (const [offset, kind] of ['vacation', 'leave', 'rest', 'other'].entries()) {
    const date = '2026-12-0' + (offset + 5);
    await absent(date, kind);
    const blockedBoth = await Promise.all([
      blocked(calendar(job({ due_date: date, assignee_ids: [crew] }))),
      blocked(programme(staff(first, crew, date))),
    ]);
    assert.deepEqual(blockedBoth.map(row => row.absence_kind), [kind, kind]);
  }

  const hardTruck = await blocked(calendar(job({ vehicle_ids: [truck] })));
  assert.equal(hardTruck.reason, 'maintenance');
  assert.equal(hardTruck.maintenance_to, '2026-12-04');
  assert.equal((await blocked(programme(vehicle(truck, { start_time: '10:30' })))).maintenance_from, '2026-12-03');
  assert.equal((await blocked(calendar(job({ vehicle_ids: [broken] })))).reason, 'unavailable');
  assert.equal((await blocked(programme(vehicle(broken, { start_time: '10:30' })))).reason, 'unavailable');
  assert.equal((await blocked(calendar(job({ equipment_ids: [inactive] })))).resource_name, 'Demolitore');

  await programme(staff(second, worker, stockDay, '09:00', '10:00'));
  await programme(staff(second, colleague, stockDay, '11:00', '12:00'));
  await programme(staff(second, crew, stockDay, '11:00', '12:00'));
  await programme(equipment(worker, '09:00', '10:00'));
  await programme(equipment(colleague, '11:00', '12:00'));
  await calendar(job({ site_id: second, due_date: stockDay, time: '09:00', end_time: '10:00', equipment_ids: [article] }));
  const coversBoth = job({ due_date: stockDay, time: '09:00', end_time: '12:00', equipment_ids: [article] });
  const stockWarning = await rejection(calendar(coversBoth), 'P0420');
  await calendar({ ...coversBoth, confirm_conflicts: JSON.parse(stockWarning.detail).token }); // Peak is 2 across both sites.
  const edit = { ...coversBoth, end_time: '11:30' };
  await calendar({ ...edit, confirm_conflicts: JSON.parse((await rejection(calendar(edit), 'P0420')).detail).token });
  const tooMuch = await blocked(programme(equipment(crew, '11:00', '11:30')));
  assert.equal(tooMuch.reason, 'insufficient_stock');
  assert.equal(tooMuch.start_time, '11:00');
  assert.equal(tooMuch.end_time, '11:30');
  const rival = job({ due_date: stockDay, time: '11:00', end_time: '11:30', equipment_ids: [article], confirm_conflicts: 'f'.repeat(32) });
  assert.equal((await blocked(calendar(rival))).reason, 'insufficient_stock');
  assert.equal((await db.query('select count(*)::int as total from public.programme_equipment_assignments')).rows[0].total, 2);

  const beforeRoster = '2026-11-30';
  await absent(beforeRoster, 'leave');
  await calendar(job({ due_date: beforeRoster, assignee_ids: [crew] })); // Anna was not yet in the crew.
  const historical = job({ due_date: '2026-12-15', assignee_ids: [colleague] });
  await calendar(historical);
  await db.exec('reset role');
  await db.query('update public.operation_records set archived=true where organization_id=$1 and id=$2', [org, colleague]);
  await signIn(admin);
  await calendar({ ...historical, notes: 'Nota aggiunta dopo l’archiviazione' });
  const archived = await blocked(calendar({ ...historical, end_time: '11:30' }));
  assert.deepEqual([archived.resource_name, archived.resource_kind, archived.reason], ['Giulio', 'person', 'unavailable']);
  const missing = await blocked(programme(staff(first, randomUUID(), '2026-12-15')));
  assert.deepEqual([missing.resource_name, missing.resource_kind, missing.reason], ['Persona o squadra selezionata', 'person', 'unavailable']);

  await signIn(foreman);
  const restricted = await blocked(calendar(job({ assignee_ids: [worker] })));
  assert.equal(restricted.reason, 'absence');
  assert.equal(restricted.absence_kind, undefined);
});
