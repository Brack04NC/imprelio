import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema, referenceMigrations } from '../scripts/schema-di-riferimento.mjs';

test('La verifica Supabase legge le firme effettive anche senza una cronologia CLI', async t => {
  const db = await openReferenceSchema();
  t.after(() => db.close());
  const sql = await readFile(new URL('../supabase/verifica-schema.sql', import.meta.url), 'utf8');
  const check = async () => (await db.query(sql)).rows[0];
  await db.exec('begin read only');
  const clean = await check();
  assert.equal(clean.esito, 'OK');
  assert.equal(clean.migrazione_attesa, (await referenceMigrations()).at(-1).split('_', 1)[0]);
  assert.deepEqual(clean.differenze, []);
  assert.ok(clean.controlli > 200);
  await db.exec('rollback');

  const [constraint] = (await db.query(`select pg_get_constraintdef(oid, false) as definition from pg_constraint
    where conrelid = 'public.financial_accounts'::regclass and conname = 'financial_accounts_name_check'`)).rows;
  // Reparse the same expression as pg_restore does when loading the schema.
  await db.exec('begin');
  await db.exec(`alter table public.financial_accounts drop constraint financial_accounts_name_check;
    alter table public.financial_accounts add constraint financial_accounts_name_check ${constraint.definition}`);
  assert.equal((await check()).esito, 'OK');
  await db.exec(`alter table public.financial_accounts drop constraint financial_accounts_name_check;
    alter table public.financial_accounts add constraint financial_accounts_name_check
    check (length(btrim(name)) between 1 and 119 and name ~ '[^[:space:]]')`);
  const modified = await check();
  assert.equal(modified.esito, 'SCHEMA_DA_VERIFICARE');
  assert.ok(modified.differenze.some(item => item.oggetto === 'public.financial_accounts.financial_accounts_name_check'));
  await db.exec('rollback');

  await db.exec(`
    alter table imprelio_private.trashed_records disable row level security;
    alter table public.document_imports disable row level security;
    alter table public.document_imports drop constraint document_imports_organization_id_site_id_fkey;
    alter policy document_original_read_guard on storage.objects using (true);
    grant execute on function public.imprelio_finish_document(uuid, uuid, jsonb) to anon;
    drop function public.imprelio_attach_estimate_document(uuid, uuid, jsonb);
    update storage.buckets set public = true where id = 'document-originals';
    create table public.oggetto_di_altro_applicativo (id int);
    create policy unrelated_storage on storage.objects for all to authenticated using (true) with check (true);
  `);
  await db.exec('begin read only');
  const changed = await check();
  assert.equal(changed.esito, 'SCHEMA_DA_VERIFICARE');
  assert.deepEqual(changed.differenze, [
    { tipo: 'bucket', oggetto: 'document-originals', stato: 'differente' },
    { tipo: 'funzione', oggetto: 'public.imprelio_attach_estimate_document(uuid, uuid, jsonb)', stato: 'mancante' },
    { tipo: 'funzione', oggetto: 'public.imprelio_finish_document(uuid, uuid, jsonb)', stato: 'differente' },
    { tipo: 'policy', oggetto: 'storage.objects.document_original_read_guard', stato: 'differente' },
    { tipo: 'tabella', oggetto: 'imprelio_private.trashed_records', stato: 'differente' },
    { tipo: 'tabella', oggetto: 'public.document_imports', stato: 'differente' },
    { tipo: 'vincolo', oggetto: 'public.document_imports.document_imports_organization_id_site_id_fkey', stato: 'mancante' },
  ]);
  await db.exec('rollback');
});

test('La verifica riconosce le parentesi equivalenti dell’indice dei promemoria e rileva un fuso diverso', async t => {
  const db = await openReferenceSchema();
  t.after(() => db.close());
  const sql = await readFile(new URL('../supabase/verifica-schema.sql', import.meta.url), 'utf8');
  const indexName = 'public.interventions.interventions_push_reminder_at';
  const deparse = 'pg_catalog.pg_get_indexdef(i.indexrelid)';
  const remoteDefinition = `CREATE INDEX interventions_push_reminder_at ON public.interventions USING btree ((((due_date + "time") AT TIME ZONE 'Europe/Rome'::text))) WHERE ((status = 'scheduled'::text) AND ("time" IS NOT NULL))`;
  const remoteSql = sql.replace(deparse, `(case
    when i.indexrelid = 'public.interventions_push_reminder_at'::regclass then $definition$${remoteDefinition}$definition$
    else ${deparse} end)`);
  assert.notEqual(remoteSql, sql);
  const [equivalent] = (await db.query(remoteSql)).rows;
  assert.equal(equivalent.esito, 'OK');
  assert.deepEqual(equivalent.differenze, []);

  await db.exec(`
    drop index public.interventions_push_reminder_at;
    create index interventions_push_reminder_at on public.interventions
      (((due_date + time) at time zone 'Europe/Paris'))
      where status = 'scheduled' and time is not null;
  `);
  const [different] = (await db.query(sql)).rows;
  assert.equal(different.esito, 'SCHEMA_DA_VERIFICARE');
  assert.deepEqual(different.differenze, [{ tipo: 'indice', oggetto: indexName, stato: 'differente' }]);
});
