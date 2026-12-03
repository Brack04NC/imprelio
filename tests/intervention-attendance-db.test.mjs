import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { actionSchema } from '../lib/domain.ts';
import { interventionAssignmentHoursError } from '../lib/agenda.ts';
import { demoAgenda, demoSeed, updateDemo } from '../lib/demo.ts';
import { buildNotifications, mergeNotificationHistory, notificationOccurrenceKey, summarizeIncompleteInterventions } from '../lib/notifications.ts';

const today = '2026-12-02';
const blankSources = { agenda: [], operations: [], quotes: [], pendingPdfs: [], workerDeadlines: [] };

test('Le assegnazioni di un intervento richiedono entrambi gli orari e il promemoria resta disponibile', () => {
  const site = demoSeed(today).sites[0];
  const payload = { action: 'job', id: randomUUID(), site_id: site.id, kind: 'assembly', due_date: today,
    time: '10:00', notes: '', status: 'scheduled', zone: '' };
  assert.equal(interventionAssignmentHoursError(payload), null);
  assert.match(interventionAssignmentHoursError({ ...payload, assignee_ids: [randomUUID()] }), /inizio e di fine/);
  assert.match(interventionAssignmentHoursError({ ...payload, vehicle_ids: [randomUUID()] }), /inizio e di fine/);
  assert.match(interventionAssignmentHoursError({ ...payload, equipment_ids: [randomUUID()] }), /inizio e di fine/);
  const assigned = { ...payload, end_time: '11:00', equipment_ids: [randomUUID()], vehicle_ids: [randomUUID()] };
  assert.equal(interventionAssignmentHoursError(assigned), null);
  const action = actionSchema.parse({ ...assigned, confirm_conflicts: 'a'.repeat(32) });
  assert.deepEqual(action.equipment_ids, assigned.equipment_ids);
  assert.deepEqual(action.vehicle_ids, assigned.vehicle_ids);
  assert.equal(actionSchema.safeParse({ ...assigned, confirm_conflicts: 'confirmed' }).success, false);
});

test('Un intervento può essere un promemoria e il relativo avviso passa in cronologia dopo il completamento', () => {
  const demo = demoSeed(today);
  const site = demo.sites[0];
  const worker = randomUUID();
  const created = {
    action: 'job', id: randomUUID(), site_id: site.id, kind: 'assembly', due_date: '2027-01-03', time: '10:00',
    notes: '', status: 'scheduled', zone: '',
  };
  assert.ok(actionSchema.safeParse(created).success);
  assert.equal(actionSchema.safeParse({ ...created, end_time: '10:00' }).success, false);
  assert.equal(actionSchema.safeParse({ ...created, time: null, end_time: '12:00' }).success, false);
  const future = updateDemo(demo, created);
  const notices = store => {
    const items = demoAgenda(store, { to: '9999-12-31', openOnly: false }).items;
    return buildNotifications({ ...blankSources, incompleteInterventions: summarizeIncompleteInterventions(items, today) }, today);
  };
  const id = 'agenda-incomplete:' + created.id;
  const active = notices(future).find(item => item.id === id);
  assert.equal(active.href, '/agenda?data=2027-01-03&intervento=' + created.id);
  assert.match(active.detail, /Orari da completare/);
  assert.match(active.detail, /Persone o squadre da indicare/);
  const completed = updateDemo(future, { ...created, end_time: '12:00', assignee_ids: [worker, worker] });
  assert.deepEqual(completed.jobs.find(job => job.id === created.id).assignee_ids, [worker]);
  const current = notices(completed);
  assert.ok(!current.some(item => item.id === id));
  const saved = [{ key: notificationOccurrenceKey(active), item: active, recorded_at: today + 'T09:00:00Z' }];
  assert.equal(mergeNotificationHistory(current, [], saved).find(item => item.id === saved[0].key).past, true);
});

test('La migrazione 056 conserva inizio, fine e assegnatari, riapre il cestino precedente e filtra gli avvisi per azienda', async t => {
  const db = await openReferenceSchema('202611180055');
  t.after(() => db.close());
  const [org, otherOrg, actor, site, otherSite, worker, outsider, invalidKind, legacy, historic, created, client, otherClient] =
    Array.from({ length: 13 }, randomUUID);
  await db.query(`insert into public.organizations (id,name) values ($1,'Prima'),($2,'Seconda')`, [org, otherOrg]);
  await db.query(`insert into auth.users (id,email) values ($1,'admin@example.test')`, [actor]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active)
    values ($1,$2,'admin@example.test','admin',true)`, [org, actor]);
  await db.query(`insert into public.clients (organization_id,id,name)
    values ($1,$2,'Cliente A'),($3,$4,'Cliente B')`, [org, client, otherOrg, otherClient]);
  await db.query(`insert into public.sites (organization_id,id,name,city,status,client_id)
    values ($1,$2,'A','Roma','active',$5),($3,$4,'B','Roma','active',$6)`, [org, site, otherOrg, otherSite, client, otherClient]);
  await db.query(`insert into public.operation_records (id,organization_id,kind,title,status,fields,lines)
    values ($1,$4,'worker','Mario','active','{}','[]'),($2,$5,'worker','Anna','active','{}','[]'),
      ($3,$4,'article','Ponteggio','active','{}','[]')`, [worker, outsider, invalidKind, org, otherOrg]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [actor]);
  const payload = (id, change = {}) => ({ action: 'job', id, site_id: site, kind: 'assembly', zone: '',
    due_date: today, time: '08:00', notes: '', status: 'scheduled', ...change });
  const write = data => db.query('select public.imprelio_write($1,$2)', [org, JSON.stringify(data)]);
  const trash = (id, action) => db.query(`select public.imprelio_trash_write($1,'intervention',$2,$3)`, [org, id, action]);
  await write(payload(legacy, { due_date: '2026-09-10' }));
  await trash(legacy, 'delete');
  await db.exec('reset role');
  const migration = new URL('../supabase/migrations/202611180056_interventi_presenze.sql', import.meta.url);
  await db.exec(await readFile(migration, 'utf8'));
  await db.query(`insert into public.interventions (id,organization_id,site_id,kind,due_date,status)
    values ($1,$2,$3,'survey',$4,'scheduled')`, [randomUUID(), otherOrg, otherSite, today]);
  await db.exec('set role authenticated');
  await trash(legacy, 'restore');
  await write(payload(historic, { due_date: '2026-09-11', status: 'done' }));
  await write(payload(created));

  const readIncomplete = async company => (await db.query('select * from public.imprelio_incomplete_interventions($1,$2)', [company, '2026-11-02'])).rows;
  assert.equal((await readIncomplete(otherOrg)).length, 0);
  const initial = await readIncomplete(org);
  assert.deepEqual(initial.filter(notice => notice.intervention_id === null).map(row => [row.site_id, row.historical_count]), [[site, 2]]);
  assert.equal(initial.find(notice => notice.intervention_id === created).missing_staff, true);
  assert.equal(initial.find(notice => notice.intervention_id === created).missing_time, true);
  const options = async worksite => (await db.query('select * from public.imprelio_intervention_staff($1,$2)', [org, worksite])).rows;
  assert.deepEqual((await options(site)).map(row => row.id), [worker]);
  assert.deepEqual(await options(otherSite), []);
  await assert.rejects(write(payload(created, { assignee_ids: [outsider] })), { code: 'P0002' });
  await assert.rejects(write(payload(created, { assignee_ids: [invalidKind] })), { code: 'P0002' });
  await assert.rejects(write(payload(created, { end_time: '08:00' })), { code: '22023' });

  const valid = payload(created, { assignee_ids: [worker, worker], end_time: '10:30' });
  await write(valid);
  assert.equal((await readIncomplete(org)).some(notice => notice.intervention_id === created), false);
  const record = async () => (await db.query('select end_time,assignee_ids from public.interventions where id=$1', [created])).rows[0];
  assert.deepEqual(await record(), { end_time: '10:30:00', assignee_ids: [worker] });
  await write(payload(created, { notes: 'Chiamare prima di partire' }));
  assert.deepEqual(await record(), { end_time: '10:30:00', assignee_ids: [worker] });
  await trash(created, 'delete');
  assert.equal(await record(), undefined);
  await trash(created, 'restore');
  assert.deepEqual(await record(), { end_time: '10:30:00', assignee_ids: [worker] });
});
