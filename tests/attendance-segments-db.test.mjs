import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('La conferma raggruppata conserva le singole fasce e può essere ripetuta soltanto sui dati confermati', async t => {
  const db = await openReferenceSchema('202611180070');
  t.after(() => db.close());
  const [org, manager, client, site, person, programme] = Array.from({ length: 6 }, randomUUID);
  const legacyDay = '2025-11-10';
  const groupedDay = '2025-11-12';
  const narrowedDay = '2025-11-13';
  const extendedDay = '2025-11-14';
  const atomicBatchDay = '2025-11-15';
  await db.query("insert into public.organizations values ($1,'Imprelio')", [org]);
  await db.query("insert into auth.users values ($1,'admin@example.test',now())", [manager]);
  await db.query("insert into public.organization_members (organization_id,user_id,email,role,active) values ($1,$2,'admin@example.test','admin',true)",
    [org, manager]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query("insert into public.sites (organization_id,id,client_id,name,city,status) values ($1,$2,$3,'Via Roma','Roma','active')",
    [org, site, client]);
  await db.query(`insert into public.operation_records (organization_id,id,kind,title,status,fields,lines)
    values ($1,$2,'worker','Anna','active','{}','[]')`, [org, person]);
  const period = (day, start_time, end_time) => ({ start_date: day, end_date: day, start_time, end_time });
  const dates = [legacyDay, groupedDay, narrowedDay, extendedDay, atomicBatchDay];
  const periods = dates.flatMap(day => [period(day, '11:00', '12:00'), period(day, '12:00', '13:00')]);
  periods.push(period(atomicBatchDay, '15:00', '16:00'));
  await db.query(`insert into public.site_staff_assignments (organization_id,id,site_id,assignee_id,periods)
    values ($1,$2,$3,$4,$5)`, [org, programme, site, person, JSON.stringify(periods)]);

  async function signIn() {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [manager]);
  }
  async function proposals(day) {
    return (await db.query('select public.imprelio_attendance_proposals($1,$2,$2,$3) as value', [org, day, person])).rows[0].value;
  }
  async function confirm(...items) {
    return (await db.query("select public.imprelio_review_attendance_proposals($1,'confirm',$2) as value",
      [org, JSON.stringify(items)])).rows[0].value;
  }
  const selection = ({ id, work_date, person_id }, replacement) => ({ id, work_date, person_id, replacement });
  const times = rows => rows.map(row => [row.start_time?.slice(0, 5), row.end_time?.slice(0, 5)]);
  const replacement = (start_time, end_time) => ({ start_time, end_time, site_id: site });

  await signIn();
  const [legacy] = (await proposals(legacyDay)).proposals;
  const legacySaved = await confirm(selection(legacy));
  assert.deepEqual(times(legacySaved), [['11:00', '13:00']]);
  const [previous] = (await proposals(groupedDay)).proposals;

  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/202611180071_dettaglio_fasce_presenze.sql', import.meta.url), 'utf8'));
  await signIn();
  assert.deepEqual(await confirm(selection(legacy)), legacySaved);

  const grouped = await proposals(groupedDay);
  assert.equal(grouped.proposals.length, 1);
  const [row] = grouped.proposals;
  assert.equal(row.id, previous.id);
  assert.deepEqual(times([row]), [['11:00', '13:00']]);
  assert.deepEqual(times(row.periods), [['11:00', '12:00'], ['12:00', '13:00']]);
  const saved = await confirm(selection(row));
  assert.deepEqual(times(saved), [['11:00', '12:00'], ['12:00', '13:00']]);
  assert.deepEqual(await confirm(selection(row)), saved);
  const after = await proposals(groupedDay);
  assert.equal(after.confirmedMinutes, 120);
  assert.deepEqual(after.proposals, []);

  const [narrowed] = (await proposals(narrowedDay)).proposals;
  assert.deepEqual(times(await confirm(selection(narrowed, replacement('11:15', '12:45')))),
    [['11:15', '12:00'], ['12:00', '12:45']]);
  const [extended] = (await proposals(extendedDay)).proposals;
  assert.deepEqual(times(await confirm(selection(extended, replacement('10:45', '13:15')))),
    [['10:45', '13:15']]);

  const batch = (await proposals(atomicBatchDay)).proposals;
  const morning = batch.find(item => item.start_time === '11:00');
  const afternoon = batch.find(item => item.start_time === '15:00');
  await assert.rejects(confirm(selection(morning), selection(afternoon, replacement('12:30', '13:30'))), { code: '23P01' });
  assert.equal((await proposals(atomicBatchDay)).confirmedMinutes, 0);

  await db.query('select public.imprelio_attendance_write($1,$2)', [org,
    JSON.stringify({ action: 'remove', id: saved[0].id })]);
  await assert.rejects(confirm(selection(row)), { code: 'PT409' });
  await db.exec('reset role');
  await db.query('update public.site_staff_assignments set periods=$1 where organization_id=$2 and id=$3', [
    JSON.stringify(periods.map(item => item.start_date === groupedDay && item.start_time === '11:00'
      ? { ...item, start_time: '10:30' } : item)), org, programme,
  ]);
  await signIn();
  assert.ok((await proposals(groupedDay)).proposals.some(item => item.reason === 'source_changed'));
});
