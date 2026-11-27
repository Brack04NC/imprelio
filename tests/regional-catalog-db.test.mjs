import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { marcheCatalogSource, regionalCatalogLookupInput, regionalCatalogSearchSchema, regionalPriceDecimal } from '../lib/regional-pricing.ts';

test('Il prezzario verifica l’abilitazione aziendale, le edizioni pubblicate e la provenienza dei prezzi salvati', async t => {
  const db = await openReferenceSchema('202611180026');
  t.after(() => db.close());
  const [org, disabled, foreign, actor, client, site, edition, draft, quote, legacy] = Array.from({ length: 10 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Attiva'),($2,'Non abilitata'),($3,'Riservata')", [org, disabled, foreign]);
  await db.query("insert into auth.users values ($1,'operatore@example.test',now())", [actor]);
  await db.query(`insert into public.organization_members values
    ($1,$3,'operatore@example.test','coordinator',true), ($2,$3,'operatore@example.test','admin',true)`, [org, disabled, actor]);
  await db.query('insert into imprelio_private.regional_pricing_beta (organization_id) values ($1),($2)', [org, foreign]);
  await db.query(`insert into imprelio_private.regional_catalogs
    (id,region_code,edition,title,decision,source_url,workbook_url,valid_from,valid_to,sha256) values
    ($1,'11','2026','Prezzario Marche 2026','Delibera di prova',$3,$3,'2000-01-01','9999-12-31',repeat('a',64)),
    ($2,'11','2027','Prezzario Marche 2027','Delibera di prova',$3,$3,'2000-01-01','9999-12-31',repeat('b',64))`, [edition, draft, marcheCatalogSource]);
  await assert.rejects(db.query('update imprelio_private.regional_catalogs set published_at = now() where id = $1', [draft]), { code: '23514' });
  await db.query("update imprelio_private.regional_catalogs set published_at = now(), reuse_reference = 'Autorizzazione di prova' where id = $1", [edition]);
  await db.query(`insert into imprelio_private.regional_catalog_entries (catalog_id,source_row,code,description,unit,price_cents) values
    ($1,4,'01.02.001*.001','Montaggio ponteggio','m²',10850),
    ($1,5,'01.02.001*.002','Noleggio ponteggio a mese aggiuntivo','m²xmese',2100),
    ($1,6,'04.03 bis.01.001','Voce stradale','m',4200),
    ($2,4,'01.02.001*.001','Voce in attesa di pubblicazione','m²',950)`, [edition, draft]);

  async function signIn() {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  }
  await signIn();
  const search = async (tenant = org, region = '11', editionId = null, query = '') => regionalCatalogSearchSchema.parse((await db.query(
    'select public.imprelio_regional_catalog_search($1,$2,$3,$4) as result', [tenant, region, editionId, query])).rows[0].result);
  const lookup = async (tenant, editionId, codes) => (await db.query(
    'select public.imprelio_regional_catalog_lookup($1,$2,$3) as result', [tenant, editionId, codes])).rows[0].result.entries;
  await assert.rejects(search(foreign), { code: '42501' });
  await assert.rejects(lookup(disabled, edition, ['01.02.001*.001']), { code: '42501' });
  await assert.rejects(lookup(org, draft, ['01.02.001*.001']), { code: 'P0002' });
  await assert.rejects(lookup(org, edition, Array(351).fill('01.02.001*.001')), { code: '22023' });
  await assert.rejects(db.query('select * from imprelio_private.regional_catalog_entries'), { code: '42501' });
  await assert.rejects(db.query('insert into imprelio_private.regional_pricing_beta (organization_id) values ($1)', [disabled]), { code: '42501' });
  assert.deepEqual(await search(disabled), { enabled: false, catalogs: [], catalog: null, entries: [] });
  assert.deepEqual(await search(org, '10'), { enabled: true, catalogs: [], catalog: null, entries: [] });
  assert.equal((await search()).catalog.id, edition);
  assert.deepEqual((await search(org, '11', draft, 'ponteggio')).entries, []);
  assert.deepEqual((await search(org, '11', edition, 'ponteggio')).entries.map(entry => entry.code), ['01.02.001*.001', '01.02.001*.002']);
  assert.equal((await search(org, '11', edition, ' 01.02.001*.002 ')).entries[0].price_cents, 2100);
  const normalized = regionalCatalogLookupInput.parse({ catalog_id: edition, codes: ['01.02.001* .001', '01.02.001*.001'] });
  const [match, ...duplicates] = await lookup(org, edition, normalized.codes);
  assert.deepEqual(duplicates, []);
  assert.equal(match.code, '01.02.001*.001');
  assert.equal(regionalPriceDecimal(match.price_cents), '108.50');
  assert.deepEqual(await lookup(org, edition, ['01.02.001.001']), []);
  const [bis] = await lookup(org, edition, ['04.03BIS.01.001']);
  assert.equal(bis.code, '04.03 bis.01.001');

  const sitePayload = { action: 'site', id: site, name: 'Cantiere di prova', city: 'Ancona', address: '', manager: '', status: 'active', client_id: client };
  const siteSave = payload => db.query('select public.imprelio_write($1,$2)', [org, JSON.stringify(payload)]);
  await db.query('select public.imprelio_client_write($1,$2)', [org, JSON.stringify({ id: client, name: 'Cliente di prova' })]);
  await siteSave({ ...sitePayload, region_code: '11' });
  await siteSave({ ...sitePayload, name: 'Cantiere rinominato' });
  assert.equal((await db.query('select region_code from public.sites where id = $1', [site])).rows[0].region_code, '11');
  await assert.rejects(siteSave({ ...sitePayload, region_code: '21' }), { code: '22023' });
  await siteSave({ ...sitePayload, region_code: null });
  assert.equal((await db.query('select region_code from public.sites where id = $1', [site])).rows[0].region_code, null);

  const price = regionalPriceDecimal(match.price_cents);
  const line = { reference: '1', code: match.code, title: 'Ponteggio', description: '', page: 1,
    unit: 'm²', quantity: '10', price, sourcePrice: '', sourceTotal: '' };
  const regionalReference = { region_code: '11', edition_id: edition, edition: '2026', code: match.code, price, source_url: marcheCatalogSource };
  await db.query(`insert into public.estimate_quotes (organization_id,id,site_id,title,source_name,lines)
    values ($1,$2,$3,'Storico','Computo.pdf',$4)`, [org, legacy, site, JSON.stringify([line])]);
  const quoteSave = (rows, catalogId = edition, region = '11') => db.query(`insert into public.estimate_quotes
    (organization_id,id,site_id,title,source_name,lines,region_code,regional_catalog_id) values ($1,$2,$3,'Beta','Computo.pdf',$4,$5,$6)`,
  [org, quote, site, JSON.stringify(rows), region, catalogId]);
  await assert.rejects(quoteSave([{ ...line, regionalReference }], draft), { code: '22023' });
  await assert.rejects(quoteSave([{ ...line, regionalReference }], edition, '10'), { code: '22023' });
  await assert.rejects(quoteSave([{ ...line, price: '108.51', regionalReference }]), { code: '22023' });
  await assert.rejects(quoteSave([{ ...line, price: '99', regionalReference: { ...regionalReference, price: '99' } }]), { code: '22023' });
  await assert.rejects(quoteSave([{ ...line, regionalReference: { ...regionalReference, source_url: 'https://example.test/' } }]), { code: '22023' });
  const applied = [{ ...line, regionalReference }, { ...line, code: bis.code, unit: bis.unit, price: '42.00', regionalReference: {
    ...regionalReference, code: bis.code, price: '42.00',
  } }];
  await quoteSave(applied);
  await db.query("update public.estimate_quotes set title = 'Beta rinominato' where id = $1", [quote]);
  await db.query("select public.imprelio_trash_write($1,'quote',$2,'delete')", [org, quote]);
  await db.exec('reset role');
  await db.query('delete from imprelio_private.regional_pricing_beta where organization_id = $1', [org]);
  await signIn();
  assert.equal((await search()).enabled, false);
  await assert.rejects(db.query(`insert into public.estimate_quotes
    (organization_id,id,site_id,title,source_name,lines,region_code,regional_catalog_id)
    values ($1,$2,$3,'Nuovo','Computo.pdf',$4,'11',$5)`, [org, randomUUID(), site, JSON.stringify(applied), edition]), { code: '42501' });
  await db.query("select public.imprelio_trash_write($1,'quote',$2,'restore')", [org, quote]);
  await db.query(`insert into public.estimate_quotes (organization_id,id,site_id,title,source_name,lines,region_code,regional_catalog_id)
    values ($1,$2,$3,'Beta aggiornato','Computo.pdf',$4,'11',$5)
    on conflict (organization_id,id) do update set title = excluded.title, lines = excluded.lines`,
  [org, quote, site, JSON.stringify(applied), edition]);
  await assert.rejects(db.query('update public.estimate_quotes set lines = $2 where id = $1',
    [quote, JSON.stringify([...applied, applied[0]])]), { code: '42501' });
  const stored = (await db.query('select region_code,regional_catalog_id,lines from public.estimate_quotes where id = $1', [quote])).rows[0];
  assert.deepEqual(stored, { region_code: '11', regional_catalog_id: edition, lines: applied });
  await db.exec('set role anon');
  await assert.rejects(search(), { code: '42501' });
});
