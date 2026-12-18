import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { assembleBackup } from '../lib/backup.ts';
import { inspectWorkspaceBackup } from '../lib/backup-restore.ts';
import { buildDocumentRestoreBatches, parseDocumentRestoreSubmission } from '../lib/backup-document-restore.ts';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const checksum = 'a'.repeat(64);
const extractorVersion = 'fixture-v1';

function document(sourceId, overrides = {}) {
  return {
    id: randomUUID(), source: 'intake', source_id: sourceId, title: 'Preventivo di prova', description: 'Descrizione di prova',
    author: 'Autore di prova', notes: '', tags: ['collaudo'], extracted: {}, checksum, extractor_version: extractorVersion,
    search_excluded: false, archived: false, ...overrides,
  };
}

test('ZIP documentale con nuovo formato e controllo SHA-256 sugli originali già indicizzati', async () => {
  const identity = { org: { id: randomUUID(), name: 'Azienda di prova' }, demo: false };
  const original = {
    id: randomUUID(), source: 'intake', file_name: 'verbale.txt', mime_type: 'text/plain', size_bytes: 5, site_id: null,
  };
  const body = 'prova';
  const file = new Blob([body], { type: 'text/plain' });
  const originalHash = createHash('sha256').update(body).digest('hex');
  const row = document(original.id, { checksum: originalHash });
  const pages = Array.from({ length: 125 }, (_, index) => ({
    document_id: row.id, page_number: index + 1, native_text: 'Testo di prova', ocr_text: '', truncated: false,
  }));
  async function build(documentRow) {
    const snapshot = {
      datasets: { document_registry: [documentRow], document_content: pages, document_links: [] },
      originals: [original], unavailable: [],
    };
    const { blob } = await assembleBackup(identity, {}, snapshot, new Date(0), async () => file, () => {}, new AbortController().signal);
    return inspectWorkspaceBackup(blob);
  }
  const inspection = await build(row);
  assert.deepEqual(inspection.damaged, []);
  assert.equal(inspection.manifest.originals[0].path, `allegati/intake/${original.id}.txt`);
  const requests = [...buildDocumentRestoreBatches(inspection, 'preview')]
    .map(json => parseDocumentRestoreSubmission(JSON.parse(json)));
  assert.deepEqual(requests.map(request => [request.dataset, request.rows.length]), [
    ['document_registry', 1], ['document_content', 100], ['document_content', 25],
  ]);
  assert.equal(requests[1].rows[0].source_id, original.id);
  assert.equal(requests[1].rows[0].checksum, originalHash);
  // The new ZIP is structurally healthy and has valid CRCs. Only its document fingerprint disagrees.
  const wrongHash = await build({ ...row, checksum });
  assert.deepEqual(wrongHash.damaged, [original.file_name]);
});

test('Ripristino documentale amministrativo, additivo, idempotente e vincolato a origine e impronta', async t => {
  const db = await openReferenceSchema('202611180087');
  t.after(() => db.close());
  const script = new URL('../supabase/migrations/202611180091_ripristino_indice_documenti.sql', import.meta.url);
  await db.exec(await readFile(script, 'utf8'));
  const [org, otherOrg, admin, viewer, source, client, otherClient, formerId] = Array.from({ length: 8 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users (id,email,email_confirmed_at) values ($1,'admin@example.test',now()),($2,'lettore@example.test',now())", [admin, viewer]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'admin@example.test','admin',true),($1,$3,'lettore@example.test','accounting',true)`, [org, admin, viewer]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente prova'),($3,$4,'Cliente altra azienda')",
    [org, client, otherOrg, otherClient]);
  const fields = { title: '', number: '', date: '', issuer: '', recipient: '', total: '', currency: '', text: '' };
  await db.query(`insert into public.document_imports
      (organization_id,id,created_by,kind,file_name,mime_type,size_bytes,uploaded_at,extraction)
    values ($1,$2,$3,'quote','prova.pdf','application/pdf',32,now(),$4)`,
  [org, source, admin, JSON.stringify({ kind: 'quote', status: 'unreadable', fields })]);
  await db.query(`update public.document_registry
    set checksum=$1, extractor_version=$2, status='ready', page_count=3, notes='Nota locale'
    where organization_id=$3 and source_id=$4`, [checksum, extractorVersion, org, source]);
  const key = `${org}/${source}.pdf`;
  await db.query("insert into storage.objects (bucket_id,name,metadata) values ('document-originals',$1,$2)",
    [key, { size: 32, mimetype: 'application/pdf' }]);
  await db.query(`insert into public.document_content
    (organization_id,document_id,page_number,native_text)
    select organization_id,id,1,'Pagina locale' from public.document_registry where source_id=$1`, [source]);

  await db.exec('set role authenticated');
  async function login(user) { await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]); }
  async function restore(company, operation, dataset, rows) {
    const payload = JSON.stringify({ source_org: org, type: 'documents', operation, dataset, rows });
    const result = await db.query('select public.imprelio_restore_document_backup($1,$2) as result', [company, payload]);
    return result.rows[0].result[dataset];
  }
  const record = document(source, { id: formerId, notes: 'Nota nello ZIP', archived: true });
  await login(viewer);
  await assert.rejects(restore(org, 'preview', 'document_registry', [record]), { code: '42501' });
  await login(admin);
  await assert.rejects(restore(otherOrg, 'preview', 'document_registry', [record]), { code: '42501' });
  const count = (ready, duplicates, blocked) => ({ ready, duplicates, blocked });
  assert.deepEqual(await restore(org, 'preview', 'document_registry', [record]), count(1, 0, 0));
  assert.equal((await db.query('select title from public.document_registry where source_id=$1', [source])).rows[0].title, null);
  assert.deepEqual(await restore(org, 'restore', 'document_registry', [record]), count(1, 0, 0));
  assert.deepEqual(await restore(org, 'restore', 'document_registry', [record]), count(0, 1, 0));
  const live = (await db.query('select title,notes,archived from public.document_registry where source_id=$1', [source])).rows[0];
  assert.deepEqual(live, { title: record.title, notes: 'Nota locale', archived: true });

  const pages = [1, 2, 3].map(pageNumber => ({
    ...record, page_number: pageNumber, native_text: 'Nuovo testo', ocr_text: 'OCR di prova', truncated: true,
    checksum: pageNumber === 3 ? 'b'.repeat(64) : checksum,
  }));
  assert.deepEqual(await restore(org, 'restore', 'document_content', pages), count(1, 1, 1));
  assert.deepEqual((await db.query('select page_number,native_text,truncated from public.document_content order by page_number')).rows,
    [{ page_number: 1, native_text: 'Pagina locale', truncated: false }, { page_number: 2, native_text: 'Nuovo testo', truncated: true }]);
  const links = [client, otherClient].map(target => ({ ...record, target_type: 'client', target_id: target }));
  assert.deepEqual(await restore(org, 'restore', 'document_links', links), count(1, 0, 1));
  assert.deepEqual((await db.query('select target_id from public.document_links')).rows, [{ target_id: client }]);
  await db.exec('reset role');
  const otherTargets = Array.from({ length: 100 }, randomUUID);
  await db.query(`insert into public.clients (organization_id,id,name)
    select $1,id,'Cliente prova ' || row_number() over () from unnest($2::uuid[]) as entry(id)`, [org, otherTargets]);
  await db.query(`insert into public.document_links (organization_id,document_id,target_type,target_id)
    select r.organization_id,r.id,'client',target from public.document_registry r cross join unnest($1::uuid[]) target
    where r.organization_id=$2 and r.source_id=$3`, [otherTargets.slice(0, 98), org, source]);
  await db.query("delete from storage.objects where bucket_id='document-originals' and name=$1", [key]);
  await db.exec('set role authenticated');
  assert.deepEqual(await restore(org, 'preview', 'document_content', [pages[1]]), count(0, 0, 1));
  const aboveLimit = [otherTargets[98], otherTargets[98], otherTargets[99]]
    .map(target => ({ ...record, target_type: 'client', target_id: target }));
  assert.deepEqual(await restore(org, 'preview', 'document_links', aboveLimit), count(1, 1, 1));
  assert.deepEqual(await restore(org, 'restore', 'document_links', aboveLimit), count(1, 1, 1));
  assert.deepEqual(await restore(org, 'restore', 'document_links', aboveLimit), count(0, 2, 1));
  await db.exec('reset role');
  await db.query('delete from public.document_imports where organization_id=$1 and id=$2', [org, source]);
  await db.exec('set role authenticated');
  assert.deepEqual(await restore(org, 'restore', 'document_registry', [record]), count(0, 0, 1));
});
