import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Le assegnazioni del personale conservano più periodi per cantiere e rispettano i confini aziendali e del cestino', async t => {
  const db = await openReferenceSchema();
  t.after(() => db.close());
  const [org, otherOrg, actor, otherActor, client, otherClient, site, secondSite, otherSite] = Array.from({ length: 9 }, randomUUID);
  const [worker, employee, internalCrew, externalCrew, article, otherWorker, assignment] = Array.from({ length: 7 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'uno@example.test',now()),($2,'due@example.test',now())", [actor, otherActor]);
  await db.query("insert into public.organization_members values ($1,$2,'uno@example.test','coordinator',true),($3,$4,'due@example.test','admin',true)", [org, actor, otherOrg, otherActor]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Primo'),($3,$4,'Secondo')", [org, client, otherOrg, otherClient]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Cantiere A','Roma','active'),($1,$4,$3,'Cantiere B','Roma','closed'),($5,$6,$7,'Cantiere C','Lodi','planned')`,
    [org, site, client, secondSite, otherOrg, otherSite, otherClient]);

  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  const writeRecord = (company, payload) => db.query('select public.imprelio_operation_write($1,$2)', [company, JSON.stringify(payload)]);
  const write = (company, payload) => db.query('select public.imprelio_site_staff_assignment_write($1,$2) as result', [company, JSON.stringify(payload)])
    .then(({ rows }) => rows[0].result);
  const visible = id => db.query('select id from public.site_staff_assignments where id=$1', [id]).then(({ rows }) => rows.length);
  const trash = (kind, id, action) => db.query('select public.imprelio_trash_write($1,$2,$3,$4)', [org, kind, id, action]);
  const period = (start_date, end_date = start_date) => ({ start_date, end_date });
  const ranges = [period('2026-11-19', '2026-11-22'), period('2026-11-25', '2026-11-30'), period('2026-12-20','2026-12-21')];
  const save = { action: 'save', id: assignment, site_id: site, assignee_id: worker, periods: [ranges[0]] };
  const remove = { action: 'remove', id: assignment, site_id: site };
  const person = (id, kind, fields = {}) => ({ action: 'save', id, kind, fields,
    status: kind === 'crew' ? 'available' : 'active', title: 'Scheda di prova', lines: [] });

  await signIn(otherActor);
  await writeRecord(otherOrg, person(otherWorker, 'worker'));
  await signIn(actor);
  for (const record of [person(worker, 'worker'), person(employee, 'employee'), person(article, 'article'),
    person(internalCrew, 'crew', { team_type: 'internal' }), person(externalCrew, 'crew', { team_type: 'external' })]) {
    await writeRecord(org, record);
  }
  const first = await write(org, save);
  const modified = { ...save, periods: [ranges[2], ranges[0], ranges[1]], expected_updated_at: first.updated_at };
  const extended = await write(org, modified);
  assert.deepEqual(extended.periods, ranges);
  assert.equal(extended.created_at, first.created_at);
  assert.notEqual(extended.updated_at, first.updated_at);
  assert.deepEqual(await write(org, modified), extended);
  await assert.rejects(write(org, { ...save, periods: [ranges[0], ranges[1]], expected_updated_at: first.updated_at }), { code: 'PT409' });
  await assert.rejects(write(org, { ...remove, expected_updated_at: first.updated_at }), { code: 'PT409' });
  await assert.rejects(write(org, save), { code: 'PT409' });
  await assert.rejects(write(org, remove), { code: 'PT409' });
  const latest = await write(org, { ...save, periods: ranges.slice(1), expected_updated_at: extended.updated_at });
  assert.deepEqual(latest.periods, ranges.slice(1));
  const removeLatest = { ...remove, expected_updated_at: latest.updated_at };
  for (const assignee_id of [employee, internalCrew, externalCrew]) {
    assert.equal((await write(org, { ...save, id: randomUUID(), assignee_id })).assignee_id, assignee_id);
  }
  const parallelSite = await write(org, { ...save, id: randomUUID(), site_id: secondSite });
  assert.deepEqual(parallelSite.periods, save.periods);
  await assert.rejects(write(org, { ...save, id: randomUUID() }), { code: '23505' });
  await assert.rejects(write(org, { ...save, site_id: secondSite }), { code: 'P0002' });
  await assert.rejects(write(org, { ...remove, site_id: secondSite }), { code: 'P0002' });
  assert.equal(await visible(assignment), 1);

  for (const periods of [[], [period('2026-02-30')], [period('2026-11-21','2026-11-20')], [{ start_date: '2026-11-21' }],
    Array.from({ length: 51 }, () => ranges[0])]) {
    await assert.rejects(write(org, { ...save, periods }), { code: '22023' });
  }
  await assert.rejects(write(org, { ...save, periods: [ranges[0], period('2026-11-22')] }), { code: '23P01' });
  for (const assignee_id of [article, otherWorker]) await assert.rejects(write(org, { ...save, assignee_id }), { code: 'P0002' });
  await assert.rejects(write(org, { ...save, site_id: otherSite }), { code: 'P0002' });
  await assert.rejects(db.query('delete from public.site_staff_assignments'), { code: '42501' });

  await writeRecord(org, { action: 'archive', id: worker, kind: 'worker' });
  assert.equal(await visible(assignment), 1);
  await assert.rejects(write(org, save), { code: 'P0002' });
  await assert.rejects(write(org, { ...save, assignee_id: externalCrew }), { code: 'P0002' });
  await assert.rejects(write(org, remove), { code: 'P0002' });
  await writeRecord(org, { action: 'restore', id: worker, kind: 'worker' });
  for (const [kind, id] of [['operation', worker], ['site', site]]) {
    await trash(kind, id, 'delete');
    assert.equal(await visible(assignment), 0);
    await assert.rejects(write(org, save), { code: 'P0002' });
    await assert.rejects(write(org, remove), { code: 'P0002' });
    await trash(kind, id, 'restore');
    assert.equal(await visible(assignment), 1);
  }

  await signIn(otherActor);
  assert.equal(await visible(assignment), 0);
  await assert.rejects(write(org, save), { code: '42501' });
  await assert.rejects(write(org, remove), { code: '42501' });
  assert.equal(await write(otherOrg, { ...remove, site_id: otherSite }), null);
  await db.exec('set role anon');
  await assert.rejects(visible(assignment), { code: '42501' });
  await assert.rejects(write(org, remove), { code: '42501' });

  await signIn(actor);
  assert.equal(await visible(assignment), 1);
  assert.equal(await write(org, removeLatest), null);
  assert.equal(await write(org, removeLatest), null);
  await assert.rejects(write(org, modified), { code: 'PT409' });
  assert.equal(await visible(assignment), 0);
  assert.equal(await visible(parallelSite.id), 1);
});
