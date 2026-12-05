import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const migration = new URL('../supabase/migrations/202611180074_email_segnalazioni.sql', import.meta.url);
const title = 'Errore nel calendario';
const description = 'Le attività scompaiono quando cambio mese.';

test('La coda email prende solo nuove segnalazioni e coordina conferme, scadenze e tentativi', async t => {
  const db = await openReferenceSchema('202611180073');
  t.after(() => db.close());
  const [org, reporter] = Array.from({ length: 2 }, randomUUID);
  await db.query('insert into public.organizations (id,name) values ($1,$2)', [org, 'Impresa Alfa']);
  await db.query("insert into auth.users (id,email,email_confirmed_at) values ($1,'worker@example.it',now())", [reporter]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'worker@example.it','coordinator',true)`, [org, reporter]);
  const signIn = async () => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [reporter]);
  };
  const send = async (request = randomUUID()) => (await db.query(
    'select public.imprelio_submit_feedback($1,$2,$3,$4,$5) as id', [org, request, 'bug', title, description],
  )).rows[0].id;
  const claim = async id => (id === undefined
    ? await db.query('select public.imprelio_claim_feedback_email() as notices')
    : await db.query('select public.imprelio_claim_feedback_email($1) as notices', [id])
  ).rows[0].notices;
  const finish = async (id, attempt, delivered) => (await db.query(
    'select public.imprelio_finish_feedback_email($1,$2,$3) as finished', [id, attempt, delivered],
  )).rows[0].finished;

  await signIn();
  const oldRequest = randomUUID();
  const oldFeedback = await send(oldRequest);
  await db.exec('reset role');
  await db.exec(await readFile(migration, 'utf8'));
  await db.exec('set role anon');
  await assert.rejects(claim(), { code: '42501' });
  await assert.rejects(finish(oldFeedback, 1, true), { code: '42501' });
  await db.exec('set role service_role');
  await assert.rejects(db.exec('select * from imprelio_private.feedback_reports'), { code: '42501' });
  assert.deepEqual(await claim(), []);
  assert.deepEqual(await claim(oldFeedback), []);

  await signIn();
  assert.equal(await send(oldRequest), oldFeedback);
  const request = randomUUID();
  const newFeedback = await send(request);
  await assert.rejects(claim(newFeedback), { code: '42501' });
  await assert.rejects(finish(newFeedback, 1, true), { code: '42501' });
  await db.exec('set role service_role');
  assert.equal(await finish(newFeedback, 0, true), false);
  const [notice] = await claim(newFeedback);
  assert.deepEqual(notice, { id: newFeedback, kind: 'bug', title, description, created_at: notice.created_at, attempt: 1 });
  assert.deepEqual(await claim(newFeedback), []);
  assert.deepEqual(await claim(), []);
  assert.equal(await finish(newFeedback, 1, null), false);
  assert.equal(await finish(newFeedback, 1, false), true);
  assert.equal(await finish(newFeedback, 1, true), false);
  assert.deepEqual(await claim(newFeedback), []);

  await db.exec('reset role');
  const retryState = (await db.query(`select email_next_attempt_at > clock_timestamp() as pending,
    email_next_attempt_at <= clock_timestamp() + interval '1 minute' as soon,
    email_lease_until is null as released, email_sent_at is null as unsent
    from imprelio_private.feedback_reports where id=$1`, [newFeedback])).rows[0];
  assert.deepEqual(retryState, { pending: true, soon: true, released: true, unsent: true });
  await db.query('update imprelio_private.feedback_reports set email_next_attempt_at=clock_timestamp() where id=$1', [newFeedback]);
  await db.exec('set role service_role');
  assert.equal((await claim(newFeedback))[0].attempt, 2);
  assert.equal(await finish(newFeedback, 1, true), false);

  await db.exec('reset role');
  await db.query(`update imprelio_private.feedback_reports set email_next_attempt_at=clock_timestamp(),
    email_lease_until=clock_timestamp() where id=$1`, [newFeedback]);
  await db.exec('set role service_role');
  assert.equal(await finish(newFeedback, 2, true), false);
  assert.equal((await claim(newFeedback))[0].attempt, 3);
  assert.equal(await finish(newFeedback, 2, false), false);
  assert.equal(await finish(newFeedback, 3, true), true);
  assert.equal(await finish(newFeedback, 3, false), false);
  assert.deepEqual(await claim(newFeedback), []);
  await signIn();
  assert.equal(await send(request), newFeedback);
  await db.exec('set role service_role');
  assert.deepEqual(await claim(), []);

  await db.exec('reset role');
  const entries = (await db.query(`insert into imprelio_private.feedback_reports
    (organization_id,reporter_id,request_id,kind,title,description,email_next_attempt_at,email_attempts)
    select $1,$2,gen_random_uuid(),'suggestion','Idee per il programma','Segnalazione di prova',
      now() - make_interval(mins => step), 20
    from generate_series(1,11) step returning id, email_next_attempt_at`, [org, reporter])).rows;
  entries.sort((a, b) => a.email_next_attempt_at - b.email_next_attempt_at);
  await db.exec('set role service_role');
  const batch = await claim();
  assert.deepEqual(batch.map(item => item.id), entries.slice(0, 10).map(item => item.id));
  assert.deepEqual((await claim()).map(item => item.id), [entries[10].id]);
  assert.equal(await finish(batch[0].id, 21, false), true);
  assert.deepEqual(await claim(), []);
  await db.exec('reset role');
  const capped = (await db.query(`select email_next_attempt_at between clock_timestamp() + interval '59 minutes'
    and clock_timestamp() + interval '60 minutes' as capped from imprelio_private.feedback_reports where id=$1`, [batch[0].id])).rows[0];
  assert.deepEqual(capped, { capped: true });

  await db.query(`update imprelio_private.feedback_reports set created_at=now() - interval '2 hours'
    where id=any($1::uuid[])`, [entries.map(entry => entry.id)]);
  await signIn();
  const pending = await send();
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/202611180079_privacy_segnalazioni.sql', import.meta.url), 'utf8'));
  await db.query(`update imprelio_private.feedback_reports set email_next_attempt_at=clock_timestamp()
    where id=$1`, [batch[0].id]);

  await signIn();
  const afterUpgrade = await send();
  await db.exec('set role service_role');
  const claimCurrent = async id => (await db.query('select public.imprelio_claim_feedback_email_v2($1) as notices', [id])).rows[0].notices;
  assert.deepEqual(await claim(pending), []);
  for (const id of [pending, afterUpgrade]) {
    const [claimed] = await claimCurrent(id);
    assert.equal(claimed.id, id);
    assert.equal(claimed.email_content_version, 2);
    assert.equal(claimed.title, null);
    assert.equal(claimed.description, null);
    assert.equal(await finish(id, 1, true), true);
    assert.deepEqual(await claimCurrent(id), []);
  }
  const [retried] = await claim(batch[0].id);
  assert.equal(retried.email_content_version, 1);
  assert.equal(retried.title, 'Idee per il programma');
  assert.equal(retried.description, 'Segnalazione di prova');
});
