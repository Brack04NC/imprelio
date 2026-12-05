import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const digest = () => createHash('sha256').update(randomUUID()).digest('hex');

test('Accessi, computi e condivisioni applicano gli stessi permessi lungo tutto il flusso', async t => {
  const db = await openReferenceSchema('202611180078');
  t.after(() => db.close());
  const [org, otherOrg, admin, accounting, foreman, receiver, client, otherClient, site, otherSite, pdf, intake, edition, worker, vehicle] =
    Array.from({ length: 15 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Azienda'),($2,'Seconda azienda')", [org, otherOrg]);
  await db.query(`insert into auth.users (id,email,email_confirmed_at) values
    ($1,'admin@example.test',now()),($2,'contabilita@example.test',now()),($3,'capocantiere@example.test',now()),($4,'invito@example.test',now())`,
  [admin, accounting, foreman, receiver]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,site_ids) values
    ($1,$2,'admin@example.test','admin','{}'),($3,$2,'admin@example.test','admin','{}'),
    ($1,$4,'contabilita@example.test','accounting','{}'),($1,$5,'capocantiere@example.test','foreman',array[$6::uuid])`,
  [org, admin, otherOrg, accounting, foreman, site]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Committente'),($3,$4,'Altro committente')",
    [org, client, otherOrg, otherClient]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status,region_code) values
    ($1,$2,$3,'Cantiere','Ancona','active','11'),($4,$5,$6,'Altro cantiere','Ascoli','active','11')`,
  [org, site, client, otherOrg, otherSite, otherClient]);
  await db.query(`insert into public.operation_records (id,organization_id,kind,title,status,fields,lines) values
    ($1,$2,'worker','Mario','active','{"qualification":"saldatura","phone":"555-123"}','[]'),
    ($3,$2,'article','Furgone','active','{"category":"vehicles","plate":"AB123CD"}','[]')`, [worker, org, vehicle]);
  await db.query(`insert into imprelio_private.regional_catalogs (id,organization_id,region_code,edition,title,decision,source_url,
    workbook_url,valid_from,valid_to,sha256,published_at,reuse_reference) values
    ($1,$2,'11','2026','Prezzario Marche','DGR di prova','https://www.regione.marche.it/','https://www.regione.marche.it/',
    '2000-01-01','2099-12-31',repeat('c',64),now(),'Uso di prova')`, [edition, org]);
  const code = '01.02.001*.001';
  await db.query(`insert into imprelio_private.regional_catalog_entries (catalog_id,source_row,code,description,unit,price_cents)
    values ($1,2,$2,'Montaggio ponteggio','m²',10850)`, [edition, code]);
  await db.query('insert into imprelio_private.regional_pricing_beta (organization_id) values ($1),($2)', [org, otherOrg]);
  await db.exec('grant select,insert on storage.objects to authenticated');
  const signIn = async user => {
    await db.exec('reset role');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    await db.exec('set role authenticated');
  };
  const serviceSession = async () => {
    await db.exec('reset role');
    await db.exec("select set_config('request.jwt.claim.sub','',false)");
    await db.exec('set role service_role');
  };
  const value = (sql, args) => db.query(sql, args).then(result => result.rows[0].value);
  const prepare = (organization = org, worksite = site) => value(
    "select public.imprelio_prepare_estimate_pdf($1,$2,$3,'Computo.pdf',200) value", [organization, worksite, pdf]);
  const finish = () => value('select public.imprelio_finish_estimate_pdf($1,$2) value', [org, pdf]);
  const search = (organization = org) => value("select public.imprelio_regional_catalog_search($1,'11',$2,'ponteggio') value", [organization, edition]);
  const lookup = (organization = org) => value('select public.imprelio_regional_catalog_lookup($1,$2,$3) value', [organization, edition, [code]]);
  const manage = (payload, company = org) => db.query('select public.imprelio_manage_membership($1,$2)', [company, payload]);

  await t.test('Contabilità completa PDF, ricerca, codice regionale e preventivo nella propria azienda', async () => {
    await signIn(accounting);
    assert.equal((await prepare()).uploaded_at, null);
    assert.equal(await finish(), null);
    const path = `${org}/${pdf}.pdf`;
    await db.query("insert into storage.objects (bucket_id,name,metadata) values ('estimate-source-pdfs',$1,$2)",
      [path, { size: 200, mimetype: 'application/pdf' }]);
    assert.ok((await finish()).uploaded_at);
    assert.deepEqual((await db.query('select name from storage.objects where name=$1', [path])).rows, [{ name: path }]);
    assert.equal((await search()).entries[0].price_cents, 10850);
    assert.equal((await lookup()).entries[0].code, code);
    const manifest = await value('select public.imprelio_offline_regional_manifest($1) value', [org]);
    assert.equal(manifest[0].id, edition);
    const block = await value('select public.imprelio_offline_regional_block($1,$2,$3) value', [org, edition, manifest[0].version]);
    assert.equal(block.rows[0].code, code);
    const lines = [{ reference: '1', code, title: 'Ponteggio', description: '', page: 1,
      unit: 'm²', quantity: '10', price: '108.50', sourcePrice: '', sourceTotal: '',
      regionalReference: { region_code: '11', edition_id: edition, edition: '2026', code, price: '108.50',
        source_url: 'https://www.regione.marche.it/' } }];
    await db.query(`insert into public.estimate_quotes (organization_id,id,site_id,title,source_name,lines,region_code,regional_catalog_id)
      values ($1,$2,$3,'Preventivo','Computo.pdf',$4,'11',$5)`, [org, randomUUID(), site, JSON.stringify(lines), edition]);
    await assert.rejects(prepare(otherOrg, otherSite), { code: '42501' });
    await assert.rejects(search(otherOrg), { code: '42501' });
    await assert.rejects(db.query('select public.imprelio_regional_catalog_settings($1)', [org]), { code: '42501' });
    await signIn(foreman);
    await assert.rejects(finish(), { code: '42501' });
    await assert.rejects(search(), { code: '42501' });
    await assert.rejects(lookup(), { code: '42501' });
    await signIn(admin);
    await assert.rejects(lookup(otherOrg), { code: 'P0002' });
  });

  await t.test('Ripristinare un documento, un cantiere o un ruolo non riattiva le condivisioni revocate', async () => {
    await db.exec('reset role');
    await db.query(`insert into public.document_imports (organization_id,id,kind,file_name,mime_type,size_bytes,site_id,created_by,uploaded_at,extraction)
      values ($1,$2,'invoice','Fattura.jpg','image/jpeg',100,$3,$4,now(),$5)`, [org,intake,site,accounting,
      { kind: 'invoice', status: 'extracted', fields: { title: 'Fattura', number: '1', date: '2026-11-01',
        issuer: 'Impresa', recipient: 'Cliente', total: '4.00', currency: 'EUR', text: 'Fattura' } }]);
    const share = (source, id, key) => value('select public.imprelio_create_simple_document_share($1,$2,$3,$4) value', [org, source, id, key]);
    const resolve = key => value('select public.imprelio_resolve_advanced_document_share($1) value', [key]);
    const trash = (kind, id, operation) => db.query('select public.imprelio_trash_write($1,$2,$3,$4)', [org, kind, id, operation]);
    const pdfKey = digest(), intakeKey = digest(), roleKey = digest(), explicitKey = digest();
    await signIn(accounting);
    await share('estimate-pdf', pdf, pdfKey);
    await share('intake', intake, intakeKey);
    await serviceSession();
    assert.equal((await resolve(pdfKey)).document_id, pdf);
    assert.equal((await resolve(intakeKey)).document_id, intake);
    await signIn(accounting);
    await trash('estimate_pdf', pdf, 'delete');
    await serviceSession();
    assert.equal(await resolve(pdfKey), null);
    await signIn(accounting);
    await trash('estimate_pdf', pdf, 'restore');
    await signIn(admin);
    await trash('site', site, 'delete');
    await serviceSession();
    assert.equal(await resolve(intakeKey), null);
    await signIn(admin);
    await trash('site', site, 'restore');
    await serviceSession();
    assert.equal(await resolve(pdfKey), null);
    assert.equal(await resolve(intakeKey), null);
    await signIn(accounting);
    const explicit = await share('intake', intake, explicitKey);
    await share('estimate-pdf', pdf, roleKey);
    await value('select public.imprelio_revoke_advanced_document_share($1,$2) value', [org, explicit.id]);
    await signIn(admin);
    await manage({ action: 'memberRole', id: accounting, role: 'warehouse' });
    await serviceSession();
    assert.equal(await resolve(roleKey), null);
    await signIn(admin);
    await manage({ action: 'memberRole', id: accounting, role: 'accounting' });
    await serviceSession();
    assert.equal(await resolve(explicitKey), null);
    assert.equal(await resolve(roleKey), null);
  });

  await t.test('Scadenza, rinnovo e annullamento isolano gli inviti per azienda', async () => {
    await db.exec('reset role');
    await db.query(`insert into public.invitations (organization_id,email,created_at)
      values ($1,'invito@example.test',now() - interval '8 days')`, [org]);
    const claim = () => db.exec('select public.claim_imprelio_invitations()');
    const membership = () => db.query('select organization_id,role from public.organization_members where user_id=$1', [receiver]);
    const cancel = company => db.query('select public.imprelio_cancel_invitation($1,$2)', [company, 'invito@example.test']);
    await signIn(receiver);
    await claim();
    assert.deepEqual((await membership()).rows, []);
    await signIn(foreman);
    await assert.rejects(cancel(org), { code: '42501' });
    await signIn(admin);
    await manage({ action: 'invite', email: 'invito@example.test', role: 'warehouse' }, org);
    await manage({ action: 'invite', email: 'invito@example.test', role: 'accounting' }, otherOrg);
    const { rows } = await db.query("select organization_id,expires_at > now() live from public.invitations where email='invito@example.test'");
    assert.equal(rows.length, 2);
    assert.ok(rows.every(invitation => invitation.live));
    await cancel(otherOrg);
    await signIn(receiver);
    await claim();
    assert.deepEqual((await membership()).rows, [{ organization_id: org, role: 'warehouse' }]);
    await claim();
    assert.deepEqual((await membership()).rows, [{ organization_id: org, role: 'warehouse' }]);
  });

  await t.test('Il capocantiere vede opzioni operative essenziali senza targa o dati del personale', async () => {
    await signIn(foreman);
    const subjects = (company, worksite) => db.query('select title,fields from public.imprelio_assignment_subjects($1,$2)', [company, worksite]);
    assert.deepEqual((await subjects(org, site)).rows, [{ title: 'Mario', fields: {} }]);
    assert.deepEqual((await subjects(org, otherSite)).rows, []);
    const grid = await value("select public.imprelio_programme_week_v3($1,'2026-11-30',$2) value", [org, site]);
    assert.equal(grid.assignees[0].title, 'Mario');
    assert.equal(grid.vehicles[0].title, 'Furgone');
    assert.equal(grid.vehicles[0].fields.plate, undefined);
    assert.equal(grid.assignees[0].detail, '');
  });
});
