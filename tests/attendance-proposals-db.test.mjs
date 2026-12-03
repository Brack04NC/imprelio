import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Le proposte uniscono fasce, rispettano lo storico e diventano ufficiali solo su conferma', async t => {
  const db = await openReferenceSchema('202611180070');
  t.after(() => db.close());
  const [org, otherOrg, admin, coordinator, client, site, otherSite, worker, colleague, crew, programme, intervention] =
    Array.from({ length: 12 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'admin@example.test',now()),($2,'coord@example.test',now())", [admin, coordinator]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'admin@example.test','admin',true),($1,$3,'coord@example.test','coordinator',true)`, [org, admin, coordinator]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Via Roma','Roma','active'),($1,$4,$3,'Via Milano','Roma','active')`, [org, site, client, otherSite]);
  await db.query(`insert into public.operation_records (organization_id,id,kind,title,status,fields,lines) values
    ($1,$2,'worker','Mario','active','{}','[]'),($1,$3,'employee','Anna','active','{}','[]'),
    ($1,$4,'crew','Squadra','available','{"team_type":"internal"}','[]')`, [org, worker, colleague, crew]);
  await db.query(`insert into public.crew_memberships (organization_id,id,crew_id,person_id,start_date,end_date) values
    ($1,gen_random_uuid(),$2,$3,'2025-11-01','2025-11-15'),($1,gen_random_uuid(),$2,$4,'2025-11-16',null)`, [org, crew, worker, colleague]);

  const slot = (day, start_time, end_time) => ({ start_date: day, end_date: day, start_time, end_time });
  const historic = '2025-11-12';
  const dateChanged = '2025-11-14';
  const differentSite = '2025-11-11';
  const planning = [slot(historic, '08:00', '12:00'), slot(historic, '13:00', '17:00'),
    slot(dateChanged, '08:00', '11:00'), slot(differentSite, '08:00', '16:00')];
  await db.query(`insert into public.site_staff_assignments (organization_id,id,site_id,assignee_id,periods)
    values ($1,$2,$3,$4,$5)`, [org, programme, site, crew, JSON.stringify(planning)]);
  await db.query(`insert into public.interventions (organization_id,id,site_id,kind,due_date,time,end_time,status,assignee_ids)
    values ($1,$2,$3,'assembly',$4,'10:00','12:30','scheduled',array[$5]::uuid[]),
    ($1,gen_random_uuid(),$3,'other','2025-11-13','09:00',null,'done','{}'),
    ($1,gen_random_uuid(),$3,'assembly','2099-11-12','10:00','12:30','done',array[$5]::uuid[]),
    ($1,gen_random_uuid(),$6,'other',$7,'10:00','12:00','done',array[$5]::uuid[]),
    ($1,gen_random_uuid(),$6,'assembly','2025-11-15','09:00','10:00','scheduled',array[$5]::uuid[]),
    ($1,gen_random_uuid(),$3,'assembly','2025-11-15','09:00','10:00','scheduled',array[$5]::uuid[])`,
  [org, intervention, site, historic, worker, otherSite, differentSite]);

  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  };
  const page = (first = '2025-11-01', last = '2025-11-30', person = null, day = null, company = org) =>
    db.query('select public.imprelio_attendance_proposals($1,$2,$3,$4,null,$5) as page', [company, first, last, person, day])
      .then(({ rows }) => rows[0].page);
  const review = (items, decision = 'confirm') =>
    db.query('select public.imprelio_review_attendance_proposals($1,$2,$3) as entries', [org, decision, JSON.stringify(items)])
      .then(({ rows }) => rows[0].entries);
  const item = ({ id, work_date, person_id }, replacement) => ({ id, work_date, person_id, replacement });
  const byTime = rows => [...rows].sort((a, b) => a.start_time.localeCompare(b.start_time));
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
  const inMorning = await db.query(
    "select item from imprelio_private.attendance_proposals($1,$2,$2,$3,'2025-11-12 12:00'::timestamp)",
    [org, historic, worker]);
  assert.deepEqual(byTime(inMorning.rows.map(row => row.item)).map(row => [row.status, row.start_time, row.end_time]),
    [['pending', '08:00', '12:00'], ['planned', '12:00', '12:30'], ['planned', '13:00', '17:00']]);

  await signIn(admin);
  const calendar = await page(undefined, undefined, null, historic);
  const [morning, afternoon] = byTime(calendar.proposals);
  assert.deepEqual([morning.person_id, morning.status, morning.start_time, morning.end_time], [worker, 'pending', '08:00', '12:30']);
  assert.deepEqual(new Set(morning.sources.map(row => row.kind)), new Set(['programme', 'intervention']));
  assert.deepEqual([afternoon.start_time, afternoon.end_time], ['13:00', '17:00']);
  assert.deepEqual(calendar.counts[historic], { planned: 0, pending: 2, issue: 0 });
  assert.equal(calendar.confirmedMinutes, 0);
  const monthPage = await page();
  const first = monthPage.proposals[0];
  const remaining = await db.query(
    "select public.imprelio_attendance_proposals($1,'2025-11-01','2025-11-30',null,null,null,$2) as page",
    [org, first.work_date + '~' + first.id]);
  assert.deepEqual(remaining.rows[0].page.proposals, monthPage.proposals.slice(1));
  assert.equal((await page(undefined, undefined, colleague)).proposals.length, 0);
  const [future] = (await page('2099-11-01', '2099-11-30')).proposals;
  assert.equal(future.status, 'planned');
  await assert.rejects(review([item(future)]), { code: 'PT409' });
  assert.equal((await page()).proposals.find(row => row.work_date === '2025-11-13')?.reason, 'missing_person');
  const conflicts = (await page(undefined, undefined, worker, '2025-11-15')).proposals;
  assert.deepEqual(conflicts.map(row => row.status), ['conflict', 'conflict']);
  await assert.rejects(review([item(conflicts[0])]), { code: 'PT409' });
  await assert.rejects(review([item(afternoon), item(future)]), { code: 'PT409' });
  assert.equal((await page()).confirmedMinutes, 0);
  const preferred = byTime((await page(undefined, undefined, worker, differentSite)).proposals);
  assert.deepEqual(preferred.map(row => [row.status, row.site_id, row.start_time, row.end_time]), [
    ['pending', site, '08:00', '10:00'], ['pending', otherSite, '10:00', '12:00'], ['pending', site, '12:00', '16:00'],
  ]);
  assert.equal((await page(undefined, undefined, worker, differentSite)).confirmedMinutes, 0);

  await signIn(coordinator);
  assert.equal((await page(undefined, undefined, worker, historic)).proposals.length, 2);
  await assert.rejects(review([item(morning)]), { code: '42501' });
  await assert.rejects(page(undefined, undefined, null, null, otherOrg), { code: '42501' });
  await signIn(admin);
  const batch = [item(morning), item(afternoon, { start_time: '13:00', end_time: '16:00', site_id: site })];
  const saved = await review(batch);
  assert.equal(saved.length, 2);
  assert.deepEqual(await review(batch), saved);
  assert.equal((await page(undefined, undefined, worker, historic)).confirmedMinutes, 450);
  assert.equal((await page(undefined, undefined, worker, historic)).proposals.length, 0);
  const [changeCandidate] = (await page(undefined, undefined, worker, dateChanged)).proposals;
  await review([item(changeCandidate)], 'dismiss');
  assert.equal((await page(undefined, undefined, worker, dateChanged)).proposals.length, 0);

  await db.exec('reset role');
  await db.query("update public.interventions set time = '10:30' where id = $1", [intervention]);
  assert.equal((await page(undefined, undefined, worker, historic)).proposals.some(row => row.reason === 'source_changed'), true);
  assert.equal((await page(undefined, undefined, worker, historic)).confirmedMinutes, 450);
  const audit = await db.query('select changed_by, previous_entry, current_entry from imprelio_private.attendance_changes order by id');
  assert.equal(audit.rows.length, 2);
  assert.ok(audit.rows.every(row => row.changed_by === admin && row.previous_entry === null && row.current_entry.kind === 'work'));

  await signIn(admin);
  await review([item(preferred[1])]);
  const afterPriorityReview = await page(undefined, undefined, worker, differentSite);
  assert.equal(afterPriorityReview.confirmedMinutes, 570);
  assert.deepEqual(byTime(afterPriorityReview.proposals).map(row => [row.site_id, row.start_time, row.end_time]), [
    [site, '08:00', '10:00'], [site, '12:00', '16:00'],
  ]);
  const write = payload => db.query('select public.imprelio_attendance_write($1,$2)', [org, JSON.stringify(payload)]);
  const absence = { id: randomUUID(), person_id: worker, work_date: dateChanged, kind: 'sick',
    action: 'save', start_time: '10:00', end_time: '12:00' };
  await write(absence);
  await assert.rejects(write({ ...absence, end_time: '11:00' }), { code: 'PT422' });
  await assert.rejects(write({ action: 'remove', id: absence.id }), { code: 'PT422' });
  await write({ ...absence, end_time: '11:00', acknowledged_medical_change: true });
  await write({ action: 'remove', id: absence.id, acknowledged_medical_change: true });

  const partialDay = '2025-11-18';
  const unavailable = { id: randomUUID(), person_id: worker, work_date: partialDay, kind: 'leave', action: 'save',
    start_time: '11:00', end_time: '12:00' };
  await write(unavailable);
  const event = { action: 'job', id: randomUUID(), site_id: site, due_date: partialDay, kind: 'assembly',
    time: '10:00', end_time: '13:00', assignee_ids: [worker, colleague], status: 'done', zone: '', notes: '' };
  const saveEvent = payload => db.query('select public.imprelio_write($1,$2)', [org, JSON.stringify(payload)]);
  let token;
  await assert.rejects(saveEvent(event), error => {
    assert.equal(error.code, 'P0420');
    const warning = JSON.parse(error.detail);
    token = warning.token;
    assert.deepEqual(warning.conflicts.map(row => [row.source, row.resource_id, row.start_time, row.end_time]),
      [['absence', worker, '11:00', '12:00']]);
    return true;
  });
  assert.equal((await page(undefined, undefined, worker, partialDay)).proposals.length, 0);
  await saveEvent({ ...event, confirm_conflicts: token });
  const slotsFor = async person => byTime((await page(undefined, undefined, person, partialDay)).proposals)
    .map(row => [row.start_time, row.end_time, row.status]);
  const worked = [['10:00', '11:00', 'pending'], ['12:00', '13:00', 'pending']];
  assert.deepEqual(await slotsFor(worker), worked);
  assert.deepEqual(await slotsFor(colleague), [['10:00', '13:00', 'pending']]);

  await write({ action: 'remove', id: unavailable.id });
  await saveEvent({ ...event, notes: 'Aggiornamento delle note' });
  assert.deepEqual(await slotsFor(worker), worked, 'L’esclusione confermata resta anche dopo la rimozione dell’assenza');
  assert.deepEqual(await slotsFor(colleague), [['10:00', '13:00', 'pending']]);

  const plannedDay = '2025-11-19';
  const crewAbsence = { ...unavailable, id: randomUUID(), person_id: colleague, work_date: plannedDay };
  await write(crewAbsence);
  const assignment = { action: 'staff_save', site_id: site, assignee_id: crew, work_date: plannedDay,
    start_time: '10:00', end_time: '13:00', expected_updated_at: null };
  const saveProgramme = payload => db.query('select public.imprelio_programme_write_v6($1,$2)', [org, JSON.stringify(payload)]);
  await assert.rejects(saveProgramme(assignment), error => {
    assert.equal(error.code, 'P0420');
    const warning = JSON.parse(error.detail);
    token = warning.token;
    assert.deepEqual(warning.conflicts.map(row => [row.source, row.resource_id, row.start_time, row.end_time]),
      [['absence', colleague, '11:00', '12:00']]);
    return true;
  });
  await saveProgramme({ ...assignment, confirm_conflicts: token });
  await write({ action: 'remove', id: crewAbsence.id });
  const crewHours = byTime((await page(undefined, undefined, colleague, plannedDay)).proposals)
    .map(row => [row.start_time, row.end_time, row.status]);
  assert.deepEqual(crewHours, worked, 'Le proposte del Programma rispettano l’esclusione registrata del componente');
});
