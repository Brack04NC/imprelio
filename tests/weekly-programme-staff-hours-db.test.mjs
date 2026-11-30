import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { siteStaffAssignmentSchema } from '../lib/site-staff-assignments.ts';

test('Il Programma modifica giorno, cantiere, risorsa e orari del personale, preservando gli altri periodi', async t => {
  const db = await openReferenceSchema('202611180050');
  t.after(() => db.close());
  const [org, otherOrg, actor, client, site, secondSite, worker, crew] = Array.from({ length: 8 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'uno@example.test',now())", [actor]);
  await db.query("insert into public.organization_members values ($1,$2,'uno@example.test','coordinator',true)", [org, actor]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Primo')", [org, client]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Cantiere A','Roma','active'),($1,$4,$3,'Cantiere B','Roma','closed')`, [org, site, client, secondSite]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  const query = (name, args) => db.query(`select public.${name}($1,$2) as result`, args).then(({ rows }) => rows[0].result);
  const oldWrite = action => query('imprelio_site_staff_assignment_write', [org, JSON.stringify(action)]);
  const writeSite = action => query('imprelio_site_staff_assignment_write_v2', [org, JSON.stringify(action)]);
  const writeProgram = (action, company = org) => query('imprelio_programme_staff_write_v2', [company, JSON.stringify(action)]);
  const period = (start_date, end_date = start_date) => ({ start_date, end_date });
  const siteRow = (siteId, assigneeId) => db.query(
    'select periods, updated_at::text from public.site_staff_assignments where site_id = $1 and assignee_id = $2', [siteId, assigneeId],
  ).then(({ rows }) => rows[0]);
  for (const [id, kind, status] of [[worker, 'worker', 'active'], [crew, 'crew', 'available']]) {
    const payload = { action: 'save', id, kind, status, title: 'Risorsa', fields: {}, lines: [] };
    await query('imprelio_operation_write', [org, JSON.stringify(payload)]);
  }
  const assignment = { action: 'save', id: randomUUID(), site_id: site, assignee_id: worker,
    periods: [period('2026-11-30', '2026-12-03')], expected_updated_at: null };
  const initial = await oldWrite(assignment);
  const edit = { action: 'staff_edit', previous_site_id: site, previous_assignee_id: worker, previous_work_date: '2026-12-01',
    site_id: site, assignee_id: worker, work_date: '2026-12-01', start_time: '09:00', end_time: '12:30',
    expected_updated_at: initial.updated_at };
  const revised = await writeProgram(edit);
  const expected = [
    period('2026-11-30'), { ...period('2026-12-01'), start_time: '09:00', end_time: '12:30' }, period('2026-12-02', '2026-12-03'),
  ];
  assert.deepEqual(siteStaffAssignmentSchema.parse(revised).periods, expected);
  assert.deepEqual(await writeProgram(edit), revised);
  const schemaWithoutTimes = { ...assignment, periods: revised.periods.map(p => period(p.start_date, p.end_date)),
    expected_updated_at: revised.updated_at };
  await assert.rejects(oldWrite(schemaWithoutTimes), { code: 'PT409' });
  assert.deepEqual((await writeSite({ ...schemaWithoutTimes, periods: expected })).periods, expected);
  await assert.rejects(writeProgram({ ...edit, end_time: '13:00' }), { code: 'PT409' });
  await assert.rejects(writeProgram({ ...edit, start_time: null }), { code: '22023' });
  await assert.rejects(writeProgram({ ...edit, expected_updated_at: revised.updated_at }, otherOrg), { code: '42501' });

  const destination = { action: 'staff_save', site_id: secondSite, assignee_id: crew,
    work_date: '2026-12-04', expected_updated_at: null };
  await writeProgram(destination);
  const move = { ...edit, site_id: secondSite, assignee_id: crew, work_date: '2026-12-04', expected_updated_at: revised.updated_at };
  await assert.rejects(writeProgram(move), { code: '23505' });
  assert.deepEqual((await siteRow(site, worker)).periods, expected);
  const moved = await writeProgram({ ...move, work_date: '2026-12-05' });
  assert.deepEqual(moved.periods, [period('2026-12-04'), { ...period('2026-12-05'), start_time: '09:00', end_time: '12:30' }]);
  assert.deepEqual((await siteRow(site, worker)).periods, [period('2026-11-30'), period('2026-12-02', '2026-12-03')]);

  const add = { ...destination, work_date: '2026-12-06', start_time: '08:00', end_time: '10:00' };
  const batch = { action: 'staff_batch', entries: [add, { ...add, assignee_id: randomUUID() }] };
  await assert.rejects(writeProgram(batch), { code: 'P0002' });
  assert.deepEqual((await siteRow(secondSite, crew)).periods, moved.periods);
  const added = await writeProgram(add);
  const removed = await writeProgram({ ...destination, action: 'staff_remove', expected_updated_at: added.updated_at });
  assert.deepEqual(removed.periods, [...moved.periods.slice(1), { ...period('2026-12-06'), start_time: '08:00', end_time: '10:00' }]);

  const shifts = Array.from({ length: 60 }, (_, day) => {
    const date = new Date(Date.UTC(2027, 0, day + 1)).toISOString().slice(0, 10);
    return { ...period(date), start_time: '08:30', end_time: '16:30' };
  });
  const prolonged = await writeSite({ ...assignment, id: randomUUID(), assignee_id: crew, periods: shifts });
  assert.equal(siteStaffAssignmentSchema.parse(prolonged).periods.length, 60);
  const extraDay = await writeProgram({ ...add, site_id: site, work_date: '2027-03-02', expected_updated_at: null });
  assert.equal(extraDay.periods.length, 61);
});
