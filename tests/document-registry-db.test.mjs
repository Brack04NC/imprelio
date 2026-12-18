import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const folder = new URL('../supabase/migrations/', import.meta.url);

async function fixture(t) {
  const db = await openReferenceSchema('202611180086');
  t.after(() => db.close());
  const [org, otherOrg, admin, accounting, foreman, otherAdmin, site, otherSite, client, foreignClient,
    intervention, otherIntervention, intake, otherIntake] = Array.from({ length: 14 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Test uno'),($2,'Test due')", [org, otherOrg]);
  await db.query("insert into auth.users (id,email) values ($1,'admin@example.test'),($2,'contabile@example.test'),($3,'capo@example.test'),($4,'altro@example.test')",
    [admin, accounting, foreman, otherAdmin]);
  await db.query(`insert into public.organization_members (organization_id,user_id,role,email,site_ids) values
    ($1,$3,'admin','admin@example.test','{}'),
    ($1,$4,'accounting','contabile@example.test','{}'),
    ($1,$5,'foreman','capo@example.test',array[$7]::uuid[]),
    ($2,$6,'admin','altro@example.test','{}')`, [org, otherOrg, admin, accounting, foreman, otherAdmin, site]);
  await db.query("insert into public.clients (id,organization_id,name) values ($1,$2,'Acrilex cliente'),($3,$4,'Acrilex estero')",
    [client, org, foreignClient, otherOrg]);
  await db.query(`insert into public.sites (id,organization_id,name,city,status,client_id) values
    ($1,$2,'Cantiere Alfa','Roma','active',$5),($3,$4,'Cantiere Beta','Roma','active',$6)`, [site, org, otherSite, otherOrg, client, foreignClient]);
  await db.query(`insert into public.interventions (id,organization_id,site_id,kind,due_date,notes,status) values
    ($1,$2,$3,'other','2026-01-01','Intervento Acrilex','scheduled'),($4,$5,$6,'other','2026-01-01','Intervento estero','scheduled')`,
  [intervention, org, site, otherIntervention, otherOrg, otherSite]);
  const extraction = { kind: 'invoice', status: 'unreadable', fields: {
    title: '', number: '', date: '', issuer: '', recipient: '', total: '', currency: '', text: '',
  } };
  const intakeFile = (company, id, user, selectedSite) => db.query(`
    insert into public.document_imports (organization_id,id,created_by,kind,file_name,mime_type,size_bytes,site_id,uploaded_at,extraction)
    values ($1,$2,$3,'invoice','Originale sintetico.pdf','application/pdf',4000,$4,now(),$5)
  `, [company, id, user, selectedSite, extraction]);
  await intakeFile(org, intake, admin, site);
  for (const file of ['202611180087_registro_documenti.sql', '202611180088_ricerca_documenti.sql', '202611180089_indicizzazione_documenti.sql']) {
    await db.exec(await readFile(new URL(file, folder), 'utf8'));
  }
  await intakeFile(otherOrg, otherIntake, otherAdmin, otherSite);

  async function signIn(user, role = 'authenticated') {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? '']);
    await db.exec(`set role ${role}`);
  }
  async function value(sql, args = []) {
    const { rows } = await db.query(`select ${sql} as value`, args);
    return rows[0].value;
  }
  async function search(term = '', filters = {}, company = org, page = 1) {
    return value('public.imprelio_search_documents($1,$2,$3,$4)', [company, term, filters, page]);
  }
  async function document(id = intake) {
    return (await db.query('select * from public.document_registry where source_id = $1', [id])).rows[0];
  }
  return { db, org, otherOrg, admin, accounting, foreman, otherAdmin, site, client, foreignClient, intervention,
    intake, otherIntake, intakeFile, signIn, value, search, document };
}

test('Registro, ricerca e collegamenti rispettano RLS, cestino e conferma della bozza', async t => {
  const { db, org, otherOrg, admin, accounting, foreman, site, client, foreignClient, intervention,
    intake, signIn, value, search, document } = await fixture(t);
  await signIn(admin);
  const original = await document();
  assert.equal(original.source, 'intake');
  assert.equal(original.uploaded_by, admin);
  assert.equal(original.author, '');
  assert.equal((await search()).results.length, 1);
  await assert.rejects(search('', {}, otherOrg), { code: '42501' });
  await assert.rejects(value('public.imprelio_document_claim()'), { code: '42501' });
  await assert.rejects(db.query("update public.document_registry set title = 'Diretto'"), { code: '42501' });

  await value('public.imprelio_document_update($1,$2,$3)', [org, original.id,
    { title: 'Registro sintetico', author: 'Autore ipotetico', notes: 'Qwery100% si', tags: ['demo'] }]);
  assert.equal((await search('Qwery100% si')).results[0].title, 'Registro sintetico');
  assert.deepEqual((await search('Qwery100_ si')).results, []);
  await value('public.imprelio_document_link($1,$2,$3,$4)', [org, original.id, 'client', client]);
  await assert.rejects(value('public.imprelio_document_link($1,$2,$3,$4)', [org, original.id, 'client', foreignClient]), { code: '42501' });
  const related = await search('Acrilex');
  assert.ok(related.results.some(item => item.source === 'client' && item.source_id === client));
  assert.ok(related.results.some(item => item.source === 'site' && item.source_id === site));
  assert.ok(related.results.some(item => item.source === 'intervention' && item.source_id === intervention));
  assert.ok(related.results.some(item => item.match_source === 'linked' && item.id === original.id));

  await signIn(foreman);
  assert.equal(await document(), undefined);
  const foremanMatches = (await search('Acrilex')).results;
  assert.ok(foremanMatches.some(item => item.source === 'intervention'));
  assert.ok(!foremanMatches.some(item => item.id === original.id || item.source === 'client'));
  await signIn(accounting);
  assert.ok((await search('Acrilex')).results.some(item => item.id === original.id));
  assert.ok(!(await search('Acrilex')).results.some(item => item.source === 'intervention'));
  await assert.rejects(value('public.imprelio_document_index_status($1)', [org]), { code: '42501' });

  await signIn(admin);
  await value('public.imprelio_trash_write($1,$2,$3,$4)', [org, 'document_import', intake, 'delete']);
  assert.deepEqual((await search('Acrilex')).results.filter(item => item.id === original.id), []);
  await value('public.imprelio_trash_write($1,$2,$3,$4)', [org, 'document_import', intake, 'restore']);
  assert.equal((await document()).title, 'Registro sintetico');

  const quote = randomUUID();
  await db.exec('reset role');
  await db.query(`insert into public.estimate_quotes (organization_id,id,site_id,title,source_name,lines)
    values ($1,$2,$3,'Preventivo','Stima.pdf',$4)`, [org, quote, site, JSON.stringify([{ reference: '', code: '', title: 'Voce', description: '', page: 1, unit: 'pz', quantity: '1', price: '1.00', sourcePrice: '', sourceTotal: '' }])]);
  await signIn(admin);
  const quoteDoc = await document(quote);
  await value('public.imprelio_document_update($1,$2,$3)', [org, quoteDoc.id, { notes: 'Conservare dopo ripristino' }]);
  await value('public.imprelio_trash_write($1,$2,$3,$4)', [org, 'quote', quote, 'delete']);
  assert.equal(await document(quote), undefined);
  await value('public.imprelio_trash_write($1,$2,$3,$4)', [org, 'quote', quote, 'restore']);
  assert.equal((await document(quote)).notes, 'Conservare dopo ripristino');

  await db.exec('reset role');
  await db.query(`update public.document_registry set status = 'ready', extracted = '{"kind":"invoice"}' where id = $1`, [original.id]);
  await signIn(admin);
  const id = randomUUID();
  const draft = { action: 'save', id, kind: 'invoice', site_id: null, status: 'draft', title: 'Fattura sintetica',
    record_date: '2026-01-01', fields: { direction: 'outgoing', party: 'RegistroBozzaEsempio', vat: '22' },
    lines: [{ description: 'Servizio', quantity: '1', unit: 'pz', unit_price: '40' }] };
  assert.equal((await value('public.imprelio_create_document_draft($1,$2,$3)', [org, original.id, draft])).id, id);
  assert.equal((await value('public.imprelio_create_document_draft($1,$2,$3)', [org, original.id, draft])).id, id);
  await assert.rejects(value('public.imprelio_create_document_draft($1,$2,$3)', [org, original.id,
    { ...draft, id: randomUUID() }]), { code: 'PT409' });
  const draftMatches = (await search('RegistroBozzaEsempio')).results;
  assert.ok(draftMatches.some(item => item.source_id === id));
  assert.ok(draftMatches.some(item => item.id === original.id && item.match_source === 'linked'));

  await db.exec('reset role');
  await db.query(`insert into public.operation_records (id,organization_id,kind,title,status,record_date,fields,lines)
    select gen_random_uuid(), $1, 'order', case n when 1 then 'Pagina prova' else 'Pagina prova ' || n end,
      'draft', '2026-01-01', '{}', '[]' from generate_series(1,25) n`, [org]);
  await signIn(admin);
  const pages = await Promise.all([1, 2, 3].map(page => search('Pagina prova', {}, org, page)));
  assert.deepEqual(pages.map(page => page.results.length), [12, 12, 1]);
  assert.deepEqual(pages.map(page => page.has_more), [true, true, false]);
  assert.equal(pages[0].results[0].title, 'Pagina prova');
  assert.equal(new Set(pages.flatMap(page => page.results.map(item => item.id))).size, 25);
});

test('Coda persistente conserva i checkpoint e limita deduplica, lease e ripristino ai documenti autorizzati', async t => {
  const { db, org, otherOrg, admin, otherAdmin, intakeFile, signIn, value, search, document } = await fixture(t);
  const digest = 'a'.repeat(64);
  const version = 'test-1';
  const checkpoint = (job, page, native, ocr) => value('public.imprelio_document_checkpoint($1,$2,$3,$4,$5)',
    [job.id, job.lease_token, page, native, ocr]);
  const duplicate = job => value('public.imprelio_document_duplicate($1,$2,$3,$4)', [job.id, job.lease_token, digest, version]);
  const finish = (job, pages, body, error = null, retry = false) => value('public.imprelio_document_finish($1,$2,$3,$4,$5,$6,$7,$8)',
    [job.id, job.lease_token, digest, version, pages, body, error, retry]);
  const control = (company, action) => value('public.imprelio_document_index_control($1,$2)', [company, action]);
  await signIn(otherAdmin);
  await control(otherOrg, 'pause');
  await signIn(undefined, 'service_role');
  const first = await value('public.imprelio_document_claim()');
  assert.equal(first.organization_id, org);
  assert.equal(first.bucket, 'document-originals');
  assert.match(first.object_key, /\.pdf$/);
  assert.equal(await value('public.imprelio_document_claim()'), null);
  assert.deepEqual(await duplicate(first), { duplicate: false, next_page: 1 });
  await assert.rejects(checkpoint(first, 2, '', ''), { code: '22023' });
  await checkpoint(first, 1, 'Pagina nativa unicabrezza', '');
  await value('public.imprelio_document_yield($1,$2)', [first.id, first.lease_token]);

  const resumed = await value('public.imprelio_document_claim()');
  assert.equal(resumed.id, first.id);
  assert.equal(resumed.next_page, 2);
  assert.notEqual(resumed.lease_token, first.lease_token);
  await assert.rejects(checkpoint(first, 2, '', ''), { code: '42501' });
  await checkpoint(resumed, 2, '', 'Scansione con timbro gialloprova');
  await finish(resumed, 2, { kind: 'invoice', metadata: { author: 'Proposta' } });

  await signIn(admin);
  const ready = await document();
  assert.equal(ready.status, 'ready');
  assert.equal(ready.page_count, 2);
  assert.equal((await search('unicabrezza')).results[0].match_source, 'native');
  assert.equal((await search('gialloprova')).results[0].page_number, 2);
  assert.deepEqual((await search('gialloprova', { match_source: 'native' })).results, []);
  assert.equal((await value('public.imprelio_document_index_status($1)', [org])).ocr_pages, 1);
  await value('public.imprelio_document_update($1,$2,$3)', [org, ready.id, { author: 'Manuale' }]);
  await db.exec('reset role');
  const duplicateId = randomUUID();
  await intakeFile(org, duplicateId, admin, null);
  await signIn(undefined, 'service_role');
  const copy = await value('public.imprelio_document_claim()');
  assert.deepEqual(await duplicate(copy), { duplicate: true, next_page: 3 });

  await signIn(admin);
  assert.equal((await document()).author, 'Manuale');
  assert.equal((await document(duplicateId)).page_count, 2);
  const copyDoc = await document(duplicateId);
  await value('public.imprelio_document_update($1,$2,$3)', [org, copyDoc.id, { search_excluded: true }]);
  assert.deepEqual((await search('gialloprova')).results.map(item => item.id), [ready.id]);
  assert.deepEqual((await db.query('select page_number from public.document_content where document_id = $1', [copyDoc.id])).rows, []);

  await signIn(otherAdmin);
  await control(otherOrg, 'resume');
  await signIn(undefined, 'service_role');
  const foreignJob = await value('public.imprelio_document_claim()');
  assert.equal(foreignJob.organization_id, otherOrg);
  assert.deepEqual(await duplicate(foreignJob), { duplicate: false, next_page: 1 });
  await finish(foreignJob, null, {}, 'original_missing');
  await signIn(otherAdmin);
  assert.deepEqual((await search('gialloprova', {}, otherOrg)).results, []);
  assert.equal((await value('public.imprelio_document_index_status($1)', [otherOrg])).issues[0].error_code, 'original_missing');
  assert.equal((await control(otherOrg, 'retry_all')).affected, 1);
  assert.equal((await value('public.imprelio_document_index_status($1)', [otherOrg])).pending, 1);
  await signIn(undefined, 'anon');
  await assert.rejects(db.query('select * from public.document_registry'), { code: '42501' });
  await assert.rejects(search('unicabrezza'), { code: '42501' });
});
