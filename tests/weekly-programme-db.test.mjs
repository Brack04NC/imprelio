import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { weeklyProgramData } from '../lib/weekly-program.ts';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Il Programma condivide le assegnazioni di cantiere, conserva le risorse e isola le aziende', async t => {
  // These legacy writer contracts were exposed through 074. New clients use v6.
  const db = await openReferenceSchema('202611180074');
  t.after(() => db.close());
  const [org, otherOrg, coordinator, outsider, client, otherClient, site, secondSite, otherSite] = Array.from({ length: 9 }, randomUUID);
  const [worker, crew, article, material, vehicle, maintained] = Array.from({ length: 6 }, randomUUID);
  const day = '2026-03-25';
  const monday = '2026-03-23';
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'prima@example.test',now()),($2,'seconda@example.test',now())", [coordinator, outsider]);
  await db.query("insert into public.organization_members values ($1,$2,'prima@example.test','coordinator',true),($3,$4,'seconda@example.test','admin',true)",
    [org, coordinator, otherOrg, outsider]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Primo'),($3,$4,'Secondo')", [org, client, otherOrg, otherClient]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Cantiere A','Roma','active'),($1,$4,$3,'Cantiere B','Roma','closed'),($5,$6,$7,'Cantiere C','Lodi','planned')`,
    [org, site, client, secondSite, otherOrg, otherSite, otherClient]);

  const query = async (functionName, params) => {
    const args = params.map((_, index) => '$' + (index + 1)).join(',');
    const { rows } = await db.query('select public.' + functionName + '(' + args + ') as result', params);
    return rows[0].result;
  };
  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  };
  const write = (payload, company = org) => query('imprelio_programme_write', [company, JSON.stringify(payload)]);
  const read = (filter = null, from = monday, company = org) => query('imprelio_programme_week', [company, from, filter]);
  const writeVehicle = payload => query('imprelio_vehicle_assignment_write_v3', [org, JSON.stringify(payload)]);
  const stockRecord = (id, kind, status, fields) => query('imprelio_operation_write', [org, JSON.stringify({
    action: 'save', id, kind, status, fields, title: 'Scheda ' + id, lines: [], expected_updated_at: null,
    record_date: kind === 'movement' ? day : null,
  })]);
  const period = (start_date, end_date) => ({ start_date, end_date });
  const staff = (site_id = site, assignee_id = worker, work_date = day) => ({
    action: 'staff_save', site_id, assignee_id, work_date, expected_updated_at: null,
  });

  await signIn(coordinator);
  await stockRecord(worker, 'worker', 'active', { qualification: 'Montaggio' });
  await stockRecord(crew, 'crew', 'available', { team_type: 'external', company: 'Esterni' });
  await stockRecord(article, 'article', 'active', { category: 'equipment', unit: 'pz' });
  await stockRecord(material, 'article', 'active', { category: 'materials', unit: 'pz' });
  await stockRecord(vehicle, 'article', 'active', { category: 'vehicles' });
  await stockRecord(maintained, 'article', 'active', { category: 'vehicles', maintenance_from: day, maintenance_to: day });
  await stockRecord(randomUUID(), 'movement', 'recorded', { article_id: article, direction: 'in', quantity: '1.500' });
  const outsidePeriod = period('2026-04-04', '2026-04-10');
  const adjacentPeriod = period('2026-04-11', '2026-04-17');
  const original = await query('imprelio_site_staff_assignment_write', [org, JSON.stringify({
    action: 'save', id: randomUUID(), site_id: site, assignee_id: worker, expected_updated_at: null,
    periods: [period('2026-03-20', '2026-03-30'), outsidePeriod, adjacentPeriod],
  })]);
  assert.deepEqual((await read()).staff[0].periods, [period('2026-03-20', '2026-03-30')]);
  await write(staff(secondSite)); // A parallel plan is visible and existing worksites can be corrected.
  await write(staff(site, crew));
  await write(staff(site, worker, '2026-04-03')); // Add to an existing assignment that wasn't in the loaded week.

  const allocation = { action: 'equipment_save', id: randomUUID(), site_id: site, assignee_id: worker,
    article_id: article, work_date: day, quantity: '2.250', expected_updated_at: null };
  const equipment = await write(allocation); // Availability is advisory.
  await assert.rejects(write({ ...allocation, id: randomUUID(), article_id: material }), { code: 'P0002' });
  await assert.rejects(write({ ...allocation, id: randomUUID(), work_date: '2026-04-01' }), { code: 'P0002' });
  await assert.rejects(write({ ...allocation, id: randomUUID(), quantity: '0' }), { code: '22023' });
  await assert.rejects(write({ ...allocation, quantity: '3' }), { code: 'PT409' });
  assert.equal((await write(allocation)).updated_at, equipment.updated_at);

  const car = { action: 'vehicle_save', id: randomUUID(), vehicle_id: vehicle, site_id: site,
    assignee_id: worker, work_date: day, expected_updated_at: null };
  const booked = await write(car);
  assert.equal(booked.site_id, site);
  assert.equal(booked.assignee_id, worker);
  await assert.rejects(write({ ...car, id: randomUUID(), vehicle_id: maintained }), { code: '23P01' });
  await assert.rejects(write({ ...car, id: randomUUID(), site_id: secondSite }), { code: '23P01' });
  const legacy = await writeVehicle({ action: 'save', id: randomUUID(), vehicle_id: vehicle, site_id: site, assignee_id: null,
    periods: [period('2026-03-27', '2026-03-28')], expected_updated_at: null });
  await assert.rejects(write({ action: 'vehicle_remove', id: legacy.id, work_date: '2026-03-27', expected_updated_at: legacy.updated_at }),
    { code: 'PT409' });

  const before = weeklyProgramData(await read(site), monday);
  assert.equal(before.weekStart, monday);
  assert.equal(before.weekEnd, '2026-03-29');
  assert.equal(before.sites.length, 2);
  assert.equal(before.staff.length, 3);
  assert.equal(before.assignees.find(a => a.id === crew).group, 'external');
  assert.deepEqual(before.articles, [{ id: article, title: 'Scheda ' + article, unit: 'pz', available: true, quantity: '1.500' }]);
  assert.equal(before.equipment[0].quantity, '2.250');
  assert.equal(before.vehicleAssignments.length, 2);

  const latest = before.staff.find(a => a.id === original.id);
  const remove = { ...staff(), action: 'staff_remove', expected_updated_at: latest.updated_at };
  await assert.rejects(write({ ...remove, expected_updated_at: original.updated_at }), { code: 'PT409' });
  await write(remove);
  const after = await read();
  const afterStaff = after.staff.find(a => a.id === original.id);
  assert.deepEqual(afterStaff.periods, [period('2026-03-20', '2026-03-24'), period('2026-03-26', '2026-03-30')]);
  assert.deepEqual((await read(null, '2026-04-06')).staff[0].periods, [period('2026-04-03','2026-04-10'), adjacentPeriod]);
  assert.equal(after.equipment[0].assignee_id, worker);
  assert.equal(after.vehicleAssignments.find(a => a.id === booked.id).assignee_id, worker);
  await assert.rejects(write({ ...allocation, quantity: '3', expected_updated_at: equipment.updated_at }), { code: 'P0002' });
  await write({ ...allocation, assignee_id: crew, expected_updated_at: equipment.updated_at });
  await write({ ...car, assignee_id: crew, expected_updated_at: booked.updated_at });
  await stockRecord(randomUUID(), 'movement', 'recorded', { article_id: article, direction: 'out', quantity: '1.000' });
  assert.equal((await read()).articles[0].quantity, '0.500');

  const batches = ['2026-03-28', '2026-03-29'].map(workDate => staff(secondSite, crew, workDate));
  await assert.rejects(write({ action: 'staff_batch', entries: [...batches, staff(otherSite)] }), { code: 'P0002' });
  assert.equal((await read()).staff.find(a => a.site_id === secondSite && a.assignee_id === crew), undefined);
  await write({ action: 'staff_batch', entries: batches });
  assert.deepEqual((await read()).staff.find(a => a.site_id === secondSite && a.assignee_id === crew).periods,
    [period('2026-03-28', '2026-03-29')]);
  await assert.rejects(read(otherSite), { code: 'P0002' });
  await assert.rejects(read(null, day), { code: '22023' });
  assert.equal((await read(null, '9999-12-27')).weekEnd, '9999-12-31');

  await assert.rejects(db.query('delete from public.programme_equipment_assignments'), { code: '42501' });
  await signIn(outsider);
  assert.equal((await db.query('select * from public.programme_equipment_assignments')).rows.length, 0);
  await assert.rejects(read(), { code: '42501' });
  await assert.rejects(write(staff()), { code: '42501' });
  await assert.rejects(write({ ...allocation, site_id: otherSite }, otherOrg), { code: 'P0002' });
  await db.exec('set role anon');
  await assert.rejects(read(), { code: '42501' });
});
