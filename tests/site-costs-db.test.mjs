import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { siteCostTotals } from '../lib/site-costs.ts';
import { validateOperation } from '../lib/operations.ts';

test('Il consuntivo usa fatture al netto IVA, presenze confermate e tariffe in vigore', async t => {
  const db = await openReferenceSchema('202611180075');
  t.after(() => db.close());
  const [org, otherOrg, accounting, foreman, client, site, person, colleague, account, invoice, admin] =
    Array.from({ length: 11 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'conto@example.test',now()),($2,'capo@example.test',now()),($3,'admin@example.test',now())",
    [accounting, foreman, admin]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'conto@example.test','accounting',true),($1,$3,'capo@example.test','foreman',true),($1,$4,'admin@example.test','admin',true)`,
    [org, accounting, foreman, admin]);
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
    ($1,$5,'invoice','Ricavo','paid','2025-11-10','{"direction":"outgoing","vat":"22","party":"Cliente","paid_date":"2025-11-12"}',$3,$2),
    ($1,gen_random_uuid(),'invoice','Fornitore','open','2025-11-11','{"direction":"incoming","vat":"22","party":"Fornitore"}',$4,$2),
    ($1,gen_random_uuid(),'invoice','Bozza','draft','2025-11-12','{"direction":"incoming","vat":"22","party":"Fornitore"}',$4,$2),
    ($1,gen_random_uuid(),'invoice','Incompleta','open','2025-11-13','{"direction":"incoming","vat":"22","party":"Fornitore"}','[]',$2)`,
    [org, site, lines('1000'), lines('250'), invoice]);
  await db.query(`insert into imprelio_private.attendance_reviews
    (organization_id,proposal_id,person_id,work_date,site_id,decision,sources,reviewed_by)
    select $1, lpad(seq::text,32,'0'), $2, '2025-11-12',$3,'dismiss','{}',$4
    from generate_series(1,301) seq`, [org, person, site, accounting]);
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
  const writeRecord = payload => db.query('select public.imprelio_operation_write_checked($1,$2)', [org, JSON.stringify(payload)]);
  const settled = async () => (await db.query(`select public.imprelio_invoice_report
    ($1,'2025-11-01','2025-11-30',$2,'2025-11-30','settled') as rows`, [org, site])).rows[0].rows;
  const paid = await settled();
  assert.equal(paid[0].gross, '122000');
  await writeRecord({ action: 'archive', id: invoice, kind: 'invoice' });
  assert.deepEqual(await report(), result);
  assert.deepEqual(await settled(), paid);
  const trashRecord = action => db.query("select public.imprelio_trash_write($1,'operation',$2,$3)", [org, invoice, action]);
  await trashRecord('delete');
  assert.equal((await report()).invoices.revenue_cents, '0');
  assert.deepEqual(await settled(), []);
  await trashRecord('restore');
  assert.deepEqual(await report(), result);
  assert.deepEqual(await settled(), paid);
  await writeRecord({ action: 'restore', id: invoice, kind: 'invoice' });
  assert.deepEqual(await report(), result);
  const current = (await db.query('select * from public.operation_records where id=$1', [invoice])).rows[0];
  const cancelled = { ...current, action: 'save', status: 'cancelled', record_date: '2025-11-10',
    expected_updated_at: current.updated_at.toISOString() };
  assert.throws(() => validateOperation(cancelled), /Motivo dell’annullamento/);
  await assert.rejects(writeRecord(cancelled), { code: '22023' });
  await assert.rejects(writeRecord({ ...cancelled, fields: { ...current.fields, cancellation_reason: 'x'.repeat(301) } }), { code: '22023' });
  const corrected = validateOperation({ ...cancelled, fields: { ...current.fields, cancellation_reason: ' Registrazione duplicata ' } });
  // Use the row's version with full database precision for the normal optimistic-lock check.
  const revision = (await db.query('select updated_at::text from public.operation_records where id=$1', [invoice])).rows[0].updated_at;
  await writeRecord({ ...corrected, expected_updated_at: revision });
  assert.equal((await report()).invoices.revenue_cents, '0');
  assert.deepEqual(await settled(), []);
  await writeRecord({ action: 'archive', id: invoice, kind: 'invoice' });
  assert.equal((await report()).invoices.revenue_cents, '0');
  assert.deepEqual(await settled(), []);

  const backup = (dataset, afterKey = null, company = org) => db.query(
    'select * from public.imprelio_backup_control_rows($1,$2,$3)', [company, dataset, afterKey]).then(result => result.rows);
  await assert.rejects(backup('person_hourly_costs'), { code: '42501' });
  await signIn(admin);
  assert.equal((await backup('site_period_budgets'))[0].data.revenue_cents, 110000);
  assert.deepEqual((await backup('person_hourly_costs')).map(row => row.data.hourly_cents), [1800, 2000]);
  const decisions = await backup('attendance_reviews');
  assert.equal(decisions.length, 300);
  assert.equal(decisions[0].data.decision, 'dismiss');
  assert.equal(decisions[0].data.person_id, person);
  assert.equal(Object.hasOwn(decisions[0].data, 'reviewed_by'), false);
  const last = await backup('attendance_reviews', decisions.at(-1).key);
  assert.equal(last.length, 1);
  assert.notEqual(last[0].key, decisions.at(-1).key);
  assert.deepEqual(await backup('attendance_reviews', last[0].key), []);
  await assert.rejects(backup('attendance_reviews', null, otherOrg), { code: '42501' });
  const [audit] = (await db.query(`select actor_id, after_values from public.workspace_change_events
    where record_id = $1 and after_values->>'status' = 'cancelled'`, [invoice])).rows;
  assert.equal(audit.actor_id, accounting);
  assert.equal(audit.after_values.cancellation_reason, 'Registrazione duplicata');
  await signIn(accounting);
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
