import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { siteCostTotals } from '../lib/site-costs.ts';

test('Il consuntivo usa fatture al netto IVA, presenze confermate e tariffe in vigore', async t => {
  const db = await openReferenceSchema('202611180061');
  t.after(() => db.close());
  const [org, otherOrg, accounting, foreman, client, site, person, colleague, account] = Array.from({ length: 9 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'conto@example.test',now()),($2,'capo@example.test',now())", [accounting, foreman]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'conto@example.test','accounting',true),($1,$3,'capo@example.test','foreman',true)`, [org, accounting, foreman]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query("insert into public.sites (organization_id,id,client_id,name,city,status) values ($1,$2,$3,'Via Roma','Roma','active')", [org, site, client]);
  await db.query(`insert into public.operation_records (organization_id,id,kind,title,status,fields,lines) values
    ($1,$2,'worker','Mario','active','{}','[]'),($1,$3,'employee','Anna','active','{}','[]')`, [org, person, colleague]);
  await db.query(`insert into public.attendance_entries (organization_id,id,person_id,work_date,kind,start_time,end_time,workplace,site_id)
    values ($1,gen_random_uuid(),$2,'2025-11-10','work','09:00','10:00','site',$4),
    ($1,gen_random_uuid(),$2,'2025-11-11','work','09:00','10:30','site',$4),
    ($1,gen_random_uuid(),$3,'2025-11-12','work','09:00','10:00','site',$4),
    ($1,gen_random_uuid(),$2,'2025-11-12','leave',null,null,null,null)`, [org, person, colleague, site]);
  const lines = price => JSON.stringify([{ description: 'Voce', unit: 'pz', quantity: '1', unit_price: price }]);
  await db.query(`insert into public.operation_records (organization_id,id,kind,title,status,record_date,fields,lines,site_id) values
    ($1,gen_random_uuid(),'invoice','Ricavo','paid','2025-11-10','{"direction":"outgoing","vat":"22","party":"Cliente"}',$3,$2),
    ($1,gen_random_uuid(),'invoice','Fornitore','open','2025-11-11','{"direction":"incoming","vat":"22","party":"Fornitore"}',$4,$2),
    ($1,gen_random_uuid(),'invoice','Bozza','draft','2025-11-12','{"direction":"incoming","vat":"22","party":"Fornitore"}',$4,$2),
    ($1,gen_random_uuid(),'invoice','Incompleta','open','2025-11-13','{"direction":"incoming","vat":"22","party":"Fornitore"}','[]',$2)`, [org, site, lines('1000'), lines('250')]);
  await db.query("insert into public.financial_accounts (organization_id,id,name,opening_date,opening_cents) values ($1,$2,'Conto','2025-01-01',0)", [org, account]);
  await db.query(`insert into public.financial_entries (organization_id,id,account_id,site_id,record_date,description,direction,amount_cents,reference)
    values ($1,gen_random_uuid(),$2,$3,'2025-11-11','Pagamento fattura già contabilizzata','out',30500,'')`, [org, account, site]);
  await db.exec('set role authenticated');
  const signIn = user => db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await signIn(accounting);
  const write = payload => db.query('select public.imprelio_write_site_cost($1,$2)', [org, JSON.stringify(payload)]);
  const report = (company = org) => db.query("select public.imprelio_site_cost_report($1,$2,'2025-11-01','2025-11-30') as data",
    [company, site]).then(result => result.rows[0].data);
  await write({ action: 'rate', person_id: person, effective_from: '2025-11-01', hourly_cents: '1800' });
  await write({ action: 'rate', person_id: person, effective_from: '2025-11-11', hourly_cents: '2000' });
  await write({ action: 'budget', site_id: site, date_from: '2025-11-01', date_to: '2025-11-30', revenue_cents: '110000', cost_cents: '30000' });
  const result = await report();
  assert.deepEqual(result.invoices, { revenue_cents: '100000', expenses_cents: '25000', revenue_count: 1, expenses_count: 1, incomplete_count: 1 });
  assert.deepEqual(result.budget, { revenue_cents: '110000', cost_cents: '30000' });
  const totals = siteCostTotals(result);
  assert.deepEqual(totals.people, { minutes: 210, unpricedMinutes: 60, cost: 4800n });
  assert.equal(totals.recordedMargin, 70200n);
  await write({ action: 'remove_rate', person_id: person, effective_from: '2025-11-11' });
  assert.equal(siteCostTotals(await report()).people.cost, 4500n);
  await assert.rejects(report(otherOrg), { code: '42501' });
  await assert.rejects(db.query('select * from imprelio_private.person_hourly_costs'), { code: '42501' });
  await signIn(foreman);
  await assert.rejects(report(), { code: '42501' });
  await assert.rejects(write({ action: 'remove_rate', person_id: person, effective_from: '2025-11-01' }), { code: '42501' });
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::integer n from imprelio_private.site_cost_changes where actor = $1', [accounting])).rows[0].n, 4);
});
