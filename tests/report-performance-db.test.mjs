import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { buildBusinessReport, decodeReportInvoice } from '../lib/business-reports.ts';

test('Report paginati e presenze mantengono importi, giorni, visibilità e ordine del calcolo integrale', async t => {
  const db = await openReferenceSchema('202611180035');
  t.after(() => db.close());
  for (const file of ['202611180040_riepilogo_presenze.sql','202611180041_report_fatture.sql']) {
    await db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'));
  }
  const org = randomUUID(), other = randomUUID(), user = randomUUID(), person = randomUUID();
  const siteId = randomUUID(), client = randomUUID();
  const sites = [{ id: siteId, name: 'Cantiere A', client_id: client, client: 'Cliente', city: 'Roma', status: 'active' }];
  const date = '2026-03-15';
  const filters = { from: '2026-01-01', to: date, site: '' };
  await db.query("insert into public.organizations (id,name) values ($1,'A'),($2,'B')",[org,other]);
  await db.query("insert into auth.users values ($1,'prima@example.test',now())",[user]);
  await db.query("insert into public.organization_members (organization_id,user_id,email,role,active) values ($1,$2,'prima@example.test','admin',true)",[org,user]);
  await db.query("insert into public.clients(id,organization_id,name) values ($1,$2,'Cliente')",[client,org]);
  await db.query("insert into public.sites (id,organization_id,name,city,status,client_id) values ($1,$2,'Cantiere A','Roma','active',$3)",[siteId,org,client]);
  const records = [];
  async function invoice(title, price, row = {}, values = {}, organization = org) {
    const record = { kind: 'invoice', id: randomUUID(), title, status: 'open', site_id: siteId, record_date: date, archived: false,
      fields: { direction: 'outgoing', party: 'Società', vat: '22', ...values },
      lines: [{ quantity: '1', unit_price: price, description:'Voce', unit:'ora' }], ...row };
    await db.query('insert into public.operation_records (id,organization_id,title,kind,status,site_id,record_date,archived,fields,lines) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [record.id, organization, title, 'invoice', record.status, record.site_id, record.record_date, record.archived, JSON.stringify(record.fields), JSON.stringify(record.lines)]);
    if (organization === org) records.push(record);
    return record;
  }
  await invoice('Fuori periodo, saldata ora','400',{ record_date:'2025-12-10', status:'paid' }, { paid_date:date });
  await invoice('Saldato ora','200',{ status:'paid' }, { paid_date:date,direction:'incoming',vat:'10' });
  await invoice('Scaduta','100', {}, { due_date:filters.from });
  await invoice('Scade oggi','10', { site_id:null }, { due_date:date });
  await invoice('Senza data','12',{ record_date:null });
  await invoice('Data saldo impossibile','40',{ status:'paid',record_date:'2025-01-01' },{ paid_date:'2026-02-30' });
  await invoice('Saldata senza data','20',{ status:'paid' });
  await invoice('Bozza','10',{ status:'draft' });
  await invoice('Incompleta','50',{ lines:[] });
  await invoice('Senza direzione','100',{}, { direction:'' });
  await invoice('Archiviata','9000',{ archived:true });
  await invoice('à','1,10',{ lines:[{ quantity:'1,005', unit_price:'1,10', description:'x',unit:'u' },
    { quantity:'1,005',unit_price:'1,10',description:'x',unit:'u' }] },{ vat:'5,50' });
  await invoice('Alta precisione','1000',{ lines:[{ quantity:'999999999999,999', unit_price:'999999999999,99', description:'x',unit:'u' }] });
  await invoice('A monte','1.23', {}, { party:'\t\uFEFF' });
  await invoice('Altra azienda','300',{ site_id:null },{},other);
  await db.query("insert into public.operation_records (id,organization_id,title,kind,status,archived,fields,lines) values ($1,$2,'Persona','worker','active',false,'{}','[]')",[person,org]);
  await db.query(`insert into public.attendance_entries (id,organization_id,person_id,work_date,kind,start_time,end_time,workplace) values
    (gen_random_uuid(),$1,$2,'2026-03-10','work','08:00','12:00','office'),
    (gen_random_uuid(),$1,$2,'2026-03-10','work','14:00','16:00','warehouse'),
    (gen_random_uuid(),$1,$2,'2026-03-11','vacation',null,null,null)`,[org,person]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);

  async function rpc(scope, offset = 0, size = 12, organization = org, site = null) {
    return (await db.query('select public.imprelio_invoice_report($1,$2,$3,$4,$5,$6,$7,$8) as value',
      [organization, filters.from, filters.to,site,date,scope,offset,size])).rows[0].value;
  }
  const month = async organization => (await db.query('select work_date::text,work,absent from public.imprelio_attendance_month_counts($1,$2,$3)',[organization,filters.from,filters.to])).rows;
  assert.deepEqual(await month(org), [{work_date:'2026-03-10',work:2,absent:0},{work_date:'2026-03-11',work:0,absent:1}]);
  assert.deepEqual(await month(other), []);
  const data = { sites, jobs:[], assignments:null, quotes:[], records };
  for (const target of ['', siteId]) {
    const filtered = { ...filters, site:target };
    const legacy = buildBusinessReport(data, filtered, date);
    async function pages(scope) {
      const rows = [];
      for (let offset = 0; ; offset += 2) {
        const page = await rpc(scope, offset, 2, org, target || null);
        rows.push(...page.map(decodeReportInvoice));
        if (page.length < 2) break;
      }
      return rows;
    }
    const issued = await pages('issued'), paid = await pages('settled');
    const buckets = await rpc('summary',0,12,org,target || null);
    const report = buildBusinessReport({ ...data, records:[], financialPage:{buckets,invoices:issued.slice(0,2)} }, filtered, date);
    assert.deepEqual(report.summary, legacy.summary);
    assert.deepEqual(report.monthly, legacy.monthly);
    assert.deepEqual(report.sites, legacy.sites);
    assert.equal(report.invoiceCount, legacy.invoices.length);
    assert.equal(report.settledCount, legacy.settledInvoices.length);
    assert.deepEqual(issued, legacy.invoices);
    assert.deepEqual(paid, legacy.settledInvoices);
    assert.equal(report.summary.collected, 48800n);
    assert.equal(report.summary.paid, 22000n);
    assert.equal(report.summary.missingPaidDate, 2);
  }
  assert.deepEqual(await rpc('issued',0,12,other), []);
  assert.deepEqual(await rpc('summary',0,12,other), []);
  await assert.rejects(rpc('issued',0,501), { code:'22023' });
  await db.exec('set role anon');
  await assert.rejects(rpc('summary'), { code:'42501' });
  await assert.rejects(month(org), { code:'42501' });
});
