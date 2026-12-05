import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const today = '2026-12-05';
const tomorrow = '2026-12-06';
const migration = new URL('../supabase/migrations/202611180076_disponibilita_scorte_e_veicoli.sql', import.meta.url);

async function fixture(t, through) {
  const db = await openReferenceSchema(through);
  t.after(() => db.close());
  const [org, admin, warehouse, customer, first, second, article, truck, worker] = Array.from({ length: 9 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Imprelio')", [org]);
  await db.query(`insert into auth.users (id,email,email_confirmed_at) values
    ($1,'admin@example.test',now()),($2,'magazzino@example.test',now())`, [admin, warehouse]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'admin@example.test','admin',true),($1,$3,'magazzino@example.test','warehouse',true)`, [org, admin, warehouse]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, customer]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Cantiere A','Roma','active'),($1,$4,$3,'Cantiere B','Roma','active')`, [org, first, customer, second]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Avvitatore','article','active','{"category":"equipment","unit":"pz","stock_min":"1"}','[]'),
    ($1,$3,'Furgone','article','active','{"category":"vehicles"}','[]'),
    ($1,$4,'Mario','worker','active','{}','[]')`, [org, article, truck, worker]);
  return {
    admin, warehouse, org, first, second, article, truck, worker, db,
    async signIn(user) {
      await db.exec('set role authenticated');
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    },
    async write(name, payload) {
      return (await db.query(`select public.${name}($1,$2) as result`, [org, payload])).rows[0].result;
    },
  };
}

const job = (site_id, payload) => ({
  action: 'job', id: randomUUID(), site_id, due_date: today, kind: 'assembly', zone: '',
  time: '10:00', end_time: '12:00', notes: '', status: 'scheduled', ...payload,
});
const period = (start_time, end_time) => ({ start_date: today, end_date: today, start_time, end_time });

async function rejectedSchedule(write, reason) {
  const error = await write.then(() => null, failure => failure);
  assert.equal(error?.code, 'PZ068');
  const details = JSON.parse(error.detail);
  assert.equal(details.reason, reason);
  return details;
}

test('La giacenza è disponibile per data e resiste a modifiche, archiviazioni e ripristini retrodatati', async t => {
  const { admin, warehouse, org, article, first, worker, db, signIn, write } = await fixture(t, '202611180076');
  const stock = async day => (await db.query('select millis from public.imprelio_stock_millis($1,$2,$3)', [org, [article], day])).rows[0].millis;
  const movement = (date, direction, quantity, id = randomUUID(), expected_updated_at = null) => write('imprelio_operation_write_checked', {
    action: 'save', id, kind: 'movement', title: 'Movimento', record_date: date, status: 'recorded', lines: [],
    fields: { article_id: article, direction, quantity }, expected_updated_at,
  });
  const change = (id, action) => write('imprelio_operation_write_checked', { id, action, kind: 'movement' });
  const trash = (id, action) => db.query("select public.imprelio_trash_write($1,'operation',$2,$3)", [org, id, action]);
  const insufficient = { code: 'P0001', message: 'Stock insufficiente alla data del movimento' };

  await signIn(warehouse);
  await movement(tomorrow, 'in', '10');
  assert.equal(await stock(today), '0');
  assert.equal(await stock(tomorrow), '10000');
  const page = await db.query("select public.imprelio_warehouse_page($1,'article',false,false,null,null,null,'','',1,$2) as page", [org, today]);
  assert.equal(page.rows[0].page.balances[article], '0');
  await assert.rejects(movement(today, 'out', '5'), insufficient);

  await signIn(admin);
  const calendar = (day, slot) => write('imprelio_write', job(first, { due_date: day, equipment_ids: [article], ...slot }));
  await rejectedSchedule(calendar(today), 'insufficient_stock');
  await calendar(tomorrow);
  const programme = payload => write('imprelio_programme_write_v6', payload);
  const staff = { work_date: today, site_id: first, assignee_id: worker, start_time: '08:00', end_time: '09:00', expected_updated_at: null };
  await programme({ ...staff, action: 'staff_save' });
  await rejectedSchedule(programme({ ...staff, action: 'equipment_save', id: randomUUID(), article_id: article, quantity: '1' }), 'insufficient_stock');
  const week = (await db.query('select public.imprelio_programme_week_v3($1,$2) as data', [org, '2026-11-30'])).rows[0].data;
  const byDay = week.articles.find(item => item.id === article).quantities_by_day;
  assert.deepEqual([byDay[today], byDay[tomorrow]], ['0.000', '10.000']);

  await signIn(warehouse);
  const load = await movement(today, 'in', '5');
  const out = await movement(today, 'out', '5');
  assert.equal(await stock(today), '0');
  await assert.rejects(movement(today, 'out', '0.001'), insufficient);
  await assert.rejects(movement(tomorrow, 'in', '5', load.id, load.updated_at), insufficient);
  await assert.rejects(change(load.id, 'archive'), insufficient);
  await assert.rejects(trash(load.id, 'delete'), insufficient);
  await change(out.id, 'archive');
  assert.equal(await stock(today), '5000');
  await change(load.id, 'archive');
  await assert.rejects(change(out.id, 'restore'), insufficient);
  await change(load.id, 'restore');
  await change(out.id, 'restore');
  assert.equal(await stock(today), '0');
});

test('I vecchi saldi negativi si possono correggere per gradi senza rimuovere movimenti', async t => {
  const { admin, org, article, db, signIn, write } = await fixture(t, '202611180074');
  await signIn(admin);
  const movement = (date, direction, quantity) => write('imprelio_operation_write_checked', {
    action: 'save', id: randomUUID(), kind: 'movement', title: 'Movimento', record_date: date, status: 'recorded', lines: [],
    fields: { article_id: article, direction, quantity }, expected_updated_at: null,
  });
  await movement(tomorrow, 'in', '10');
  await movement(today, 'out', '5');
  await db.exec('reset role');
  await db.exec(await readFile(migration, 'utf8'));
  await signIn(admin);
  await movement(today, 'in', '2');
  await assert.rejects(movement(today, 'out', '1'), { code: 'P0001', detail: today });
  await movement(today, 'in', '3');
  assert.equal((await db.query('select millis from public.imprelio_stock_millis($1,$2,$3)', [org, [article], today])).rows[0].millis, '0');
});

test('Il veicolo rispetta la stessa prenotazione tra Magazzino, Calendario e Programma', async t => {
  const { admin, warehouse, org, first, second, truck, worker, db, signIn, write } = await fixture(t, '202611180076');
  const colleague = randomUUID();
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines)
    values ($1,$2,'Anna','worker','active','{}','[]')`, [org, colleague]);
  const calendar = overrides => write('imprelio_write', job(first, { vehicle_ids: [truck], ...overrides }));
  const book = (site_id, periods, assignee_id = null) => write('imprelio_vehicle_assignment_write_v3', {
    action: 'save', id: randomUUID(), vehicle_id: truck, site_id, assignee_id, periods, expected_updated_at: null,
  });
  await signIn(admin);
  await calendar({ assignee_ids: [worker] });
  await signIn(warehouse);
  const truckVersion = (await db.query('select updated_at::text from public.operation_records where id = $1', [truck])).rows[0].updated_at;
  await assert.rejects(write('imprelio_operation_write_checked', {
    action: 'save', id: truck, kind: 'article', title: 'Furgone', status: 'active', lines: [], expected_updated_at: truckVersion,
    fields: { category: 'vehicles', maintenance_from: today, maintenance_to: today },
  }), { code: '23P01' });
  const problem = await rejectedSchedule(book(second, [period('11:00', '13:00')]), 'occupied');
  assert.deepEqual(problem, { resource_kind: 'vehicle', reason: 'occupied', resource_name: 'Furgone',
    work_date: today, start_time: '10:00', end_time: '12:00', site_title: 'Cantiere A' });
  await book(second, [period('12:00', '13:00')]);
  await book(first, [period('10:00', '11:00')], worker);
  await rejectedSchedule(book(first, [period('11:00', '12:00')], colleague), 'occupied');
  await book(first, [period('15:00', '17:00')], colleague);

  await signIn(admin);
  await rejectedSchedule(calendar({ time: '12:30', end_time: '13:30' }), 'occupied');
  await rejectedSchedule(calendar({ time: '15:30', end_time: '16:00', assignee_ids: [worker] }), 'occupied');
  await calendar({ time: '15:30', end_time: '16:00', assignee_ids: [colleague] });
  const writeNames = ['write', 'write_v2', 'write_v3', 'write_v4', 'write_v5', 'staff_write_v2', 'staff_write_v3'];
  for (const name of writeNames) {
    const granted = await db.query('select has_function_privilege($1,$2,$3) as granted',
      ['authenticated', `public.imprelio_programme_${name}(uuid,jsonb)`, 'execute']);
    assert.equal(granted.rows[0].granted, false);
  }
  const programme = payload => write('imprelio_programme_write_v6', payload);
  const staff = { site_id: second, assignee_id: colleague, work_date: today, expected_updated_at: null };
  await programme({ ...staff, action: 'staff_save', start_time: '11:00', end_time: '14:00' });
  await assert.rejects(programme({ ...staff, action: 'vehicle_save', vehicle_id: truck, id: randomUUID(),
    start_time: '11:00', end_time: '12:00' }), error => ['PZ068', '23P01'].includes(error.code));
  await programme({ ...staff, action: 'vehicle_save', vehicle_id: truck, id: randomUUID(), start_time: '13:00', end_time: '14:00' });
  assert.equal((await db.query('select count(*)::int as total from public.vehicle_assignments where organization_id = $1', [org])).rows[0].total, 4);
});
