import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('La supervisione è esplicita, revocabile e separata dai permessi delle aziende', async t => {
  const db = await openReferenceSchema();
  t.after(() => db.close());
  const [owner, admin, coordinator, first, second, client, removedClient, site, removedSite, worker] =
    Array.from({ length: 10 }, randomUUID);
  const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0].value;
  const access = () => scalar('select public.imprelio_platform_access() as value');
  const companies = (term = '', page = 1) =>
    scalar('select public.imprelio_platform_companies($1, $2) as value', [term, page]);
  const company = id => scalar('select public.imprelio_platform_company($1) as value', [id]);
  async function signIn(id) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  }

  await db.query(`
    insert into auth.users (id,email,email_confirmed_at) values
      ($1,'Direzione@imprelio.invalid',now()), ($2,'ufficio@imprelio.invalid',now()), ($3,'coordinatore@example.test',now())
  `, [owner, admin, coordinator]);
  await db.query("insert into public.organizations values ($1,'Impresa Verde'),($2,'Impresa Verde')", [first, second]);
  await db.exec("insert into public.organizations (name) select 'Azienda ' || n from generate_series(1,13) as n");
  await db.query(`insert into public.organization_members values
    ($1,$3,'ufficio@imprelio.invalid','admin',true),($1,$4,'coordinatore@example.test','coordinator',false),
    ($2,$4,'coordinatore@example.test','coordinator',true)`, [first, second, admin, coordinator]);
  await db.query("insert into public.invitations (organization_id,email) values ($1,'invitato@example.test')", [first]);
  await db.query(`insert into public.clients (organization_id,id,name) values
    ($1,$3,'Cliente riservato'),($1,$4,'Non più visibile'),($2,gen_random_uuid(),'Altra azienda')`, [first, second, client, removedClient]);
  await db.query(`insert into public.sites (organization_id,id,name,city,status,client_id) values
    ($1,$2,'Cantiere visibile','Roma','active',$4),($1,$3,'Cantiere rimosso','Roma','closed',$4)`, [first, site, removedSite, client]);
  await db.query(`insert into public.interventions (organization_id,id,site_id,kind,due_date,status) values
    ($1,gen_random_uuid(),$2,'survey','2027-01-01','scheduled'),($1,gen_random_uuid(),$3,'survey','2027-01-01','scheduled')`,
    [first, site, removedSite]);
  await db.query(`insert into public.operation_records (organization_id,id,kind,title,status,fields,lines,archived) values
    ($1,$2,'worker','Nome riservato','active','{}','[]',true),
    ($1,gen_random_uuid(),'article','Camion','active','{"category":"vehicles"}','[]',false),
    ($1,gen_random_uuid(),'article','Materiale','active','{"category":"materials"}','[]',false)`, [first, worker]);
  await db.query(`insert into public.worker_deadlines (organization_id,id,worker_id,category,title,due_on) values
    ($1,gen_random_uuid(),$2,'medical','Visita medica','2027-01-01')`, [first, worker]);
  await db.query(`insert into public.estimate_pdf_files (organization_id,id,site_id,file_name,size_bytes,uploaded_at) values
    ($1,gen_random_uuid(),$2,'Privato.pdf',256,now()),($1,gen_random_uuid(),$2,'In attesa.pdf',1024,null)`, [first, site]);
  await db.query(`insert into public.site_staff_assignments (organization_id,id,site_id,assignee_id,periods) values
    ($1,gen_random_uuid(),$2,$4,'[{"start_date":"2027-01-01","end_date":"2027-01-02"}]'),
    ($1,gen_random_uuid(),$3,$4,'[{"start_date":"2027-01-01","end_date":"2027-01-02"}]')`, [first, site, removedSite, worker]);
  await db.query(`insert into imprelio_private.trashed_records (organization_id,entity,id,snapshot) values
    ($1,'site',$2,'{}'),($1,'client',$3,'{}')`, [first, removedSite, removedClient]);

  await db.exec('set role anon');
  for (const call of [access, companies, () => company(first)]) await assert.rejects(call(), { code: '42501' });
  await signIn(admin);
  assert.equal(await access(), false);
  await assert.rejects(companies(), { code: '42501' });
  await assert.rejects(company(first), { code: '42501' });
  await assert.rejects(db.query('select * from imprelio_private.platform_admins'), { code: '42501' });
  await assert.rejects(db.query("insert into imprelio_private.platform_admins (user_id,email) values ($1,'ufficio@imprelio.invalid')", [admin]), { code: '42501' });
  assert.deepEqual((await db.query('select id from public.organizations')).rows, [{ id: first }]);
  await signIn(coordinator);
  assert.equal(await access(), false);
  await assert.rejects(company(second), { code: '42501' });

  await db.exec('reset role');
  await db.query("insert into imprelio_private.platform_admins (user_id,email) values ($1,'direzione@imprelio.invalid')", [owner]);
  await signIn(owner);
  assert.equal(await access(), true);
  assert.deepEqual((await db.query('select id from public.organizations')).rows, []);
  assert.deepEqual((await db.query('select id from public.clients')).rows, []);
  await assert.rejects(db.query('select public.imprelio_write($1,$2)', [first, JSON.stringify({ action: 'invite', email: 'nuovo@example.test' })]), { code: '42501' });
  assert.equal(await company(randomUUID()), null);
  assert.deepEqual(await companies('%'), { companies: [], total: 0, page: 1, page_size: 12 });
  const matched = await companies('  vERdE ');
  assert.equal(matched.total, 2);
  assert.deepEqual(matched.companies.map(row => row.id), [first, second].sort());
  assert.deepEqual(matched.companies.find(row => row.id === first), {
    id: first, name: 'Impresa Verde', users: 2, active_users: 1, clients: 1, sites: 1,
  });
  const page1 = await companies('', -1);
  const page2 = await companies('', 2147483647);
  assert.equal(page1.page, 1);
  assert.equal(page1.companies.length, 12);
  assert.equal(page2.page, 2);
  assert.equal(new Set([...page1.companies, ...page2.companies].map(row => row.id)).size, 15);

  const counts = {
    clients: 1, sites: 1, interventions: 1, employees: 0, workers: 1, crews: 0, attendance: 0,
    worker_deadlines: 1, site_staff_assignments: 1, articles: 1, vehicles: 1, movements: 0,
    vehicle_assignments: 0, vehicle_logs: 0, documents: 0, estimates: 0, estimate_pdfs: 1,
    estimate_rates: 0, estimate_quotes: 0, invoices: 0, orders: 0, ddts: 0, financial_accounts: 0, financial_entries: 0, trash: 2,
  };
  assert.deepEqual(await company(first), {
    id: first, name: 'Impresa Verde', pending_invitations: 1, counts,
    members: [
      { user_id: coordinator, email: 'coordinatore@example.test', role: 'coordinator', active: false },
      { user_id: admin, email: 'ufficio@imprelio.invalid', role: 'admin', active: true },
    ],
  });
  const other = await company(second);
  assert.equal(other.members.length, 1);
  assert.equal(other.members[0].active, true);
  assert.equal(other.counts.workers, 0);
  assert.equal(other.counts.trash, 0);

  await db.exec('reset role');
  const newAccount = randomUUID();
  await db.query("update auth.users set email='direzione.nuova@imprelio.invalid' where id=$1", [owner]);
  await db.query("insert into auth.users values ($1,'Direzione@imprelio.invalid',now())", [newAccount]);
  for (const id of [owner, newAccount]) {
    await signIn(id);
    assert.equal(await access(), false);
    await assert.rejects(companies(), { code: '42501' });
  }
  await db.exec('reset role');
  await db.query("update imprelio_private.platform_admins set email='direzione.nuova@imprelio.invalid' where user_id=$1", [owner]);
  await db.query('update auth.users set email_confirmed_at=null where id=$1', [owner]);
  await signIn(owner);
  assert.equal(await access(), false);
  await db.exec('reset role');
  await db.query('update auth.users set email_confirmed_at=now() where id=$1', [owner]);
  await db.query('update imprelio_private.platform_admins set active=false where user_id=$1', [owner]);
  await signIn(owner);
  assert.equal(await access(), false);
  await assert.rejects(company(first), { code: '42501' });
});
