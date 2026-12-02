import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('I ruoli operativi limitano le letture per cantiere e le modifiche per modulo', async t => {
  const db = await openReferenceSchema('202611180058');
  t.after(() => db.close());
  const [org, otherOrg, admin, foreman, personnel, accounting, warehouse, coordinator, client, first, second, outside,
    worker, article, invoice, jobOne, jobTwo, attendance, outsideClient] = Array.from({ length: 19 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Azienda'),($2,'Altra azienda')", [org, otherOrg]);
  await db.query(`insert into auth.users (id,email,email_confirmed_at) values
    ($1,'admin@example.test',now()),($2,'foreman@example.test',now()),($3,'personnel@example.test',now()),
    ($4,'accounting@example.test',now()),($5,'warehouse@example.test',now()),($6,'coordinator@example.test',now())`,
    [admin, foreman, personnel, accounting, warehouse, coordinator]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role)
    select $1,u.id,u.email,split_part(u.email,'@',1) from auth.users u`, [org]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente'),($3,$4,'Cliente esterno')", [org, client, otherOrg, outsideClient]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Cantiere assegnato','Roma','active'),($1,$4,$3,'Cantiere riservato','Roma','active'),
    ($5,$6,$7,'Cantiere esterno','Roma','active')`, [org, first, client, second, otherOrg, outside, outsideClient]);
  await db.query(`insert into public.operation_records (id,organization_id,kind,title,status,fields,lines) values
    ($1,$2,'worker','Mario','active','{"phone":"555-123"}','[]'),
    ($3,$2,'article','Avvitatore','active','{"category":"equipment","unit":"pz"}','[]'),
    ($4,$2,'invoice','Fattura','open','{}','[]')`, [worker, org, article, invoice]);
  await db.query(`insert into public.interventions (id,organization_id,site_id,kind,due_date,status) values
    ($1,$2,$3,'survey','2026-03-24','scheduled'),($4,$2,$5,'assembly','2026-03-24','scheduled')`,
    [jobOne, org, first, jobTwo, second]);
  await db.exec('set role authenticated');
  const login = id => db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
  const call = (name, payload) => db.query(`select public.${name}($1,$2) as result`, [org, payload]).then(r => r.rows[0].result);
  const plan = site_id => ({ action: 'staff_save', site_id, assignee_id: worker, work_date: '2026-03-24',
    start_time: '08:00', end_time: '12:00', expected_updated_at: null });
  const confirm = { action: 'save', id: attendance, person_id: worker, work_date: '2026-03-24',
    kind: 'work', start_time: '08:00', end_time: '12:00', workplace: 'site', site_id: first };
  const visibleSites = () => db.query('select id from public.sites order by name').then(r => r.rows.map(row => row.id));

  await login(admin);
  await assert.rejects(call('imprelio_manage_membership', { action: 'memberRole', id: foreman, role: 'foreman', site_ids: [outside] }), { code: '22023' });
  await call('imprelio_manage_membership', { action: 'memberRole', id: foreman, role: 'foreman', site_ids: [first] });
  await login(foreman);
  assert.deepEqual(await visibleSites(), [first]);
  assert.deepEqual((await db.query('select id from public.interventions')).rows, [{ id: jobOne }]);
  assert.deepEqual((await db.query('select id from public.operation_records')).rows, []);
  const grid = await db.query("select public.imprelio_programme_week_v3($1,'2026-03-23') as result", [org]);
  assert.deepEqual(grid.rows[0].result.sites.map(row => row.id), [first]);
  assert.equal(grid.rows[0].result.assignees[0].title, 'Mario');
  assert.equal(JSON.stringify(grid.rows[0].result).includes('555-123'), false);
  await assert.rejects(call('imprelio_programme_write_v3', plan(second)), { code: '42501' });
  await call('imprelio_programme_write_v3', plan(first));
  await assert.rejects(call('imprelio_attendance_write', confirm), { code: '42501' });
  await assert.rejects(call('imprelio_write', { action: 'jobStatus', id: jobTwo, site_id: second, status: 'done' }), { code: '42501' });
  await call('imprelio_write', { action: 'jobStatus', id: jobOne, site_id: first, status: 'done' });
  await assert.rejects(db.query("select public.imprelio_trash_write($1, 'intervention', $2, 'delete')", [org, jobTwo]), { code: '42501' });
  await db.query("select public.imprelio_trash_write($1, 'intervention', $2, 'delete')", [org, jobOne]);
  assert.deepEqual((await db.query('select id from public.imprelio_trash_list($1)', [org])).rows, [{ id: jobOne }]);
  await db.query("select public.imprelio_trash_write($1, 'intervention', $2, 'restore')", [org, jobOne]);

  await login(personnel);
  assert.deepEqual((await db.query('select id from public.operation_records')).rows, [{ id: worker }]);
  await call('imprelio_attendance_write', confirm);
  await assert.rejects(call('imprelio_programme_write_v3', plan(first)), { code: '42501' });
  await login(coordinator);
  assert.deepEqual((await db.query('select id from public.attendance_entries')).rows, [{ id: attendance }]);
  await assert.rejects(call('imprelio_attendance_write', { action: 'remove', id: attendance }), { code: '42501' });

  const kinds = async () => (await db.query('select kind from public.operation_records')).rows.map(row => row.kind);
  await login(accounting);
  assert.deepEqual(await kinds(), ['invoice']);
  const saved = await call('imprelio_operation_write_checked', { action: 'save', id: randomUUID(), kind: 'estimate',
    expected_updated_at: null, site_id: first, title: 'Computo', status: 'draft',
    record_date: '2026-03-24', fields: {}, lines: [{}] });
  assert.equal(saved.kind, 'estimate');
  await login(warehouse);
  assert.deepEqual(await kinds(), ['article']);
  await assert.rejects(call('imprelio_manage_membership', { action: 'memberRole', id: foreman, role: 'coordinator' }), { code: '42501' });

  await login(admin);
  await call('imprelio_manage_membership', { action: 'memberRole', id: foreman, role: 'foreman', all_sites: true });
  await login(foreman);
  assert.deepEqual(await visibleSites(), [first, second]);
  await login(admin);
  await call('imprelio_manage_membership', { action: 'member', id: foreman, active: false });
  await login(foreman);
  assert.deepEqual(await visibleSites(), []);
});
