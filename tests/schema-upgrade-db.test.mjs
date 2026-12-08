import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema, referenceMigrations } from '../scripts/schema-di-riferimento.mjs';

const file = name => readFile(new URL(`../supabase/${name}`, import.meta.url), 'utf8');
const id = name => name.split('_', 1)[0];
const organization = '8c6cd1ef-8dd3-4bef-84dd-65aa16d37ea0';

test('Il pacchetto rileva le versioni precedenti, aggiorna fino all’ultima e può essere ripetuto', async t => {
  const migrations = (await referenceMigrations()).filter(name => id(name) >= '202611180011');
  const target = id(migrations.at(-1));
  const [verify, upgrade] = await Promise.all([file('verifica-schema.sql'), file('aggiorna-schema.sql')]);
  const db = await openReferenceSchema('202611180010');
  t.after(() => db.close());
  await db.query('insert into public.organizations(id, name) values ($1, $2)', [organization, 'Azienda collaudo']);

  for (const [index, migration] of migrations.entries()) {
    await db.exec(await file(`migrations/${migration}`));
    const version = id(migration);
    const expectedMigrations = migrations.slice(index + 1);
    const [before] = (await db.query(verify)).rows;
    assert.equal(before.migrazione_rilevata, version);
    assert.equal(before.esito, version === target ? 'OK' : 'AGGIORNAMENTO_DISPONIBILE');
    assert.deepEqual(before.migrazioni_da_applicare, expectedMigrations);

    if (!['202611180011', '202611180012', '202611180015', '202611180020', '202611180035', '202611180049', '202611180074', '202611180080', id(migrations.at(-2)), target].includes(version)) continue;
    await db.exec('begin');
    const result = (await db.exec(upgrade)).at(-1).rows[0];
    assert.deepEqual(result, { esito: 'OK', migrazione_rilevata: target, migrazione_attesa: target, controlli: before.controlli });
    const [record] = (await db.query('select name from public.organizations where id = $1', [organization])).rows;
    assert.equal(record.name, 'Azienda collaudo');
    await db.exec('rollback');
  }
});

test('Il pacchetto annulla le migrazioni già iniziate se un passaggio fallisce e rifiuta schemi misti', async t => {
  const db = await openReferenceSchema('202611180020');
  t.after(() => db.close());
  const [verify, upgrade] = await Promise.all([file('verifica-schema.sql'), file('aggiorna-schema.sql')]);
  const marker = "if partenza < '202611180022' then";
  assert.ok(upgrade.includes(marker));
  const broken = upgrade.replace(marker, marker + "\n    raise exception 'Errore simulato';");
  await assert.rejects(db.exec(broken), /Errore simulato/);
  assert.equal((await db.query(verify)).rows[0].migrazione_rilevata, '202611180020');
  assert.equal((await db.query("select to_regclass('public.site_staff_assignments') as tabella")).rows[0].tabella, null);

  await db.exec('alter table public.sites add column colonna_di_prova text');
  const [unknown] = (await db.query(verify)).rows;
  assert.equal(unknown.esito, 'SCHEMA_DA_VERIFICARE');
  assert.equal(unknown.migrazione_rilevata, null);
  assert.ok(unknown.differenze.some(item => item.oggetto === 'public.sites.colonna_di_prova'));
  await assert.rejects(db.exec(upgrade), /Schema Imprelio non riconosciuto/);
  assert.equal((await db.query("select to_regclass('public.company_settings') as tabella")).rows[0].tabella, null);
});
