import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { canPreviewDocument, documentExtensionByMime, documentMimeForName } from '../lib/document-intake.ts';

test('I nuovi formati usano lo stesso bucket privato, senza duplicare gli originali', async t => {
  const db = await openReferenceSchema();
  t.after(() => db.close());
  const [org, otherOrg, admin, outsider] = Array.from({ length: 4 }, randomUUID);
  await db.query("insert into public.organizations (id,name) values ($1,'Azienda prova'),($2,'Seconda azienda')", [org, otherOrg]);
  await db.query('insert into auth.users (id,email) values ($1,$3),($2,$4)', [admin, outsider, 'admin@example.test', 'secondo@example.test']);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active)
    values ($1,$3,$5,'admin',true),($2,$4,$6,'admin',true)`, [org, otherOrg, admin, outsider, 'admin@example.test', 'secondo@example.test']);
  const { rows: [bucket] } = await db.query(`select public, file_size_limit::int as size, allowed_mime_types as types
    from storage.buckets where id='document-originals'`);
  assert.deepEqual(bucket, { public: false, size: 25 * 1024 ** 2, types: Object.keys(documentExtensionByMime) });

  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  };
  const extraction = { kind: 'other', status: 'unreadable', fields: {
    title: '', number: '', date: '', issuer: '', recipient: '', total: '', currency: '', text: '',
  } };
  for (const [mime, suffix] of Object.entries(documentExtensionByMime).filter(([mime]) => !canPreviewDocument(mime))) {
    const id = randomUUID();
    const name = 'Documento' + suffix.toUpperCase();
    const key = org + '/' + id + suffix;
    assert.equal(documentMimeForName(name), mime);
    await signIn(admin);
    const args = [org, id, 'other', name, mime, 42, null];
    const reserve = () => db.query('select public.imprelio_prepare_document($1,$2,$3,$4,$5,$6,$7) as row', args);
    const finish = () => db.query('select public.imprelio_finish_document($1,$2,$3) as row', [org, id, extraction]);
    assert.equal((await reserve()).rows[0].row.id, id);
    assert.equal((await finish()).rows[0].row, null);
    assert.deepEqual((await db.query('select imprelio_private.can_access_document_original($1,true) as allowed', [key])).rows, [{ allowed: true }]);
    assert.deepEqual((await db.query('select imprelio_private.can_access_document_original($1,true) as allowed', [key + 'x'])).rows, [{ allowed: false }]);
    await db.exec('reset role');
    await db.query("insert into storage.objects (bucket_id,name,metadata) values ('document-originals',$1,$2)", [key, { size: 42, mimetype: mime }]);
    await signIn(admin);
    assert.ok((await finish()).rows[0].row.uploaded_at);
    assert.equal((await reserve()).rows[0].row.file_name, name);
    await signIn(outsider);
    await assert.rejects(reserve(), { code: '42501' });
    assert.deepEqual((await db.query('select imprelio_private.can_access_document_original($1,false) as allowed', [key])).rows, [{ allowed: false }]);
    await db.exec('reset role');
    assert.deepEqual((await db.query("select imprelio_private.share_document_metadata($1,'intake',$2) as metadata", [org, id])).rows, [{ metadata: null }]);
  }

  const restricted = randomUUID();
  await signIn(admin);
  await db.query("select public.imprelio_prepare_document($1,$2,'other','Riservato.pdf','application/pdf',42,null)", [org, restricted]);
  await db.exec('reset role');
  await db.query("insert into storage.objects (bucket_id,name,metadata) values ('document-originals',$1,$2)",
    [org + '/' + restricted + '.pdf', { size: 42, mimetype: 'application/pdf' }]);
  await signIn(admin);
  await db.query('select public.imprelio_finish_private_document($1,$2,$3)', [org, restricted, extraction]);
  const { rows } = await db.query('select search_excluded from public.document_registry where source_id = $1', [restricted]);
  assert.deepEqual(rows, [{ search_excluded: true }]);
  const { rows: [found] } = await db.query("select public.imprelio_search_documents($1,'Riservato') as result", [org]);
  assert.deepEqual(found.result.results, []);
  await db.exec('reset role');
  assert.deepEqual((await db.query("select imprelio_private.share_document_metadata($1,'intake',$2) as metadata", [org, restricted])).rows, [{ metadata: null }]);
});
