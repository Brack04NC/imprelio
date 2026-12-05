import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { makeZip } from 'client-zip';
import { assembleBackup } from '../lib/backup.ts';
import { buildRestoreSubmission, inspectWorkspaceBackup } from '../lib/backup-restore.ts';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('L’anteprima legge lo ZIP Imprelio e segnala gli allegati corrotti', async () => {
  const identity = { org: { id: randomUUID(), name: 'Sala Ponteggi' }, demo: false };
  const original = { id: randomUUID(), source: 'intake', file_name: 'documento.pdf', mime_type: 'application/pdf', size_bytes: 9, site_id: null };
  const snapshot = { datasets: { clients: [{ id: randomUUID(), name: 'Cliente precedente' }] }, originals: [original], unavailable: [] };
  const file = new Blob(['%PDF-test'], { type: 'application/pdf' });
  const { blob } = await assembleBackup(identity, { dimensione: 'normale' }, snapshot, new Date('2026-12-02T10:00:00Z'),
    async () => file, () => {}, new AbortController().signal);
  const inspection = await inspectWorkspaceBackup(blob);
  assert.equal(inspection.manifest.originals[0].file_name, original.file_name);
  assert.equal(inspection.manifest.datasets.clients, 1);
  assert.deepEqual(inspection.damaged, []);
  assert.equal(buildRestoreSubmission(inspection, 'preview').clients[0].phone, '');

  const bytes = new Uint8Array(await blob.arrayBuffer());
  const signature = new TextEncoder().encode('%PDF-test');
  const signaturePosition = bytes.findIndex((byte, index) => byte === signature[0] && signature.every((value, i) => bytes[index + i] === value));
  assert.ok(signaturePosition > 0);
  bytes[signaturePosition] ^= 0xff;
  assert.deepEqual((await inspectWorkspaceBackup(new Blob([bytes]))).damaged, [original.file_name]);
  const unrelated = await new Response(makeZip([
    { name: 'dati.json', input: '{}' }, { name: 'impostazioni.json', input: '{}' }, { name: '../manifesto.json', input: '{}' },
  ])).blob();
  await assert.rejects(inspectWorkspaceBackup(unrelated), /formato diverso/);
});

test('Ripristino con anteprima, duplicati e vincoli aziendali per clienti, cantieri e interventi', async t => {
  const db = await openReferenceSchema('202611180067');
  t.after(() => db.close());
  const [org, otherOrg, admin, coordinator, client, duplicate, site, blockedSite, intervention, foreignPerson, equipment, vehicle] = Array.from({ length: 12 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'admin@example.test',now()),($2,'coord@example.test',now())", [admin, coordinator]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'admin@example.test','admin',true),($1,$3,'coord@example.test','coordinator',true),($4,$2,'admin@example.test','admin',true)`,
    [org, admin, coordinator, otherOrg]);
  await db.query(`insert into public.operation_records (id,organization_id,kind,title,status,fields,lines)
    values ($1,$2,'worker','Altro operaio','active','{}','[]')`, [foreignPerson, otherOrg]);
  await db.query(`insert into public.operation_records (id,organization_id,kind,title,status,fields,lines) values
    ($1,$3,'article','Trapano','active','{"category":"equipment"}','[]'),
    ($2,$3,'article','Camion','active','{"category":"vehicles"}','[]')`, [equipment, vehicle, org]);
  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  const payload = {
    source_org: org, operation: 'preview', clients: [{ id: client, name: 'Cliente A' }, { id: duplicate, name: 'Cliente a' }],
    sites: [{ id: site, client_id: client, name: 'Cantiere A', city: 'Roma', status: 'active' },
      { id: blockedSite, client_id: duplicate, name: 'Cantiere B', city: 'Roma', status: 'active' }],
    interventions: [{ id: intervention, site_id: site, due_date: '2026-12-03', kind: 'assembly', status: 'scheduled', time: '09:00', end_time: '10:00', equipment_ids: [equipment], vehicle_ids: [vehicle] },
      { id: randomUUID(), site_id: site, due_date: '2026-12-03', kind: 'assembly', status: 'scheduled', assignee_ids: [foreignPerson] }],
  };
  const restore = (company, backup) => db.query('select public.imprelio_restore_backup($1,$2) result', [company, JSON.stringify(backup)])
    .then(({ rows }) => rows[0].result);

  await signIn(coordinator);
  await assert.rejects(restore(org, payload), { code: '42501' });
  await signIn(admin);
  await assert.rejects(restore(otherOrg, payload), { code: '22023' });
  const expected = { clients: { ready: 1, duplicates: 1, blocked: 0 }, sites: { ready: 1, duplicates: 0, blocked: 1 },
    interventions: { ready: 1, duplicates: 0, blocked: 1 } };
  assert.deepEqual(await restore(org, payload), expected);
  assert.equal((await db.query('select id from public.clients')).rows.length, 0);
  assert.deepEqual(await restore(org, { ...payload, operation: 'restore' }), expected);
  assert.deepEqual((await db.query('select name from public.clients')).rows, [{ name: 'Cliente A' }]);
  assert.deepEqual((await db.query('select id,client_id from public.sites')).rows, [{ id: site, client_id: client }]);
  assert.deepEqual((await db.query('select id,end_time,equipment_ids,vehicle_ids from public.interventions')).rows,
    [{ id: intervention, end_time: '10:00:00', equipment_ids: [equipment], vehicle_ids: [vehicle] }]);
  const retry = await restore(org, { ...payload, operation: 'restore', clients: [{ id: client, name: 'Sovrascrittura' }] });
  assert.equal(retry.clients.duplicates, 1);
  assert.equal(retry.interventions.ready, 0);
  assert.deepEqual((await db.query('select name from public.clients')).rows, [{ name: 'Cliente A' }]);
});

test('Il ripristino degli interventi attivi rispetta le disponibilità e l’anteprima non consuma numeri di cantiere', async t => {
  const db = await openReferenceSchema('202611180080');
  t.after(() => db.close());
  const [org, admin, customer, existingSite, newCustomer, newSite, truck, tools, worker, archived] = Array.from({ length: 10 }, randomUUID);
  const day = '2090-10-10';
  await db.query("insert into public.organizations values ($1,'Imprelio collaudo')", [org]);
  await db.query("insert into auth.users (id,email,email_confirmed_at) values ($1,'admin@example.test',now())", [admin]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active)
    values ($1,$2,'admin@example.test','admin',true)`, [org, admin]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente attivo')", [org, customer]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status)
    values ($1,$2,$3,'Cantiere attivo','Roma','active')`, [org, existingSite, customer]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines,archived) values
    ($1,$2,'Furgone','article','active','{"category":"vehicles"}','[]',false),
    ($1,$3,'Trapano','article','active','{"category":"equipment","unit":"pz","stock_min":"1"}','[]',false),
    ($1,$4,'Anna','worker','active','{}','[]',false),($1,$5,'Angelo','worker','active','{}','[]',true)`,
  [org, truck, tools, worker, archived]);
  await db.query(`insert into public.attendance_entries (id,organization_id,person_id,work_date,kind,start_time,end_time)
    values (gen_random_uuid(),$1,$2,$3,'leave','10:00','11:00')`, [org, worker, day]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);
  const job = overrides => ({ id: randomUUID(), site_id: newSite, kind: 'assembly', status: 'scheduled',
    due_date: day, time: '10:00', end_time: '12:00', zone: '', notes: '', ...overrides });
  const liveJob = job({ action: 'job', site_id: existingSite, vehicle_ids: [truck] });
  await db.query('select public.imprelio_write($1,$2)', [org, liveJob]);
  const adjacent = job({ vehicle_ids: [truck], time: '12:00', end_time: '13:00' });
  const historic = job({ due_date: '2021-10-10', status: 'done', assignee_ids: [archived] });
  const identity = { org: { id: org, name: 'Imprelio collaudo' }, demo: false };
  const snapshot = { datasets: {
    clients: [{ id: newCustomer, name: 'Cliente da ZIP' }],
    sites: [{ id: newSite, client_id: newCustomer, name: 'Cantiere da ZIP', city: 'Roma', address: '', manager: '', status: 'active' }],
    interventions: [
      job({ vehicle_ids: [truck], time: '11:00', end_time: '12:00' }),
      adjacent,
      job({ vehicle_ids: [truck], time: '12:30', end_time: '13:30' }),
      job({ assignee_ids: [worker] }),
      job({ equipment_ids: [tools] }),
      historic,
    ],
  }, originals: [], unavailable: [] };
  const { blob } = await assembleBackup(identity, {}, snapshot, new Date('2026-12-05T10:00:00Z'),
    async () => { throw new Error('Nessun originale atteso'); }, () => {}, new AbortController().signal);
  const inspection = await inspectWorkspaceBackup(blob);
  const restore = async operation => (await db.query('select public.imprelio_restore_backup($1,$2) result',
    [org, buildRestoreSubmission(inspection, operation)])).rows[0].result;
  const auditCount = async () => (await db.query('select count(*)::int as total from public.workspace_change_events')).rows[0].total;
  const before = await auditCount();
  const expected = { clients: { ready: 1, duplicates: 0, blocked: 0 }, sites: { ready: 1, duplicates: 0, blocked: 0 },
    interventions: { ready: 2, duplicates: 0, blocked: 4, availability_blocked: 4 } };
  assert.deepEqual(await restore('preview'), expected);
  assert.deepEqual(await restore('preview'), expected);
  assert.equal(await auditCount(), before);
  assert.deepEqual((await db.query('select id from public.interventions')).rows, [{ id: liveJob.id }]);
  assert.deepEqual((await db.query('select id from public.clients')).rows, [{ id: customer }]);

  assert.deepEqual(await restore('restore'), expected);
  assert.deepEqual((await db.query('select number from public.sites where id=$1', [newSite])).rows, [{ number: 2 }]);
  const { rows } = await db.query('select id from public.interventions');
  assert.deepEqual(new Set(rows.map(row => row.id)), new Set([liveJob.id, adjacent.id, historic.id]));
  const retry = await restore('restore');
  assert.deepEqual(retry.interventions, { ready: 0, duplicates: 2, blocked: 4, availability_blocked: 4 });
  await db.exec('reset role');
  assert.deepEqual((await db.query('select source_id from imprelio_private.schedule_absence_exclusions')).rows, []);
});
