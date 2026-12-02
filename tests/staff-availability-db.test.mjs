import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Le assenze esplicite bloccano le fasce nuove, anche in squadra, e non cancellano i programmi precedenti', async t => {
  const db = await openReferenceSchema('202611180059');
  t.after(() => db.close());
  const [org, admin, manager, client, site, otherSite, worker, colleague, crew, article, absenceId, lateAbsenceId] = Array.from({ length: 12 }, randomUUID);
  const date = '2026-11-30';
  const next = '2026-12-01';
  const later = '2026-12-02';
  await db.query(`insert into public.organizations values ($1,'Azienda');`, [org]);
  await db.query(`insert into auth.users values ($1,'admin@example.test',now()),($2,'manager@example.test',now())`, [admin, manager]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active,site_ids)
    values ($1,$2,'admin@example.test','admin',true,'{}'),($1,$3,'manager@example.test','foreman',true,array[$4]::uuid[])`, [org, admin, manager, site]);
  await db.query('insert into public.clients (organization_id,id,name) values ($1,$2,\'Cliente\')', [org, client]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Via Milano','Roma','active'),($1,$4,$3,'Cantiere riservato','Roma','active')`, [org, site, client, otherSite]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Mario','worker','active','{}','[]'),
    ($1,$3,'Anna','employee','active','{}','[]'),
    ($1,$4,'Squadra','crew','available','{"team_type":"internal"}','[]'),
    ($1,$5,'Avvitatore','article','active','{"category":"equipment","unit":"pz"}','[]')`, [org, worker, colleague, crew, article]);
  await db.query('insert into public.crew_memberships (organization_id,id,crew_id,person_id,start_date,end_date) values ($1,$2,$3,$4,$5,$6)', [org, randomUUID(), crew, worker, date, next]);

  const call = (name, payload) => db.query(`select public.${name}($1,$2) as result`, [org, JSON.stringify(payload)]).then(result => result.rows[0].result);
  const signIn = user => db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  const writeAttendance = payload => call('imprelio_attendance_write', payload);
  const writeStaff = payload => call('imprelio_site_staff_assignment_write_v3', payload);
  const fromProgram = payload => call('imprelio_programme_write_v3', payload);
  const interval = (on, start_time, end_time) => ({ start_date: on, end_date: on, start_time, end_time });
  const staff = (assignee_id, periods, site_id = site) => ({ action: 'save', id: randomUUID(), site_id, assignee_id, periods, expected_updated_at: null });
  const shift = (assignee_id, work_date, start_time, end_time) => ({ action: 'staff_save', site_id: site, assignee_id,
    work_date, start_time, end_time, expected_updated_at: null });
  const flags = () => db.query('select * from public.imprelio_programme_availability($1,$2,null)', [org, date]);
  const vacation = { action: 'save', id: absenceId, person_id: worker, work_date: date, kind: 'vacation',
    start_time: '10:00', end_time: '12:00' };

  await db.exec('set role authenticated');
  await signIn(admin);
  await writeAttendance(vacation);
  await writeAttendance({ ...vacation, id: randomUUID(), work_date: later, start_time: null, end_time: null });
  await assert.rejects(writeStaff(staff(worker, [interval(date, '09:00', '11:00')])), error => {
    assert.equal(error.code, 'PZ059');
    assert.deepEqual(JSON.parse(error.detail), { person_name: 'Mario', work_date: date, start_time: '10:00', end_time: '12:00',
      absence: { entry_id: absenceId, person_id: worker, kind: 'vacation' } });
    return true;
  });

  await signIn(manager);
  await assert.rejects(fromProgram(shift(crew, date, '10:30', '12:30')), error => {
    assert.equal(error.code, 'PZ059');
    assert.deepEqual(JSON.parse(error.detail), { person_name: 'Mario', work_date: date, start_time: '10:00', end_time: '12:00' });
    return true;
  });
  const bundled = { action: 'staff_with_resources', entries: [shift(colleague, date, '10:00', '12:00'), shift(crew, date, '10:00', '12:00')],
    equipment: { id: randomUUID(), assignee_id: colleague, article_id: article, quantity: '1' } };
  await assert.rejects(call('imprelio_programme_write_v4', bundled), { code: 'PZ059' });
  assert.equal((await db.query('select * from public.site_staff_assignments')).rows.length, 0);
  assert.equal((await db.query('select * from public.programme_equipment_assignments')).rows.length, 0);

  const existing = await writeStaff(staff(crew, [interval(date, '08:00', '10:00'), interval(next, '09:00', '10:00')]));
  await fromProgram(shift(crew, later, '09:00', '12:00')); // The employee is outside the crew's effective date range.
  await signIn(admin);
  await writeAttendance({ ...vacation, id: lateAbsenceId, work_date: next, start_time: null, end_time: null });
  await writeStaff(staff(worker, [interval(date, '08:00', '09:00')], otherSite));
  await signIn(manager);
  const { rows } = await flags();
  assert.deepEqual(rows.map(row => ({ ...row, work_date: new Date(row.work_date).toISOString().slice(0, 10) }))
    .sort((a, b) => a.work_date.localeCompare(b.work_date)), [
    { assignment_id: existing.id, work_date: date, absent: false, parallel: true },
    { assignment_id: existing.id, work_date: next, absent: true, parallel: false },
  ]);
  const current = (await db.query('select updated_at::text from public.site_staff_assignments where id=$1', [existing.id])).rows[0];
  await writeStaff({ ...staff(crew, [interval(date, '07:00', '10:00'), interval(next, '09:00', '10:00')]),
    id: existing.id, expected_updated_at: current.updated_at });
  await signIn(admin);
  await writeAttendance({ ...vacation, id: lateAbsenceId, work_date: next, start_time: '08:00', end_time: '09:00' });
  const after = (await flags()).rows;
  assert.equal(after.some(row => row.absent), false);
});
