import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('La cronologia registra autore e valori cambiati, esclude il testo OCR e separa ruoli e aziende', async t => {
  const db = await openReferenceSchema('202611180063');
  t.after(() => db.close());
  const [org, otherOrg, admin, coordinator, rate, client, imported, invoice] = Array.from({ length: 8 }, randomUUID);
  await db.query(`insert into public.organizations values ($1,'Prima'),($2,'Seconda')`, [org, otherOrg]);
  await db.query(`insert into auth.users values ($1,'admin@example.test',now()),($2,'staff@example.test',now())`, [admin, coordinator]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active,profile_alias) values
    ($1,$2,'admin@example.test','admin',true,'Amministratore'),($1,$3,'staff@example.test','coordinator',true,'Ufficio')`, [org, admin, coordinator]);
  await db.query(`insert into public.clients(id,organization_id,name) values ($1,$2,'Cliente 1'),($3,$4,'Cliente 2')`, [client, org, randomUUID(), otherOrg]);
  const signIn = user => db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  await db.exec('set role authenticated');
  await signIn(coordinator);
  await db.query(`insert into public.estimate_rates (organization_id,id,label,code,phrase,unit,kind,price)
    values ($1,$2,'Montaggio','MONT','','mq','standard','10')`, [org, rate]);
  await db.query(`update public.estimate_rates set price = '15' where id=$1`, [rate]);
  await db.query(`update public.estimate_rates set price = '15' where id=$1`, [rate]);
  assert.equal((await db.query('select * from public.workspace_change_events')).rows.length, 0);

  await db.exec('reset role');
  const extraction = { kind: 'other', status: 'extracted', fields: {
    title: 'Titolazione privata', number: '', date: '', issuer: '', recipient: '', total: '', currency: '', text: 'TESTO OCR PRIVATO',
  } };
  await db.query(`insert into public.document_imports (organization_id,id,created_by,kind,file_name,mime_type,size_bytes)
    values ($1,$2,$3,'other','documento.pdf','application/pdf',150)`, [org, imported, coordinator]);
  await db.query('update public.document_imports set uploaded_at=now(), extraction=$2 where id=$1', [imported, JSON.stringify(extraction)]);
  await db.query(`insert into public.operation_records (id,organization_id,kind,title,status,fields,lines)
    values ($1,$2,'invoice','Fattura 17','draft','{}','[{"quantity":"2","unit_price":"15","description":"Descrizione privata"}]')`, [invoice, org]);
  await db.exec('set role authenticated');
  await signIn(admin);
  const history = (await db.query('select * from public.workspace_change_events order by occurred_at')).rows;
  assert.equal(history.length, 5);
  assert.equal(history.every(event => event.organization_id === org), true);
  const price = history.find(event => event.action === 'update');
  assert.equal(price.actor_label, 'Ufficio');
  assert.deepEqual(price.before_values, { price: '10' });
  assert.deepEqual(price.after_values, { price: '15' });
  const document = history.find(event => event.record_id === imported);
  assert.equal(document.action, 'insert');
  assert.equal(document.record_label, 'documento.pdf');
  assert.doesNotMatch(JSON.stringify(document), /OCR PRIVATO|Titolazione privata/);
  const invoiceEvent = history.find(event => event.record_id === invoice);
  assert.deepEqual(invoiceEvent.after_values.amounts, [{ quantity: '2', price: '15' }]);
  assert.doesNotMatch(JSON.stringify(invoiceEvent), /Descrizione privata/);
  await assert.rejects(db.query('delete from public.workspace_change_events'), { code: '42501' });
});
