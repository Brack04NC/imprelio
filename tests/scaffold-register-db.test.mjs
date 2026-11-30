import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { scaffoldRecordSchema } from '../lib/site-scaffolds.ts';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Il registro ponteggi conserva le proroghe, ripristina le schede e isola cantieri e aziende', async t => {
  const db = await openReferenceSchema('202611180052');
  t.after(() => db.close());
  const [org, otherOrg, worker, colleague, inactive, client, otherClient, site, secondSite, foreignSite, record, independentRecord] =
    Array.from({ length: 12 }, randomUUID);

  await db.query("insert into public.organizations values ($1,'Imprelio prova'),($2,'Azienda distinta')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'staff@example.test',now()),($2,'altro@example.test',now()),($3,'inattivo@example.test',now())",
    [worker, colleague, inactive]);
  await db.query(`insert into public.organization_members (organization_id, user_id, email, role, active) values
    ($1,$3,'staff@example.test','coordinator',true),
    ($2,$4,'altro@example.test','admin',true),
    ($1,$5,'inattivo@example.test','admin',false)`, [org, otherOrg, worker, colleague, inactive]);
  await db.query("insert into public.clients (id,organization_id,name) values ($1,$3,'Cliente Roma'),($2,$4,'Cliente Milano')",
    [client, otherClient, org, otherOrg]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$3,$6,'Palazzo Manzoni','Roma','active'),
    ($1,$4,$6,'Palazzo Verdi','Roma','active'),
    ($2,$5,$7,'Palazzo Rossi','Milano','active')`, [org, otherOrg, site, secondSite, foreignSite, client, otherClient]);
  await db.exec('set role authenticated');

  const signIn = user => db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  const write = (payload, siteId = site, organization = org) =>
    db.query('select public.imprelio_scaffold_write($1, $2, $3) as record', [organization, siteId, JSON.stringify(payload)])
      .then(({ rows }) => rows[0].record);
  const list = () => db.query('select id from public.site_scaffold_records order by id').then(({ rows }) => rows.map(row => row.id));
  const moveSite = action => db.query("select public.imprelio_trash_write($1,'site',$2,$3)", [org, site, action]);
  const changes = (action, current, more = {}) => ({ action, id: current.id, expected_updated_at: current.updated_at, ...more });
  const original = {
    action: 'save', id: record, expected_updated_at: null, label: ' Facciata su strada ',
    area_hundredths: 190000, planned_mount_on: '2026-01-03', mounted_on: '2026-01-04', dismantled_on: null,
    rental_start_on: '2026-01-04', rental_end_on: '2026-02-04', monthly_rate_cents: 1200, notes: ' Rete antipolvere ',
  };

  await signIn(worker);
  await assert.rejects(write(original, foreignSite), { code: 'P0002' });
  await assert.rejects(write(original, foreignSite, otherOrg), { code: '42501' });
  await assert.rejects(write({ ...original, area_hundredths: 190000.5 }), { code: '22023' });
  await assert.rejects(write({ ...original, label: ' \t\n' }), { code: '22023' });
  await assert.rejects(write({ ...original, label: 'a'.repeat(161) }), { code: '22023' });
  await assert.rejects(write({ ...original, mounted_on: '2026-02-30' }), { code: '22023' });
  await assert.rejects(write({ ...original, mounted_on: '2099-01-01' }), { code: '22023' });
  await assert.rejects(write({ ...original, mounted_on: null, dismantled_on: '2026-01-09' }), { code: '22023' });
  await assert.rejects(write({ ...original, dismantled_on: '2026-01-01' }), { code: '22023' });
  await assert.rejects(write({ ...original, rental_end_on: null }), { code: '22023' });
  await assert.rejects(write({ ...original, rental_end_on: '2026-01-01' }), { code: '22023' });
  await assert.rejects(write({ ...original, rental_start_on: null, rental_end_on: null }), { code: '22023' });
  assert.deepEqual(await list(), []);

  const saved = await write(original);
  assert.equal(saved.site_id, site);
  assert.equal(saved.organization_id, org);
  assert.equal(saved.label, 'Facciata su strada');
  assert.equal(saved.notes, 'Rete antipolvere');
  assert.equal(saved.removed_at, null);
  assert.deepEqual(saved.extensions, []);
  assert.deepEqual(await write(original), saved);
  await assert.rejects(write({ ...original, label: 'Tentativo senza versione' }), { code: 'PT409' });
  await assert.rejects(write(original, secondSite), { code: 'P0002' });
  await assert.rejects(write(changes('extend', saved, { end_on: saved.rental_end_on }), secondSite), { code: 'P0002' });
  await assert.rejects(write(changes('extend', saved, { end_on: saved.rental_end_on })), { code: '22023' });
  await assert.rejects(write(changes('extend', saved, { end_on: '2026-03-08', note: 'a'.repeat(501) })), { code: '22023' });
  await assert.rejects(db.query("update public.site_scaffold_records set label = 'Aggiornamento diretto'"), { code: '42501' });
  await assert.rejects(db.query('delete from public.site_scaffold_records'), { code: '42501' });

  const extended = await write(changes('extend', saved, { end_on: '2026-03-08', note: ' Verifica con il cliente ' }));
  const { organization_id: _, ...projected } = extended;
  assert.deepEqual(scaffoldRecordSchema.parse(extended), projected);
  assert.equal(extended.rental_end_on, '2026-03-08');
  assert.equal(extended.created_at, saved.created_at);
  assert.notEqual(extended.updated_at, saved.updated_at);
  assert.deepEqual(extended.extensions, [{
    previous_end_on: '2026-02-04', end_on: '2026-03-08', note: 'Verifica con il cliente', extended_at: extended.updated_at,
  }]);

  await assert.rejects(write(changes('extend', saved, { end_on: '2026-03-30' })), { code: 'PT409' });
  const again = await write(changes('extend', extended, { end_on: '2026-04-04', note: '' }));
  assert.equal(again.extensions.length, 2);
  assert.deepEqual(again.extensions[0], extended.extensions[0]);
  assert.equal(again.extensions[1].previous_end_on, extended.rental_end_on);
  await assert.rejects(write({ ...original, expected_updated_at: again.updated_at, rental_end_on: '2026-02-09' }), { code: '22023' });
  await assert.rejects(write({ ...original, expected_updated_at: again.updated_at, rental_start_on: '2026-01-01',
    rental_end_on: again.rental_end_on }), { code: '22023' });

  const dismantled = await write({
    ...original, expected_updated_at: again.updated_at, rental_end_on: again.rental_end_on, dismantled_on: '2026-04-04',
  });
  assert.equal(dismantled.dismantled_on, '2026-04-04');
  assert.deepEqual(dismantled.extensions, again.extensions);
  await assert.rejects(write(changes('extend', dismantled, { end_on: '2026-04-16' })), { code: 'P0002' });
  await assert.rejects(write(changes('remove', again)), { code: 'PT409' });
  const removed = await write(changes('remove', dismantled));
  assert.equal(removed.removed_at, removed.updated_at);
  assert.deepEqual(await list(), [record]);
  await assert.rejects(write({ ...original, expected_updated_at: removed.updated_at }), { code: 'P0002' });
  const restored = await write(changes('restore', removed));
  assert.equal(restored.removed_at, null);
  assert.deepEqual(restored.extensions, again.extensions);

  await moveSite('delete');
  assert.deepEqual(await list(), []);
  await assert.rejects(write(changes('remove', restored)), { code: 'P0002' });
  await moveSite('restore');
  assert.deepEqual(await list(), [record]);

  await signIn(colleague);
  assert.deepEqual(await list(), []);
  await assert.rejects(write(changes('remove', restored)), { code: '42501' });
  await write({ ...original, id: independentRecord, rental_start_on: null, rental_end_on: null, monthly_rate_cents: null },
    foreignSite, otherOrg);
  assert.deepEqual(await list(), [independentRecord]);
  await signIn(inactive);
  assert.deepEqual(await list(), []);
  await assert.rejects(write(changes('remove', restored)), { code: '42501' });
  await db.exec('set role anon');
  await assert.rejects(db.query('select id from public.site_scaffold_records'), { code: '42501' });
  await assert.rejects(write(changes('remove', restored)), { code: '42501' });
});
