import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Le presenze multiple sono atomiche, ripetibili e isolate per azienda', async t => {
  const db = await openReferenceSchema('202611180022');
  t.after(() => db.close());
  const [org, otherOrg, actor, otherActor, worker, employee, foreignWorker, site, client] = Array.from({ length: 9 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'uno@example.test',now()),($2,'due@example.test',now())", [actor, otherActor]);
  await db.query("insert into public.organization_members values ($1,$2,'uno@example.test','coordinator',true),($3,$4,'due@example.test','admin',true)", [org, actor, otherOrg, otherActor]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente di prova')", [org, client]);
  await db.query("insert into public.sites (organization_id,id,client_id,name,city,status) values ($1,$2,$3,'Cantiere','Roma','active')", [org, site, client]);
  await db.query(`insert into public.operation_records (organization_id,id,kind,title,status,fields,lines) values
    ($1,$2,'worker','Operaio','active','{}','[]'), ($1,$3,'employee','Dipendente','active','{}','[]'),
    ($4,$5,'worker','Altro operaio','active','{}','[]')`, [org, worker, employee, otherOrg, foreignWorker]);

  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  const batch = (payload, company = org) => db.query('select public.imprelio_attendance_create_batch($1,$2) as entries',
    [company, JSON.stringify(payload)]).then(({ rows }) => rows[0].entries);
  const read = id => db.query('select to_jsonb(e) as entry from public.attendance_entries e where organization_id=$1 and id=$2',
    [org, id]).then(({ rows }) => rows[0]?.entry);
  const trash = (kind, id, action) => db.query('select public.imprelio_trash_write($1,$2,$3,$4)', [org, kind, id, action]);
  const archive = action => db.query('select public.imprelio_operation_write($1,$2)',
    [org, JSON.stringify({ action, kind: 'worker', id: worker })]);
  const work = (person, start, end, overrides = {}) => ({
    action: 'save', id: randomUUID(), person_id: person, work_date: '2026-11-26', kind: 'work',
    start_time: start, end_time: end, workplace: 'site', site_id: site, ...overrides,
  });
  const [morning, afternoon, colleague] = [work(worker, '08:00', '12:00'), work(worker, '12:00', '17:00'), work(employee, '08:00', '12:00')];
  await signIn(actor);
  const entries = await batch([morning, afternoon, colleague]);
  assert.deepEqual(entries.map(row => row.id), [morning.id, afternoon.id, colleague.id]);
  assert.deepEqual(await batch([morning, afternoon, colleague]), entries);
  assert.deepEqual(await read(morning.id), entries[0]);

  const available = work(employee, '13:00', '17:00');
  const overlap = work(worker, '11:00', '13:00');
  await assert.rejects(batch([available, overlap]), { code: '23P01', detail: overlap.id });
  assert.equal(await read(available.id), undefined);
  const conflictingEdit = { ...morning, start_time: '09:00' };
  await assert.rejects(batch([available, conflictingEdit]), { code: '23505', detail: morning.id });
  assert.deepEqual(await read(morning.id), entries[0]);
  assert.equal(await read(available.id), undefined);
  await assert.rejects(batch([available, available]), { code: '23505', detail: available.id });
  assert.equal(await read(available.id), undefined);
  const overlapsNew = work(employee, '16:30', '18:00');
  await assert.rejects(batch([available, overlapsNew]), { code: '23P01', detail: overlapsNew.id });
  assert.equal(await read(available.id), undefined);

  for (const input of [[], {}, null, Array(401).fill(morning), [{ ...morning, notes: 'A'.repeat(524288) }],
    [available, { action: 'remove', id: morning.id }], [{ ...morning, id: randomUUID(), work_date: '2026-02-30' }]]) {
    await assert.rejects(batch(input), { code: '22023' });
  }
  assert.equal(await read(available.id), undefined);
  const foreign = work(foreignWorker, '13:00', '17:00');
  await assert.rejects(batch([available, foreign]), { code: 'P0002', detail: foreign.id });
  await assert.rejects(batch([available], otherOrg), { code: '42501' });
  await archive('archive');
  await assert.rejects(batch([available, morning]), { code: 'P0002', detail: morning.id });
  await archive('restore');
  await trash('site', site, 'delete');
  await assert.rejects(batch([colleague]), { code: 'P0002', detail: colleague.id });
  await trash('site', site, 'restore');
  await trash('operation', employee, 'delete');
  await assert.rejects(batch([morning, colleague]), { code: 'P0002', detail: colleague.id });
  await trash('operation', employee, 'restore');
  assert.deepEqual(await read(morning.id), entries[0]);
  assert.equal(await read(available.id), undefined);

  const allDay = { action: 'save', id: randomUUID(), person_id: employee, kind: 'leave', work_date: '2026-11-27' };
  const absence = (await batch([allDay]))[0];
  assert.equal(absence.start_time, null);
  assert.deepEqual(await batch([{ ...allDay, start_time: null, end_time: null, workplace: null, site_id: null }]), [absence]);
  const sameDay = work(employee, '13:00', '17:00', { work_date: allDay.work_date });
  await assert.rejects(batch([sameDay]), { code: '23P01', detail: sameDay.id });

  const hhmm = minute => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
  const fullBatch = Array.from({ length: 400 }, (_, index) =>
    work(worker, hhmm(index), hhmm(index + 1), { work_date: '2026-11-28' }));
  assert.deepEqual((await batch(fullBatch)).map(row => row.id), fullBatch.map(item => item.id));

  await signIn(otherActor);
  await assert.rejects(batch([morning]), { code: '42501' });
  assert.equal(await read(morning.id), undefined);
  await db.exec('set role anon');
  await assert.rejects(batch([available]), { code: '42501' });
});
