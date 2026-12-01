import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('La supervisione elenca gli accessi abilitati e distingue le demo senza ampliare i permessi', async t => {
  const db = await openReferenceSchema();
  t.after(() => db.close());
  const [owner, admin, legacy, marked, stringFlag, inactive, pending, banned, srls, tubolari, other,
    client, site, removedSite, worker, article, removedArticle] = Array.from({ length: 17 }, randomUUID);

  await db.query(`
    insert into auth.users (id,email,email_confirmed_at,raw_app_meta_data,banned_until) values
      ($1,'admin@imprelio.local',now(),'{}',null),
      ($2,'ufficio@imprelio.it',now(),'{}',now() - interval '1 day'),
      ($3,'PonteggiSRLS@imprelio.it',now(),'{}',null),
      ($4,'demo@example.test',now(),'{"imprelio_demo":true,"secret":"privato"}',null),
      ($5,'nuovo@example.test',now(),'{"imprelio_demo":"true"}',null),
      ($6,'sospeso@example.test',now(),'{"imprelio_demo":true}',null),
      ($7,'conferma@example.test',null,'{"imprelio_demo":true}',null),
      ($8,'ban@example.test',now(),'{"imprelio_demo":true}',now() + interval '1 day')
  `, [owner, admin, legacy, marked, stringFlag, inactive, pending, banned]);
  await db.query("insert into public.organizations values ($1,'Ponteggi SRLS'),($2,'Ponteggi Tubolari'),($3,'Altra azienda')", [srls, tubolari, other]);
  await db.query(`
    insert into public.organization_members (organization_id,user_id,email,role,active) values
      ($1,$5,'prima@example.test','admin',true),($3,$5,'prima@example.test','admin',true),
      ($2,$6,'demo@example.test','admin',true),($2,$7,'nuovo@example.test','coordinator',true),
      ($3,$4,'ufficio@imprelio.it','admin',true),($2,$8,'sospeso@example.test','admin',false),
      ($2,$9,'conferma@example.test','admin',true),($2,$10,'ban@example.test','admin',true)
  `, [srls, tubolari, other, admin, legacy, marked, stringFlag, inactive, pending, banned]);
  await db.query(`
    with people as (
      insert into auth.users (id,email,email_confirmed_at)
      select gen_random_uuid(), 'pager-' || n || '@example.test', now() from generate_series(1,13) n
      returning id, email
    ) insert into public.organization_members (organization_id,user_id,email,role)
      select $1,id,email,'coordinator' from people
  `, [other]);
  await db.query("insert into imprelio_private.platform_admins (user_id,email) values ($1,'admin@imprelio.local')", [owner]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente riservato')", [srls, client]);
  await db.query(`
    insert into public.sites (organization_id,id,name,city,status,client_id) values
      ($1,$2,'Cantiere riservato','Roma','active',$4),($1,$3,'Cantiere rimosso','Roma','closed',$4)
  `, [srls, site, removedSite, client]);
  await db.query(`
    insert into public.operation_records (organization_id,id,kind,title,status,fields,lines,archived) values
      ($1,$2,'worker','Nome riservato','active','{}','[]',false),
      ($1,$3,'article','Carrello','active','{"category":"equipment"}','[]',false),
      ($1,$4,'article','Carrello rimosso','active','{"category":"equipment"}','[]',false)
  `, [srls, worker, article, removedArticle]);
  await db.query(`
    insert into public.programme_equipment_assignments (organization_id,id,site_id,assignee_id,article_id,work_date,quantity) values
      ($1,gen_random_uuid(),$2,$4,$5,'2027-01-01',1),
      ($1,gen_random_uuid(),$3,$4,$5,'2027-01-01',1),
      ($1,gen_random_uuid(),$2,$4,$6,'2027-01-01',1)
  `, [srls, site, removedSite, worker, article, removedArticle]);
  await db.query(`
    insert into public.site_scaffold_records
      (organization_id,id,site_id,label,area_hundredths,rental_start_on,rental_end_on,extensions,removed_at) values
      ($1,gen_random_uuid(),$2,'Zona riservata',100,'2026-03-01','2026-04-15','[{"end_on":"2026-04-15"}]',null),
      ($1,gen_random_uuid(),$2,'Senza noleggio',100,null,null,'[]',null),
      ($1,gen_random_uuid(),$2,'Rimosso',100,'2026-03-01','2026-04-15','[{}]',now()),
      ($1,gen_random_uuid(),$3,'Cantiere rimosso',100,'2026-03-01','2026-04-15','[{}]',null)
  `, [srls, site, removedSite]);
  await db.query(`
    insert into imprelio_private.trashed_records (organization_id,entity,id,snapshot) values
      ($1,'site',$2,'{}'),($1,'operation',$3,'{}')
  `, [srls, removedSite, removedArticle]);

  const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0].value;
  const accounts = (term = '', page = 1, demos = false) =>
    scalar('select public.imprelio_platform_accounts($1,$2,$3) as value', [term, page, demos]);
  const details = org => scalar('select public.imprelio_platform_company_v2($1) as value', [org]);
  async function signIn(id) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id]);
  }
  await db.exec('set role anon');
  await assert.rejects(accounts(), { code: '42501' });
  await assert.rejects(details(srls), { code: '42501' });
  await signIn(admin);
  await assert.rejects(accounts(), { code: '42501' });
  await assert.rejects(details(other), { code: '42501' });

  await signIn(owner);
  const page1 = await accounts('', -1);
  const page2 = await accounts('', 2147483647);
  assert.equal(page1.total, 18);
  assert.equal(page1.page, 1);
  assert.equal(page1.accounts.length, 12);
  assert.equal(page2.page, 2);
  assert.equal(new Set([...page1.accounts, ...page2.accounts].map(row => row.company_id + row.user_id)).size, 18);
  const demos = await accounts('', 1, true);
  assert.deepEqual(demos.accounts, [
    { user_id: legacy, email: 'PonteggiSRLS@imprelio.it', company_id: srls, company_name: 'Ponteggi SRLS', role: 'admin', demo: true },
    { user_id: marked, email: 'demo@example.test', company_id: tubolari, company_name: 'Ponteggi Tubolari', role: 'admin', demo: true },
  ]);
  assert.equal(demos.total, 2);
  assert.equal((await accounts('  PONTEGGI  ')).total, 4);
  assert.equal((await accounts('PONTEGGISRLS@IMPRELIO.IT')).total, 2);
  assert.equal((await accounts('prima@example.test')).total, 0);
  assert.equal((await accounts('%')).total, 0);
  assert.equal((await accounts('ufficio@')).accounts[0].demo, false);
  const company = await details(srls);
  assert.equal(company.counts.clients, 1);
  assert.equal(company.counts.sites, 1);
  assert.equal(company.counts.programme_equipment, 1);
  assert.equal(company.counts.scaffold_records, 2);
  assert.equal(company.counts.scaffold_rentals, 1);
  assert.equal(company.counts.scaffold_extensions, 1);
  assert.doesNotMatch(JSON.stringify(company), /riservato|riservata/);
  assert.equal(await details(randomUUID()), null);
  assert.deepEqual((await db.query('select id from public.organizations')).rows, []);
  await assert.rejects(db.query('select email from auth.users'), { code: '42501' });
  await db.exec('reset role');
  await db.query('update imprelio_private.platform_admins set active=false where user_id=$1', [owner]);
  await signIn(owner);
  await assert.rejects(accounts(), { code: '42501' });
  await assert.rejects(details(srls), { code: '42501' });
});
