import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Il prezzario offline verifica appartenenza e abilitazione, con pagine isolate per azienda', async t => {
  const db = await openReferenceSchema('202611180042');
  t.after(() => db.close());
  const [org, otherOrg, user, otherUser, ownEdition, sharedEdition, otherEdition, unpublished] = Array.from({ length: 8 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'a@example.test',now()),($2,'b@example.test',now())", [user, otherUser]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$3,'a@example.test','coordinator',true),($2,$4,'b@example.test','admin',true)`, [org, otherOrg, user, otherUser]);
  await db.query('insert into imprelio_private.regional_pricing_beta (organization_id) values ($1)', [org]);

  const editions = [
    { id: ownEdition, owner: org, label: 'Solo prima', published: true },
    { id: sharedEdition, owner: null, label: 'Condiviso', published: true },
    { id: otherEdition, owner: otherOrg, label: 'Solo seconda', published: true },
    { id: unpublished, owner: org, label: 'Non pubblicato', published: false },
  ];
  for (const [index, { id, owner, label, published }] of editions.entries()) {
    await db.query(`insert into imprelio_private.regional_catalogs
      (id,organization_id,region_code,edition,title,decision,source_url,workbook_url,valid_from,valid_to,sha256,published_at,reuse_reference)
      values ($1,$2,'11','2026',$3,'DGR di prova','https://example.test/source','https://example.test/file',
        '2026-01-01','2026-12-31',repeat($4::text,64),case when $5 then now() else null end,case when $5 then 'Uso' else null end)`,
    [id, owner, label, String(index), published]);
    await db.query(`insert into imprelio_private.regional_catalog_entries (catalog_id,source_row,code,description,unit,price_cents)
      select $1, source_row, '01.01.' || source_row, 'Voce di prova', 'm²', 100
      from generate_series(2, 32) as source_row`, [id]);
  }

  const revision = async company => (await db.query('select public.imprelio_offline_regional_revision($1) as revision', [company])).rows[0].revision;
  const entries = async (company, cursor = null) =>
    (await db.query('select * from public.imprelio_offline_regional_entries($1,$2)', [company, cursor])).rows;
  const catalogs = async company => (await db.query('select * from public.imprelio_offline_regional_catalogs($1)', [company])).rows;
  const signIn = async actor => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  };

  await db.exec('set role anon');
  await assert.rejects(entries(org), { code: '42501' });
  await signIn(user);
  const enabled = await revision(org);
  assert.match(enabled, /^[0-9a-f]{32}$/);
  assert.deepEqual(new Set((await catalogs(org)).map(row => row.id)), new Set([ownEdition, sharedEdition]));
  const first = await entries(org);
  const second = await entries(org, first.at(-1).id);
  assert.equal(first.length, 50);
  assert.equal(second.length, 12);
  assert.equal(new Set([...first, ...second].map(row => row.id)).size, 62);
  assert.deepEqual(new Set([...first, ...second].map(row => row.catalog_id)), new Set([ownEdition, sharedEdition]));
  await assert.rejects(entries(otherOrg), { code: '42501' });
  const manifest = async company => (await db.query(
    'select public.imprelio_offline_regional_manifest($1) as editions', [company])).rows[0].editions;
  const page = async (id, version, cursor = null) => (await db.query(
    'select public.imprelio_offline_regional_block($1,$2,$3,$4) as page', [org, id, version, cursor])).rows[0].page;
  const visible = await manifest(org);
  assert.deepEqual(new Set(visible.map(edition => edition.id)), new Set([ownEdition, sharedEdition]));
  const ownVersion = visible.find(edition => edition.id === ownEdition).version;
  assert.equal((await page(ownEdition, ownVersion)).rows.length, 31);
  await assert.rejects(page(ownEdition, 'wrong'), { code: '42501' });
  await assert.rejects(page(otherEdition, ownVersion), { code: '42501' });
  await db.exec('reset role');
  await db.query(`insert into imprelio_private.regional_catalog_entries (catalog_id,source_row,code,description,unit,price_cents)
    select $1, i, '02.' || i, repeat('Voce è ',160), 'm²', 100 from generate_series(33, 1532) as i`, [ownEdition]);
  await signIn(user);
  let cursor = null, count = 0, requests = 0;
  const rowIds = new Set();
  do {
    const block = await page(ownEdition, ownVersion, cursor);
    assert.ok(Buffer.byteLength(JSON.stringify(block)) <= 512 * 1024);
    for (const row of block.rows) rowIds.add(row.id);
    count += block.rows.length;
    requests++;
    cursor = block.nextCursor;
  } while (cursor !== null);
  assert.equal(count, 1531);
  assert.equal(rowIds.size, count);
  assert.ok(requests <= 6); // Legacy RPC needs 31 requests on this sample.
  await signIn(otherUser);
  assert.equal(await manifest(otherOrg), null);
  assert.equal(await revision(otherOrg), 'disabled');
  assert.deepEqual(await entries(otherOrg), []);
  await assert.rejects(catalogs(org), { code: '42501' });

  await db.exec('reset role');
  await db.query("update imprelio_private.regional_catalogs set published_at = null, reuse_reference = null where id = $1", [ownEdition]);
  await signIn(user);
  await assert.rejects(page(ownEdition, ownVersion), { code: '42501' });
  assert.notEqual(await revision(org), enabled);
  assert.deepEqual(new Set((await entries(org)).map(row => row.catalog_id)), new Set([sharedEdition]));
});
