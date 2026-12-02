import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Lo storico delle squadre identifica le persone alla data di lavoro e isola le aziende', async t => {
  const db = await openReferenceSchema('202611180057');
  t.after(() => db.close());
  const [org, otherOrg, admin, coordinator, outsider, crew, secondCrew, firstPerson, secondPerson, outsiderPerson, firstPeriod] = Array.from({ length: 11 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'prima@example.test',now()),($2,'coord@example.test',now()),($3,'seconda@example.test',now())",
    [admin, coordinator, outsider]);
  await db.query(`insert into public.organization_members values
    ($1,$2,'prima@example.test','admin',true),($1,$3,'coord@example.test','coordinator',true),($4,$5,'seconda@example.test','admin',true)`,
    [org, admin, coordinator, otherOrg, outsider]);
  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  const writeRecord = (company, id, kind, fields = {}) => db.query('select public.imprelio_operation_write($1,$2)', [company,
    JSON.stringify({ action: 'save', id, kind, fields, status: kind === 'crew' ? 'available' : 'active', title: 'Scheda di prova', lines: [] })]);
  const write = (company, payload) => db.query('select public.imprelio_crew_membership_write($1,$2) as result', [company, JSON.stringify(payload)])
    .then(({ rows }) => rows[0].result);
  const membership = { action: 'save', id: firstPeriod, crew_id: crew, person_id: firstPerson, start_date: '2026-11-01', end_date: null, expected_updated_at: null };
  const visible = () => db.query('select person_id from public.crew_memberships').then(({ rows }) => rows);

  await signIn(outsider);
  await writeRecord(otherOrg, outsiderPerson, 'worker');
  await signIn(admin);
  await writeRecord(org, crew, 'crew', { team_type: 'external' });
  await writeRecord(org, secondCrew, 'crew', { team_type: 'internal' });
  await writeRecord(org, firstPerson, 'worker');
  await writeRecord(org, secondPerson, 'employee');
  const first = await write(org, membership);
  assert.equal(first.end_date, null);
  assert.deepEqual(await write(org, membership), first);
  await assert.rejects(write(org, { ...membership, id: randomUUID(), person_id: outsiderPerson }), { code: 'P0002' });
  await assert.rejects(write(org, { ...membership, id: randomUUID(), person_id: secondCrew }), { code: 'P0002' });
  await assert.rejects(write(org, { ...membership, id: randomUUID(), start_date: '2026-11-12' }), { code: '23P01' });
  await assert.rejects(write(org, { ...membership, end_date: '2026-10-15', expected_updated_at: first.updated_at }), { code: '22023' });
  await assert.rejects(write(org, { ...membership, end_date: '2026-11-27' }), { code: 'PT409' });
  const closed = await write(org, { ...membership, end_date: '2026-11-27', expected_updated_at: first.updated_at });
  assert.equal(closed.end_date, '2026-11-27');
  await assert.rejects(write(org, { ...membership, id: randomUUID(), start_date: '2026-11-27' }), { code: '23P01' });
  await write(org, { ...membership, id: randomUUID(), person_id: secondPerson, start_date: '2026-11-28' });
  await write(org, { ...membership, id: randomUUID(), crew_id: secondCrew, person_id: secondPerson, start_date: '2026-12-01' });

  await db.query('select public.imprelio_operation_write($1,$2)', [org, JSON.stringify({ action: 'archive', id: firstPerson, kind: 'worker' })]);
  await assert.rejects(db.query('select * from imprelio_private.crew_members_on($1,$2,$3)', [org, crew, '2026-11-27']), { code: '42501' });
  await db.exec('reset role');
  const resolved = day => db.query('select * from imprelio_private.crew_members_on($1,$2,$3)', [org, crew, day]).then(({ rows }) => rows.map(row => row.person_id));
  assert.deepEqual(await resolved('2026-10-31'), []);
  assert.deepEqual(await resolved('2026-11-27'), [firstPerson]);
  assert.deepEqual(await resolved('2026-11-28'), [secondPerson]);

  await signIn(coordinator);
  assert.equal((await visible()).length, 3);
  await assert.rejects(write(org, { ...membership, action: 'remove' }), { code: '42501' });
  await assert.rejects(db.query('delete from public.crew_memberships'), { code: '42501' });
  await signIn(outsider);
  assert.deepEqual(await visible(), []);
  await assert.rejects(write(org, membership), { code: '42501' });
  await signIn(admin);
  await db.query("select public.imprelio_trash_write($1,'operation',$2,'delete')", [org, crew]);
  assert.equal((await visible()).length, 1);
  await db.query("select public.imprelio_trash_write($1,'operation',$2,'restore')", [org, crew]);
  const remove = { action: 'remove', id: firstPeriod, crew_id: crew, expected_updated_at: closed.updated_at };
  await assert.rejects(write(org, { ...remove, expected_updated_at: first.updated_at }), { code: 'PT409' });
  await write(org, remove);
  await write(org, remove);
  assert.equal((await visible()).length, 2);
});
