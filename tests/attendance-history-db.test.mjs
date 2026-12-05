import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const migration = new URL('../supabase/migrations/202611180077_rettifica_presenze_storiche.sql', import.meta.url);
const firstDay = '2025-11-12';
const secondDay = '2025-11-13';
const thirdDay = '2025-11-14';
const future = '2099-12-01';
const slot = (day, start_time, end_time) => ({ start_date: day, end_date: day, start_time, end_time });
const times = entries => entries.map(row => [row.start_time.slice(0, 5), row.end_time.slice(0, 5)]);
const reviewItem = ({ id, work_date, person_id }) => ({ id, work_date, person_id });

test('Fine mese dopo archiviazione e riapertura di conferme con storico, singole fasce e tentativi sicuri', async t => {
  const db = await openReferenceSchema('202611180074');
  t.after(() => db.close());
  const [org, manager, coordinator, client, site, person, colleague, programme] = Array.from({ length: 8 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Imprelio')", [org]);
  await db.query("insert into auth.users values ($1,'personale@example.test',now()),($2,'coord@example.test',now())", [manager, coordinator]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'personale@example.test','personnel',true),($1,$3,'coord@example.test','coordinator',true)`, [org, manager, coordinator]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query("insert into public.sites (organization_id,id,client_id,name,city,status) values ($1,$2,$3,'Cantiere','Roma','active')", [org, site, client]);
  await db.query(`insert into public.operation_records (organization_id,id,kind,title,status,fields,lines) values
    ($1,$2,'worker','Anna','active','{}','[]'),($1,$3,'worker','Mario','active','{}','[]')`, [org, person, colleague]);
  const periods = [firstDay, secondDay, future].flatMap(day => [slot(day, '11:00', '12:00'), slot(day, '12:00', '13:00')]);
  await db.query(`insert into public.site_staff_assignments (organization_id,id,site_id,assignee_id,periods)
    values ($1,$2,$3,$4,$5)`, [org, programme, site, person, JSON.stringify(periods)]);

  const rpc = (statement, values) => db.query(statement, values).then(result => result.rows[0].value);
  const proposals = day => rpc('select public.imprelio_attendance_proposals($1,$2,$2,$3) as value', [org, day, person]);
  const confirm = item => rpc("select public.imprelio_review_attendance_proposals($1,'confirm',$2) as value", [org, JSON.stringify([reviewItem(item)])]);
  const write = payload => rpc('select public.imprelio_attendance_write($1,$2) as value', [org, JSON.stringify(payload)]);
  const batch = (...entries) => rpc('select public.imprelio_attendance_create_batch($1,$2) as value', [org, JSON.stringify(entries)]);
  const manual = (day, overrides = {}) => ({ action: 'save', id: randomUUID(), person_id: person, work_date: day,
    kind: 'work', start_time: '14:00', end_time: '15:00', workplace: 'office', ...overrides });
  async function signIn(user = manager) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  await signIn();
  const [legacy] = (await proposals(firstDay)).proposals;
  const prior = await confirm(legacy);
  await write({ action: 'remove', id: prior[0].id });
  assert.equal((await proposals(firstDay)).proposals.length, 0);
  await db.query('select public.imprelio_operation_write($1,$2)', [org, JSON.stringify({ action: 'archive', id: person, kind: 'worker' })]);
  assert.ok((await proposals(secondDay)).proposals.some(row => row.reason === 'unavailable_person'));

  await db.exec('reset role');
  await db.exec(await readFile(migration, 'utf8'));
  await signIn();
  const [reopened] = (await proposals(firstDay)).proposals;
  assert.equal(reopened.status, 'pending');
  assert.notEqual(reopened.id, legacy.id);
  assert.deepEqual(times([reopened]), [['11:00', '12:00']]);
  await assert.rejects(confirm(legacy), { code: 'PT409' });
  const [replacement] = await confirm(reopened);
  assert.deepEqual(await confirm(reopened), [replacement]);
  assert.equal((await proposals(firstDay)).confirmedMinutes, 120);

  const [historic] = (await proposals(secondDay)).proposals;
  assert.equal(historic.status, 'pending');
  const full = await rpc('select public.imprelio_attendance_proposals($1,$2,$3,null,null,$4) as value',
    [org, firstDay, thirdDay, secondDay]);
  const selectedDay = await rpc('select public.imprelio_attendance_proposal_page($1,$2,$3,null,null,$4,null,false) as value',
    [org, firstDay, thirdDay, secondDay]);
  assert.deepEqual(selectedDay.proposals, full.proposals);
  assert.deepEqual(selectedDay.counts, {});
  assert.equal(selectedDay.confirmedMinutes, null);
  assert.equal(full.confirmedMinutes, 120);
  assert.equal(full.counts[secondDay].pending, 1);
  const grouped = await confirm(historic);
  assert.deepEqual(times(grouped), [['11:00', '12:00'], ['12:00', '13:00']]);
  const removal = { action: 'remove', id: grouped[1].id, expected_updated_at: grouped[1].updated_at,
    correction_reason: 'Orario effettivo da riconfermare' };
  assert.equal(await write(removal), null);
  assert.equal(await write(removal), null);
  const after = await proposals(secondDay);
  assert.equal(after.confirmedMinutes, 60);
  assert.deepEqual(times(after.proposals), [['12:00', '13:00']]);
  assert.notEqual(after.proposals[0].id, historic.id);
  await assert.rejects(confirm(historic), { code: 'PT409' });
  const [reconfirmed] = await confirm(after.proposals[0]);
  assert.equal((await proposals(secondDay)).confirmedMinutes, 120);
  assert.deepEqual((await proposals(secondDay)).proposals, []);

  const [saved] = await batch(manual(thirdDay));
  const amended = manual(thirdDay, { id: saved.id, end_time: '15:15', expected_updated_at: saved.updated_at,
    correction_reason: 'Corretta l’ora di uscita' });
  await write(amended);
  await assert.rejects(write(amended), { code: 'PT409' });
  await assert.rejects(write(manual(future)), { code: 'P0002' });
  await assert.rejects(write(manual(thirdDay, { id: saved.id, person_id: colleague })), { code: 'P0002' });
  assert.ok((await proposals(future)).proposals.every(row => row.reason === 'unavailable_person'));

  const transfer = manual(thirdDay, { id: replacement.id, start_time: '11:00', end_time: '12:00',
    workplace: 'site', site_id: site, expected_updated_at: replacement.updated_at,
    correction_reason: 'Registrazione attribuita a un giorno errato' });
  await write(transfer);
  const originalDay = await proposals(firstDay);
  assert.equal(originalDay.confirmedMinutes, 60);
  assert.deepEqual(times(originalDay.proposals), [['11:00', '12:00']]);
  assert.notEqual(originalDay.proposals[0].id, reopened.id);
  await assert.rejects(confirm(reopened), { code: 'PT409' });
  assert.equal((await proposals(thirdDay)).confirmedMinutes, 135);

  const shorter = manual(secondDay, { id: reconfirmed.id, start_time: '12:00', end_time: '12:30',
    workplace: 'site', site_id: site, expected_updated_at: reconfirmed.updated_at,
    correction_reason: 'Registrata uscita anticipata' });
  const shortened = await write(shorter);
  const shortenedDay = await proposals(secondDay);
  assert.equal(shortenedDay.confirmedMinutes, 90);
  assert.deepEqual(times(shortenedDay.proposals), [['12:30', '13:00']]);
  await assert.rejects(confirm(after.proposals[0]), { code: 'PT409' });
  await write({ ...shorter, end_time: '13:00', expected_updated_at: shortened.updated_at,
    correction_reason: 'Verificato orario completo' });
  assert.equal((await proposals(secondDay)).confirmedMinutes, 120);
  assert.deepEqual((await proposals(secondDay)).proposals, []);

  await signIn(coordinator);
  await assert.rejects(write(manual(thirdDay)), { code: '42501' });
  await db.exec('reset role');
  const history = (await db.query(`select attendance_id, changed_by, reason, reopened_reviews
    from imprelio_private.attendance_changes where organization_id = $1 and
    (reopened_reviews <> '[]'::jsonb or reason is not null) order by id`, [org])).rows;
  assert.deepEqual(history.map(row => [row.attendance_id, row.changed_by, row.reason, row.reopened_reviews[0]?.proposal_id]), [
    [prior[0].id, manager, null, legacy.id],
    [grouped[1].id, manager, removal.correction_reason, historic.id],
    [saved.id, manager, amended.correction_reason, undefined],
    [replacement.id, manager, transfer.correction_reason, reopened.id],
    [reconfirmed.id, manager, shorter.correction_reason, after.proposals[0].id],
    [reconfirmed.id, manager, 'Verificato orario completo', undefined],
  ]);
});
