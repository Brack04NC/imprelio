import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('CSV e stampa riconoscono importi cambiati su entrambi i lati della prima pagina anche a parità di ID e numero di fatture', async t => {
  const db = await openReferenceSchema('202611180035');
  t.after(() => db.close());
  for (const migration of ['202611180041_report_fatture.sql', '202611180046_revisione_resoconto_fatture.sql']) {
    await db.exec(await readFile(new URL('../supabase/migrations/' + migration, import.meta.url), 'utf8'));
  }

  const org = randomUUID(), other = randomUUID(), user = randomUUID(), client = randomUUID(), site = randomUUID();
  await db.query("insert into public.organizations(id,name) values ($1,'Prima'),($2,'Seconda')", [org, other]);
  await db.query("insert into auth.users values ($1,'responsabile@example.test',now())", [user]);
  await db.query("insert into public.organization_members values ($1,$2,'responsabile@example.test','admin',true)", [org, user]);
  await db.query("insert into public.clients(id,organization_id,name) values ($1,$2,'Cliente')", [client, org]);
  await db.query("insert into public.sites(id,organization_id,name,city,status,client_id) values ($1,$2,'Via Verdi','Roma','active',$3)", [site, org, client]);
  await db.query(`insert into public.operation_records (id,organization_id,site_id,title,kind,status,record_date,fields,lines)
    select gen_random_uuid(), $1, $2, lpad(i::text,2,'0'), 'invoice','paid','2026-11-01',
      '{"direction":"outgoing","party":"Cliente","paid_date":"2026-11-15","vat":"0"}',
      '[{"quantity":"1","unit_price":"1","description":"Prova","unit":"pz"}]' from generate_series(1,26) i`, [org, site]);

  async function snapshot(scope, offset, size, revision = null, tenant = org) {
    return (await db.query(`select public.imprelio_invoice_report_snapshot(
      $1,'2026-11-01','2026-11-30',null,'2026-11-20',$2,$3,$4,$5) as result`,
    [tenant, scope, offset, size, revision])).rows[0].result;
  }
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  const opened = await snapshot('open', 0, 12);
  const cents = rows => rows.reduce((total, row) => total + BigInt(row.net), 0n);
  assert.equal(cents(opened.buckets), 2600n);
  assert.equal(opened.invoices.length, 12);
  assert.equal(cents(opened.invoices), 1200n);
  assert.equal((await snapshot('open', 0, 0)).invoices.length, 0);
  const firstSettled = await snapshot('settled', 0, 12, opened.revision);

  await db.exec('reset role');
  await db.query(`update public.operation_records set lines = jsonb_set(lines, '{0,unit_price}',
    to_jsonb(case title when '03' then '2'::text else '8' end)) where organization_id = $1 and title in ('03','26')`, [org]);
  await db.exec('set role authenticated');
  await assert.rejects(snapshot('issued', 12, 14, opened.revision), { code: 'PT409' });
  await assert.rejects(snapshot('settled', 12, 14, opened.revision), { code: 'PT409' });
  const refreshed = await snapshot('open', 0, 12);
  const issued = refreshed.invoices.concat(await snapshot('issued', 12, 14, refreshed.revision));
  const settled = (await snapshot('settled', 0, 12, refreshed.revision)).concat(await snapshot('settled', 12, 14, refreshed.revision));
  assert.deepEqual(firstSettled.map(row => row.id), settled.slice(0, 12).map(row => row.id));
  assert.deepEqual(opened.invoices.map(row => row.id), refreshed.invoices.map(row => row.id));
  assert.equal(issued.length, 26);
  assert.equal(settled.length, 26);
  assert.equal(cents(issued), 3400n);
  assert.equal(cents(settled), 3400n);
  assert.equal(cents(refreshed.buckets), 3400n);

  await db.exec('reset role; begin');
  await db.query("update public.operation_records set title = 'Annullata' where organization_id = $1 and title = '01'", [org]);
  await db.exec('rollback; set role authenticated');
  assert.equal((await snapshot('issued', 0, 1, refreshed.revision))[0].title, '01');

  await db.exec('reset role');
  await db.query(`insert into public.operation_records(id,organization_id,title,kind,status,fields,lines)
    values (gen_random_uuid(),$1,'Fattura esterna','invoice','draft','{}','[]')`, [other]);
  await db.exec('set role authenticated');
  assert.equal((await snapshot('issued', 12, 14, refreshed.revision)).length, 14);
  await assert.rejects(snapshot('open', 0, 12, null, other), { code: '42501' });
  await assert.rejects(snapshot('issued', 0, 12), { code: '22023' });

  await db.exec('reset role');
  await db.query("update public.sites set name = 'Via Roma' where id = $1", [site]);
  await db.exec('set role authenticated');
  await assert.rejects(snapshot('issued', 12, 14, refreshed.revision), { code: 'PT409' });
  const renamed = await snapshot('open', 0, 12);
  assert.equal(renamed.invoices[0].site_name, 'Via Roma');
  await db.query("select public.imprelio_trash_write($1,'site',$2,'delete')", [org, site]);
  await assert.rejects(snapshot('issued', 12, 14, renamed.revision), { code: 'PT409' });
  const hiddenSite = await snapshot('open', 0, 12);
  assert.equal(hiddenSite.invoices[0].site_name, 'Cantiere non disponibile');
  await db.query("select public.imprelio_trash_write($1,'site',$2,'restore')", [org, site]);
  await assert.rejects(snapshot('settled', 12, 14, hiddenSite.revision), { code: 'PT409' });
  await db.exec('set role anon');
  await assert.rejects(snapshot('open', 0, 12), { code: '42501' });
});
