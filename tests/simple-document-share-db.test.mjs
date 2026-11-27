import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const digest = () => randomBytes(32).toString('hex');
test('Il link semplice resta revocabile e rispetta i permessi di azienda, autore e documento', async t => {
  const db = await openReferenceSchema('202611180029');
  t.after(() => db.close());
  const [org, other, author, colleague, administrator, outsider, site, client, pdf, intake, pending] =
    Array.from({ length: 11 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, other]);
  await db.query(`insert into auth.users values ($1,'a@example.test',now()),($2,'b@example.test',now()),
    ($3,'c@example.test',now()),($4,'d@example.test',now())`, [author,colleague,administrator,outsider]);
  await db.query(`insert into public.organization_members values ($1,$2,'a@example.test','coordinator',true),
    ($1,$3,'b@example.test','coordinator',true),($1,$4,'c@example.test','admin',true),($5,$6,'d@example.test','admin',true)`,
    [org,author,colleague,administrator,other,outsider]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org,client]);
  await db.query("insert into public.sites (organization_id,id,client_id,name,city,status) values ($1,$2,$3,'Cantiere','Bari','active')", [org,site,client]);
  await db.query(`insert into public.estimate_pdf_files (organization_id,id,site_id,file_name,size_bytes,uploaded_at)
    values ($1,$2,$3,'Computo.pdf',200,now()),($1,$4,$3,'Attesa.pdf',80,null)`, [org,pdf,site,pending]);
  const extraction = { kind: 'invoice', status: 'extracted', fields: {
    title: 'Fattura', number: '1', date: '2026-11-01', issuer: 'Impresa', recipient: 'Cliente', total: '4.00', currency: 'EUR', text: 'Fattura' } };
  await db.query(`insert into public.document_imports (organization_id,id,kind,file_name,mime_type,size_bytes,site_id,created_by,uploaded_at,extraction)
    values ($1,$2,'invoice','Fattura.jpg','image/jpeg',100,$3,$4,now(),$5)`, [org,intake,site,author,JSON.stringify(extraction)]);
  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  };
  const rpc = async (sql,args) => (await db.query(sql,args)).rows[0].value;
  const simple = (source,id,token,company=org) => rpc('select public.imprelio_create_simple_document_share(org=>$1,src=>$2,file_id=>$3,digest=>$4) value', [company,source,id,token]);
  const advanced = (token,email) => rpc("select public.imprelio_create_advanced_document_share($1,'estimate-pdf',$2,$3,null,'original',$4) value", [org,pdf,token,email]);
  const resolve = token => rpc('select public.imprelio_resolve_advanced_document_share($1) value',[token]);
  const legacy = token => rpc('select public.imprelio_resolve_document_share($1) value',[token]);
  const list = () => db.query("select id from public.imprelio_list_advanced_document_shares($1,'estimate-pdf',$2)", [org,pdf])
    .then(result => result.rows.map(row => row.id));
  const revoke = id => rpc('select public.imprelio_revoke_advanced_document_share($1,$2) value',[org,id]);
  const trash = (kind,id,action) => rpc('select public.imprelio_trash_write($1,$2,$3,$4) value',[org,kind,id,action]);

  const protectedToken = digest(), pdfToken = digest(), intakeToken = digest();
  await signIn(author);
  await advanced(protectedToken,'cliente@example.test');
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/202611180030_condivisione_documento_semplice.sql', import.meta.url), 'utf8'));
  await signIn(author);
  const first = await simple('estimate-pdf',pdf,pdfToken);
  assert.deepEqual(first,{ id:first.id, created_at:first.created_at, expires_at:null, revoked_at:null, mode:'original', recipient_email:null });
  const second = await simple('estimate-pdf',pdf,digest());
  assert.notEqual(second.id,first.id);
  await simple('intake',intake,intakeToken);
  await assert.rejects(simple('estimate-pdf',pdf,pdfToken),{ code:'23505' });
  await assert.rejects(simple('estimate-pdf',pending,digest()),{ code:'P0002' });
  await assert.rejects(simple('intake',intake,'invalid'),{ code:'22023' });
  await assert.rejects(advanced(digest(),null),{ code:'22023' });
  await assert.rejects(simple('intake',intake,digest(),other),{ code:'42501' });
  await signIn(outsider);
  await assert.rejects(simple('intake',intake,digest(),other),{ code:'P0002' });
  await signIn(colleague);
  assert.deepEqual(await list(),[]);
  await assert.rejects(revoke(first.id),{ code:'P0002' });
  await signIn(administrator);
  assert.ok((await list()).includes(first.id));
  assert.deepEqual((await db.query("select id from public.imprelio_list_document_shares($1,'estimate-pdf',$2)",[org,pdf])).rows,[]);
  await db.exec('reset role');
  await assert.rejects(db.query("update imprelio_private.document_shares set mode='preview' where id=$1",[first.id]),{ code:'23514' });
  await assert.rejects(db.query("update imprelio_private.document_shares set simple=false where id=$1",[first.id]),{ code:'23514' });
  await db.exec('set role anon');
  await assert.rejects(simple('intake',intake,digest()),{ code:'42501' });
  await db.exec('set role service_role');
  await assert.rejects(simple('intake',intake,digest()),{ code:'42501' });
  assert.equal(await legacy(pdfToken),null);
  assert.equal((await resolve(pdfToken)).document_id,pdf);
  assert.equal((await resolve(intakeToken)).document_id,intake);
  assert.equal((await resolve(protectedToken)).recipient_email,'cliente@example.test');
  assert.equal(await legacy(protectedToken),null);
  await db.exec('reset role');
  await db.query('update public.organization_members set active=false where user_id=$1',[author]);
  await db.exec('set role service_role');
  assert.equal(await resolve(pdfToken),null);
  await db.exec('reset role');
  await db.query('update public.organization_members set active=true where user_id=$1',[author]);
  await signIn(author);
  await trash('site',site,'delete');
  await assert.rejects(simple('intake',intake,digest()),{ code:'P0002' });
  await db.exec('set role service_role');
  assert.equal(await resolve(intakeToken),null);
  await signIn(author);
  await trash('site',site,'restore');
  await trash('estimate_pdf',pdf,'delete');
  await assert.rejects(simple('estimate-pdf',pdf,digest()),{ code:'P0002' });
  await db.exec('set role service_role');
  assert.equal(await resolve(pdfToken),null);
  await signIn(author);
  await trash('estimate_pdf',pdf,'restore');
  await signIn(administrator);
  assert.ok((await revoke(first.id)).revoked_at);
  assert.ok(!(await list()).includes(first.id));
  await db.exec('set role service_role');
  assert.equal(await resolve(pdfToken),null);
  assert.equal((await resolve(intakeToken)).document_id,intake);
});
