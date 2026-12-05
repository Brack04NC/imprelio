import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const source = await readFile(new URL('../supabase/verifica-promemoria-agenda.sql', import.meta.url), 'utf8');

async function runCheck(db, query = source) {
  await db.exec('begin read only');
  try { return (await db.query(query)).rows; }
  finally { await db.exec('rollback'); }
}

test('La verifica dei processi schedulati funziona prima e dopo l’attivazione senza leggere i segreti', async t => {
  const db = new PGlite();
  t.after(() => db.close());

  const absent = await runCheck(db);
  assert.deepEqual(absent.map(row => [row.job, row.esito]), [
    ['imprelio-promemoria-agenda', 'ESTENSIONI_MANCANTI'],
    ['imprelio-recupero-segnalazioni', 'ESTENSIONI_MANCANTI'],
  ]);
  assert.ok(absent.every(row => !row.vault_leggibile && !row.job_leggibili && !row.cronologia_leggibile));

  // PGlite does not ship pg_cron or pg_net. Represent the extensions with an installed extension,
  // and supply only the external metadata relations consumed by the check.
  const withExtensions = source.replace("extname = 'pg_cron'", "extname = 'plpgsql'")
    .replace("extname = 'pg_net'", "extname = 'plpgsql'");
  assert.ok((await runCheck(db, withExtensions)).every(row => row.esito === 'VAULT_NON_LEGGIBILE'));

  await db.exec(`
    create role operatore;
    create schema vault;
    create table vault.secrets(name text, secret text);
    create schema cron;
    create table cron.job(jobid bigint, jobname text, schedule text, active boolean);
    create table cron.job_run_details(jobid bigint, status text, start_time timestamptz);
    insert into vault.secrets values ('imprelio_reminders_site_url', 'valore-test-del-sito');
  `);
  assert.ok((await runCheck(db, withExtensions)).every(row => row.url_ambiente_presente && row.esito === 'VOCI_VAULT_MANCANTI'));

  await db.exec(`
    insert into vault.secrets values ('imprelio_reminders_cron_secret', 'valore-test-riservato');
    insert into cron.job values
      (1, 'imprelio-promemoria-agenda', '* * * * *', true),
      (2, 'imprelio-recupero-segnalazioni', '*/10 * * * *', true),
      (3, 'job-estraneo', '* * * * *', true);
    insert into cron.job_run_details values
      (1, 'succeeded', now() - interval '1 minute'),
      (1, 'failed', now() - interval '30 minutes'),
      (2, 'failed', now() - interval '2 minutes'),
      (3, 'failed', now());
  `);
  const [agenda, feedback] = await runCheck(db, withExtensions);
  assert.deepEqual([agenda.esito, Number(agenda.riuscite_ultimi_quindici_minuti), Number(agenda.fallite_ultimi_quindici_minuti)],
    ['ACCODAMENTO_HTTP_OSSERVATO', 1, 0]);
  assert.equal(feedback.esito, 'JOB_DA_CONFIGURARE');
  assert.doesNotMatch(JSON.stringify([agenda, feedback]), /valore-test-/);

  await db.exec("update cron.job set schedule='*/5 * * * *' where jobid=2");
  const [, feedbackFailed] = await runCheck(db, withExtensions);
  assert.equal(feedbackFailed.esito, 'CONTROLLA_CRONOLOGIA');
  assert.equal(Number(feedbackFailed.fallite_ultimi_quindici_minuti), 1);

  await db.exec('set role operatore');
  const unavailable = await runCheck(db, withExtensions);
  assert.ok(unavailable.every(row => row.esito === 'VAULT_NON_LEGGIBILE'));
});
