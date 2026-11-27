import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { marcheCatalogSha256 } from '../lib/regional-catalog-import.ts';
import { regionalCatalogSettingsSchema } from '../lib/regional-catalog-settings.ts';
import { marcheCatalogSource, regionalCatalogSearchSchema } from '../lib/regional-pricing.ts';

test('Fonti ed edizioni dei prezzari rimangono private e gli aggiornamenti preservano le edizioni precedenti', async t => {
  const db = await openReferenceSchema('202611180028');
  t.after(() => db.close());
  const [org, otherOrg, admin, otherAdmin, coordinator, globalId, site, otherSite, client, otherClient] = Array.from({ length: 10 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'a@example.test',now()),($2,'b@example.test',now()),($3,'c@example.test',now())", [admin, otherAdmin, coordinator]);
  await db.query(`insert into public.organization_members values
    ($1,$3,'a@example.test','admin',true),($2,$4,'b@example.test','admin',true),($1,$5,'c@example.test','coordinator',true)`,
  [org, otherOrg, admin, otherAdmin, coordinator]);
  await db.query("insert into imprelio_private.regional_pricing_beta (organization_id) values ($1)", [otherOrg]);
  await db.query("insert into public.clients (id,organization_id,name) values ($1,$2,'Cliente di prova'),($3,$4,'Altro cliente')",
    [client, org, otherClient, otherOrg]);
  await db.query(`insert into public.sites (id,organization_id,name,city,status,region_code,client_id) values
    ($1,$2,'Cantiere di prova','Milano','active','03',$5),($3,$4,'Altro cantiere','Bergamo','active','03',$6)`,
  [site, org, otherSite, otherOrg, client, otherClient]);
  await db.query(`insert into imprelio_private.regional_catalogs
    (id,region_code,edition,title,decision,source_url,workbook_url,valid_from,valid_to,sha256,published_at,reuse_reference)
    values ($1,'11','2026','Marche condiviso','DGR di prova',$2,$2,'2000-01-01','2099-12-31',repeat('f',64),now(),'Uso di prova')`, [globalId, marcheCatalogSource]);
  await db.query(`insert into imprelio_private.regional_catalog_entries (catalog_id,source_row,code,description,unit,price_cents)
    values ($1,2,'01.01.001','Voce condivisa','m²',1000)`, [globalId]);

  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  const state = async company => regionalCatalogSettingsSchema.parse((await db.query(
    'select public.imprelio_regional_catalog_settings($1) as result', [company])).rows[0].result);
  const setSource = (company, code, url) => db.query('select public.imprelio_regional_source_set($1,$2,$3)', [company, code, url]);
  const checkMarche = async (company, hash) => (await db.query('select public.imprelio_regional_marche_check($1,$2) as result', [company, hash])).rows[0].result;
  const runImport = async (company, data) => (await db.query('select public.imprelio_regional_catalog_import($1,$2) as result',
    [company, JSON.stringify(data)])).rows[0].result;
  const search = async (company, region, editionId = null, query = '') => regionalCatalogSearchSchema.parse((await db.query(
    'select public.imprelio_regional_catalog_search($1,$2,$3,$4) as result', [company, region, editionId, query])).rows[0].result);
  const lookup = async (company, id, code) => (await db.query('select public.imprelio_regional_catalog_lookup($1,$2,$3) as result',
    [company, id, [code]])).rows[0].result.entries;
  const backup = async (company, dataset) => (await db.query('select * from public.imprelio_backup_regional_rows($1,$2) order by key', [company, dataset])).rows;
  const source = 'https://www.regione.lombardia.it/';
  const entries = [{ source_row: 2, code: '01.02.003*.001', description: 'Montaggio ponteggio', unit: 'm²', price_cents: 8765 }];
  const input = { region_code: '03', edition: '2026', title: 'Lombardia 2026 di prova', valid_from: '2000-01-01', valid_to: '2099-12-31',
    reuse_reference: 'Autorizzazione di prova', format: 'csv', sha256: 'a'.repeat(64), entries };

  await signIn(admin);
  assert.equal((await state(org)).enabled, false);
  assert.deepEqual((await state(org)).catalogs.map(catalog => catalog.id), [globalId]);
  await assert.rejects(state(otherOrg), { code: '42501' });
  await assert.rejects(setSource(otherOrg, '03', source), { code: '42501' });
  for (const invalid of ['http://www.regione.lombardia.it/', 'https://localhost/', 'https://127.0.0.1/']) {
    await assert.rejects(setSource(org, '03', invalid), { code: '22023' });
  }
  await assert.rejects(runImport(org, input), { code: 'P0002' });
  await setSource(org, '03', source);
  assert.equal((await state(org)).sources[0].source_url, source);
  assert.equal(await checkMarche(org, '0'.repeat(64)), false);
  assert.equal(await checkMarche(org, marcheCatalogSha256), true);
  assert.equal((await state(org)).sources.find(item => item.region_code === '11').last_checked_matches, true);
  await assert.rejects(runImport(org, { ...input, reuse_reference: '' }), { code: '22023' });
  await assert.rejects(runImport(org, { ...input, entries: [...entries, { ...entries[0], source_row: 3 }] }), { code: '22023' });
  await assert.rejects(runImport(org, { ...input, sha256: 'b'.repeat(64), entries: [{ ...entries[0], price_cents: -1 }] }), { code: '22023' });
  assert.deepEqual((await state(org)).catalogs.map(catalog => catalog.id), [globalId]);

  const first = await runImport(org, input);
  assert.equal(first.imported, true);
  assert.deepEqual(await runImport(org, input), { id: first.id, imported: false });
  const updated = await runImport(org, { ...input, sha256: 'b'.repeat(64), entries: [{ ...entries[0], price_cents: 9910 }] });
  assert.equal(updated.imported, true);
  assert.notEqual(updated.id, first.id);
  assert.equal((await state(org)).enabled, true);
  assert.equal((await search(org, '03')).catalog.id, updated.id);
  assert.equal((await search(org, '03', first.id, 'ponteggio')).entries[0].price_cents, 8765);
  assert.equal((await lookup(org, updated.id, entries[0].code))[0].price_cents, 9910);
  assert.deepEqual(new Set((await backup(org, 'regional_catalogs')).map(row => row.key)), new Set([first.id, updated.id]));
  assert.equal((await backup(org, 'regional_catalog_entries')).length, 2);
  assert.equal((await backup(org, 'regional_catalog_sources')).length, 2);
  await assert.rejects(backup(org, 'auth.users'), { code: '22023' });

  const lines = JSON.stringify([{ reference: '1', code: entries[0].code, title: 'Ponteggio', description: '', page: 1,
    unit: 'm²', quantity: '10', price: '87.65', sourcePrice: '', sourceTotal: '',
    regionalReference: { region_code: '03', edition_id: first.id, edition: '2026', code: entries[0].code, price: '87.65', source_url: source },
  }]);
  const saveQuote = (company, selectedSite) => db.query(`insert into public.estimate_quotes
    (organization_id,id,site_id,title,source_name,lines,region_code,regional_catalog_id)
    values ($1,$2,$3,'Preventivo di prova','Computo.pdf',$4,'03',$5)`, [company, randomUUID(), selectedSite, lines, first.id]);
  await saveQuote(org, site);

  await signIn(coordinator);
  assert.equal((await search(org, '03', first.id)).catalog.id, first.id);
  await assert.rejects(state(org), { code: '42501' });
  await assert.rejects(runImport(org, input), { code: '42501' });
  await assert.rejects(backup(org, 'regional_catalog_entries'), { code: '42501' });

  await signIn(otherAdmin);
  assert.equal((await search(otherOrg, '03', first.id, 'ponteggio')).catalog, null);
  assert.deepEqual((await search(otherOrg, '03')).catalogs, []);
  assert.equal((await search(otherOrg, '11')).catalog.id, globalId);
  await assert.rejects(lookup(otherOrg, first.id, entries[0].code), { code: 'P0002' });
  await assert.rejects(saveQuote(otherOrg, otherSite), { code: '22023' });
  assert.deepEqual(await backup(otherOrg, 'regional_catalog_entries'), []);
});
