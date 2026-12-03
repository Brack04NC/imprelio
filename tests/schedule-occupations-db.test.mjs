import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Occupazioni vincolanti e assenze parziali confermabili con esclusione persistente', async t => {
  const db = await openReferenceSchema('202611180069');
  t.after(() => db.close());
  const [org, customer, admin, first, second, worker, colleague, crew, article, truck] = Array.from({ length: 10 }, randomUUID);
  const day = '2026-12-03';
  const programmeDay = '2026-12-04';
  await db.query("insert into public.organizations values ($1,'Imprelio')", [org]);
  await db.query("insert into auth.users values ($1,'admin@example.test',now())", [admin]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, customer]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Primo cantiere','Roma','active'),($1,$4,$3,'Secondo cantiere','Roma','active')`, [org, first, customer, second]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'admin@example.test','admin',true)`, [org, admin]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Anna','worker','active','{}','[]'),($1,$3,'Giulio','worker','active','{}','[]'),
    ($1,$4,'Squadra Nord','crew','available','{"team_type":"internal"}','[]'),
    ($1,$5,'Avvitatore','article','active','{"category":"equipment","unit":"pz"}','[]'),
    ($1,$6,'Autogru','article','active','{"category":"vehicles"}','[]')`, [org, worker, colleague, crew, article, truck]);
  await db.query('insert into public.crew_memberships (organization_id,id,crew_id,person_id,start_date) values ($1,$2,$3,$4,$5)',
    [org, randomUUID(), crew, worker, '2026-12-01']);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,record_date,fields,lines)
    values ($1,$2,'Carico avvitatori','movement','recorded',$3,$4,'[]')`,
    [org, randomUUID(), '2026-12-01', { article_id: article, direction: 'in', quantity: '2' }]);

  async function signIn() {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
  }
  async function write(name, payload) {
    return (await db.query('select public.' + name + '($1,$2) as result', [org, JSON.stringify(payload)])).rows[0].result;
  }
  const staff = (site_id, assignee_id, work_date, start_time = '10:00', end_time = '13:00') => ({
    action: 'staff_save', site_id, assignee_id, work_date, start_time, end_time, expected_updated_at: null,
  });
  const job = (overrides = {}) => ({
    action: 'job', id: randomUUID(), site_id: first, due_date: day, time: '10:00', end_time: '13:00',
    kind: 'assembly', zone: 'Zona A', notes: '', status: 'scheduled', ...overrides,
  });
  const programme = payload => write('imprelio_programme_write_v6', payload);
  const calendar = payload => write('imprelio_write', payload);
  const absent = (date, start_time, end_time) => write('imprelio_attendance_write', {
    action: 'save', id: randomUUID(), person_id: worker, work_date: date, kind: 'leave',
    start_time, end_time, workplace: null, site_id: null, expected_updated_at: null,
  });
  async function rejection(promise, code) {
    const error = await promise.then(() => null, failure => failure);
    assert.equal(error?.code, code, error?.message);
    return JSON.parse(error.detail);
  }

  await signIn();
  const absence = await absent(day, '11:00', '12:00');
  const event = job({ assignee_ids: [worker] });
  const warning = await rejection(calendar(event), 'P0420');
  assert.equal(warning.conflicts[0].source, 'absence');
  assert.deepEqual(warning.conflicts[0].available_slots, [
    { start_time: '10:00', end_time: '11:00' }, { start_time: '12:00', end_time: '13:00' },
  ]);
  assert.equal(warning.conflicts[0].absence_kind, 'leave');
  assert.equal((await db.query('select count(*)::int as total from public.interventions')).rows[0].total, 0);
  await calendar({ ...event, confirm_conflicts: warning.token });
  await calendar({ ...event, notes: 'Le note non cambiano la pianificazione' });
  await write('imprelio_attendance_write', { action: 'remove', id: absence.id, expected_updated_at: absence.updated_at });
  await calendar(job({ site_id: second, time: '11:00', end_time: '12:00', assignee_ids: [worker] }));
  const duplicate = await rejection(calendar(job({ time: '12:00', end_time: '12:30', assignee_ids: [worker],
    confirm_conflicts: warning.token })), 'PZ068');
  assert.deepEqual([duplicate.reason, duplicate.site_title, duplicate.start_time, duplicate.end_time],
    ['occupied', 'Primo cantiere', '12:00', '13:00']);
  assert.equal((await rejection(programme(staff(second, worker, day, '12:00', '13:00')), 'PZ068')).reason, 'occupied');
  await programme(staff(first, worker, day, '12:00', '13:00')); // Shared same-site Calendar allocation.

  const absenceTomorrow = await absent(programmeDay, '11:00', '12:00');
  const crewSlot = staff(first, crew, programmeDay);
  const partial = await rejection(programme(crewSlot), 'P0420');
  assert.equal(partial.conflicts[0].resource_title, 'Anna');
  assert.equal((await rejection(programme({ ...crewSlot, start_time: '11:00', end_time: '12:00',
    confirm_conflicts: partial.token }), 'PZ068')).reason, 'absence');
  await assert.rejects(write('imprelio_programme_write_v3', { ...crewSlot, confirm_conflicts: partial.token }), { code: 'PZ059' });
  await programme({ ...crewSlot, confirm_conflicts: partial.token });
  await write('imprelio_attendance_write', { action: 'remove', id: absenceTomorrow.id, expected_updated_at: absenceTomorrow.updated_at });
  await calendar(job({ site_id: second, due_date: programmeDay, time: '11:00', end_time: '12:00', assignee_ids: [worker] }));
  const busyCrew = await rejection(programme(staff(first, worker, programmeDay, '10:00', '11:00')), 'PZ068');
  assert.equal(busyCrew.reason, 'occupied');
  const bundleDay = '2026-12-05';
  assert.equal((await rejection(programme({ action: 'staff_batch', entries: [staff(first, crew, bundleDay), staff(first, worker, bundleDay)] }),
    'PZ068')).reason, 'occupied');
  assert.equal((await db.query('select count(*)::int as total from public.site_staff_assignments')).rows[0].total, 2);

  await calendar(job({ due_date: bundleDay, equipment_ids: [article], vehicle_ids: [truck] }));
  await calendar(job({ site_id: second, due_date: bundleDay, equipment_ids: [article] })); // A separate physical unit.
  assert.equal((await rejection(calendar(job({ due_date: bundleDay, equipment_ids: [article] })), 'PZ068')).reason, 'insufficient_stock');
  assert.equal((await rejection(calendar(job({ due_date: bundleDay, vehicle_ids: [truck] })), 'PZ068')).reason, 'occupied');

  for (const [index, kind] of ['vacation', 'sick', 'rest', 'other'].entries()) {
    const work_date = '2026-12-' + String(10 + index);
    await write('imprelio_attendance_write', { id: randomUUID(), person_id: worker, work_date, kind, action: 'save' });
    const direct = await rejection(calendar(job({ due_date: work_date, assignee_ids: [worker] })), 'PZ068');
    const included = await rejection(programme(staff(first, crew, work_date)), 'PZ068');
    assert.deepEqual([direct.reason, direct.absence_kind, included.reason, included.absence_kind],
      ['absence', kind, 'absence', kind]);
  }

  await db.exec('reset role');
  const [maintenanceTruck, inactiveTruck, emptyStock] = Array.from({ length: 3 }, randomUUID);
  const assetDay = '2026-12-20';
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Camion in officina','article','active',$5,'[]'),
    ($1,$3,'Furgone fuori uso','article','inactive','{"category":"vehicles"}','[]'),
    ($1,$4,'Demolitore senza scorte','article','active','{"category":"equipment","unit":"pz"}','[]')`,
  [org, maintenanceTruck, inactiveTruck, emptyStock, {category:'vehicles', maintenance_from:assetDay, maintenance_to:assetDay}]);
  await signIn();
  await programme(staff(first, colleague, assetDay));
  const programmeAsset = { id: randomUUID(), site_id: first, assignee_id: colleague, work_date: assetDay,
    start_time: '10:00', end_time: '13:00', expected_updated_at: null };
  for (const [id, reason] of [[maintenanceTruck, 'maintenance'], [inactiveTruck, 'unavailable']]) {
    const direct = await rejection(calendar(job({ due_date: assetDay, vehicle_ids:[id] })), 'PZ068');
    const booked = await rejection(programme({ ...programmeAsset, action:'vehicle_save', vehicle_id:id }), 'PZ068');
    assert.deepEqual([direct.reason, booked.reason], [reason, reason]);
  }
  const directStock = await rejection(calendar(job({ due_date: assetDay, equipment_ids:[emptyStock] })), 'PZ068');
  const plannedStock = await rejection(programme({ ...programmeAsset, action:'equipment_save', article_id:emptyStock, quantity:'1' }), 'PZ068');
  assert.deepEqual([directStock.reason, plannedStock.reason], ['insufficient_stock', 'insufficient_stock']);

  await db.exec('reset role');
  const persisted = (await db.query(`select source_kind, count(*)::integer as total
    from imprelio_private.schedule_absence_exclusions where organization_id = $1 and pending is null group by source_kind`, [org])).rows;
  assert.deepEqual(Object.fromEntries(persisted.map(row => [row.source_kind, row.total])), { intervention: 1, programme: 1 });
});
