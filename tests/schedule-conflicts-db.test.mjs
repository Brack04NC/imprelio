import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { scheduleConflictFailure } from '../lib/schedule-conflicts.ts';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Calendario e Programma richiedono conferma esatta, conservando il perimetro del cantiere', async t => {
  const db = await openReferenceSchema('202611180068');
  t.after(() => db.close());
  const [org, otherOrg, admin, foreman, outsider, client, site, otherSite, worker, colleague, crew, article, vehicle, maintained] =
    Array.from({ length: 14 }, randomUUID);
  const day = '2026-12-03';
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query(`insert into auth.users values
    ($1,'admin@example.test',now()),($2,'foreman@example.test',now()),($3,'altro@example.test',now())`, [admin, foreman, outsider]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Via Uno','Roma','active'),($1,$4,$3,'Via Due','Roma','active')`, [org, site, client, otherSite]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active,site_ids) values
    ($1,$2,'admin@example.test','admin',true,'{}'),($1,$3,'foreman@example.test','foreman',true,array[$6]::uuid[]),
    ($4,$5,'altro@example.test','admin',true,'{}')`, [org, admin, foreman, otherOrg, outsider, site]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Luca','worker','active','{}','[]'),($1,$3,'Anna','worker','active','{}','[]'),
    ($1,$4,'Squadra Nord','crew','available','{"team_type":"internal"}','[]'),
    ($1,$5,'Avvitatore','article','active','{"category":"equipment","unit":"pz"}','[]'),
    ($1,$6,'Furgone','article','active','{"category":"vehicles"}','[]'),
    ($1,$7,'Autogru','article','active','{"category":"vehicles","maintenance_from":"2026-12-03","maintenance_to":"2026-12-04"}','[]')`,
    [org, worker, colleague, crew, article, vehicle, maintained]);
  await db.query('insert into public.crew_memberships (organization_id,id,crew_id,person_id,start_date) values ($1,$2,$3,$4,$5)',
    [org, randomUUID(), crew, worker, '2026-12-01']);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,record_date,fields,lines)
    values ($1,$2,'Carico avvitatori','movement','recorded',$3,$4,'[]')`,
    [org, randomUUID(), day, { article_id: article, direction: 'in', quantity: '10' }]);

  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  async function write(name, payload) {
    return (await db.query('select public.' + name + '($1,$2) as result', [org, JSON.stringify(payload)])).rows[0].result;
  }
  async function conflict(promise) {
    const error = await promise.then(() => null, failure => failure);
    assert.equal(error?.code, 'P0420', error?.message);
    const parsed = scheduleConflictFailure({ code: error.code, details: error.detail });
    assert.ok(parsed);
    return parsed;
  }
  const programme = (payload, writeName = 'imprelio_programme_write_v6') => write(writeName, payload);
  const calendar = payload => write('imprelio_write', payload);
  const job = (overrides = {}) => ({
    action: 'job', id: randomUUID(), site_id: site, due_date: day, time: '10:00', end_time: '11:00',
    kind: 'assembly', zone: 'Zona A', notes: '', status: 'done',
    assignee_ids: [worker], equipment_ids: [article], vehicle_ids: [vehicle], ...overrides,
  });
  const staff = (site_id, assignee_id, start_time = '09:00', end_time = '11:00') => ({
    action: 'staff_save', site_id, assignee_id, work_date: day, start_time, end_time, expected_updated_at: null,
  });

  await signIn(admin);
  const assigned = await programme(staff(otherSite, crew));
  await programme({
    action: 'equipment_save', id: randomUUID(), site_id: otherSite, assignee_id: crew, work_date: day,
    start_time: '10:00', end_time: '11:00', article_id: article, quantity: '1', expected_updated_at: null,
  });
  await write('imprelio_vehicle_assignment_write_v3', {
    action: 'save', id: randomUUID(), site_id: otherSite, assignee_id: crew, vehicle_id: vehicle,
    periods: [{ start_date: day, end_date: day, start_time: '09:00', end_time: '10:30' }], expected_updated_at: null,
  });

  const calendarJob = job();
  const warning = await conflict(calendar(calendarJob));
  assert.equal(warning.total, 3);
  assert.deepEqual(new Set(warning.conflicts.map(row => row.resource_title)), new Set(['Luca', 'Avvitatore', 'Furgone']));
  assert.ok(warning.conflicts.every(row => row.source === 'programme' && row.site_title === 'Via Due'));
  assert.equal((await db.query('select count(*)::int as total from public.interventions')).rows[0].total, 0);

  await programme({
    ...staff(otherSite, crew, '10:30', '12:00'), action: 'staff_edit', previous_site_id: otherSite,
    previous_assignee_id: crew, previous_work_date: day, expected_updated_at: assigned.updated_at,
  });
  const stale = await conflict(calendar({ ...calendarJob, confirm_conflicts: warning.token }));
  assert.notEqual(stale.token, warning.token);
  assert.equal(stale.conflicts.find(row => row.resource_id === worker).start_time, '10:30');
  await calendar({ ...calendarJob, confirm_conflicts: stale.token });
  const loaded = (await db.query('select assignee_ids,equipment_ids,vehicle_ids from public.interventions where id=$1', [calendarJob.id])).rows[0];
  assert.deepEqual(loaded, { assignee_ids: [worker], equipment_ids: [article], vehicle_ids: [vehicle] });
  const legacyNotes = { ...calendarJob, notes: 'Nota aggiunta da un client precedente' };
  delete legacyNotes.equipment_ids;
  delete legacyNotes.vehicle_ids;
  await calendar(legacyNotes);
  assert.deepEqual((await db.query('select equipment_ids,vehicle_ids from public.interventions where id=$1', [calendarJob.id])).rows[0],
    { equipment_ids: [article], vehicle_ids: [vehicle] });

  // Boundaries are exclusive. A vehicle in maintenance stays blocked.
  await calendar(job({ time: '12:00', end_time: '13:00' }));
  await assert.rejects(calendar(job({ vehicle_ids: [maintained], confirm_conflicts: stale.token })), { code: 'PZ068' });
  const anotherSite = job({ site_id: otherSite, assignee_ids: [worker], equipment_ids: [], vehicle_ids: [] });
  const inter = await conflict(calendar(anotherSite));
  assert.ok(inter.conflicts.some(row => row.source === 'intervention' && row.site_id === site));
  assert.ok(inter.conflicts.every(row => row.source !== 'programme'));

  const batch = { action: 'staff_batch', entries: [staff(otherSite, worker, '10:30', '11:30'), staff(otherSite, colleague, '10:30', '11:30')] };
  const reverse = await conflict(programme(batch));
  assert.deepEqual(reverse.conflicts.map(row => [row.source, row.resource_title]), [['intervention', 'Luca']]);
  assert.equal((await db.query('select count(*)::int as total from public.site_staff_assignments')).rows[0].total, 1);
  await programme({ ...batch, confirm_conflicts: reverse.token });
  assert.equal((await db.query('select count(*)::int as total from public.site_staff_assignments')).rows[0].total, 3);

  const bundle = {
    action: 'staff_with_resources', entries: [staff(otherSite, colleague, '10:30', '11:30')],
    equipment_items: [{ id: randomUUID(), assignee_id: colleague, article_id: article, quantity: '1' }],
    vehicle: { id: randomUUID(), assignee_id: colleague, vehicle_id: vehicle },
  };
  const bundled = await conflict(programme(bundle));
  assert.deepEqual(new Set(bundled.conflicts.map(row => row.resource_kind)), new Set(['equipment', 'vehicle']));
  assert.equal((await db.query('select count(*)::int as total from public.programme_equipment_assignments')).rows[0].total, 1);
  assert.equal((await db.query('select count(*)::int as total from public.vehicle_assignments')).rows[0].total, 1);
  await programme({ ...bundle, confirm_conflicts: bundled.token });

  const fullDay = '2026-12-05';
  await programme({ ...staff(otherSite, colleague), work_date: fullDay, start_time: null, end_time: null });
  const allDay = await conflict(calendar(job({ due_date: fullDay, assignee_ids: [colleague], equipment_ids: [], vehicle_ids: [] })));
  assert.deepEqual(allDay.conflicts.map(row => [row.date, row.start_time, row.end_time]), [[fullDay, null, null]]);

  await signIn(foreman);
  const hidden = await conflict(calendar(job()));
  assert.ok(hidden.conflicts.every(row => row.source_id === null && row.site_id === null && row.site_title === 'Altro cantiere'));
  await assert.rejects(calendar(anotherSite), { code: '42501' });
  const options = (await db.query('select kind from public.imprelio_intervention_resources($1,$2)', [org, site])).rows;
  assert.deepEqual(options.map(row => row.kind).sort(), ['equipment', 'vehicle', 'vehicle']);
  assert.equal((await db.query('select * from public.imprelio_intervention_resources($1,$2)', [org, otherSite])).rows.length, 0);

  await signIn(outsider);
  await assert.rejects(calendar(job()), { code: '42501' });
  await assert.rejects(programme(batch), { code: '42501' });
});
