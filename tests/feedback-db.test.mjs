import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { feedbackInboxSchema } from '../lib/feedback.ts';

const title = 'Errore nel calendario';
const description = 'Le attività scompaiono quando cambio mese.';

test('Le segnalazioni sono idempotenti, limitate per account e visibili soltanto alla supervisione', async t => {
  const db = await openReferenceSchema('202611180073');
  t.after(() => db.close());
  const [org, otherOrg, worker, admin, platform] = Array.from({ length: 5 }, randomUUID);
  await db.query('insert into public.organizations (id,name) values ($1,$2),($3,$4)', [org, 'Impresa Alfa', otherOrg, 'Impresa Beta']);
  await db.query(`insert into auth.users (id,email,email_confirmed_at) values
    ($1,'worker@example.it',now()),($2,'admin@example.it',now()),($3,'support@example.it',now())`, [worker, admin, platform]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active) values
    ($1,$2,'older@example.it','foreman',true),($3,$2,'older@example.it','warehouse',true),
    ($3,$4,'admin@example.it','admin',true)`, [org, worker, otherOrg, admin]);
  await db.query("insert into imprelio_private.platform_admins (user_id,email) values ($1,'support@example.it')", [platform]);

  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  };
  const send = async (company, request = randomUUID(), kind = 'bug', subject = title, body = description) =>
    (await db.query('select public.imprelio_submit_feedback($1,$2,$3,$4,$5) as id', [company, request, kind, subject, body])).rows[0].id;
  const inbox = async page => feedbackInboxSchema.parse(
    (await db.query('select public.imprelio_feedback_inbox($1) as inbox', [page])).rows[0].inbox,
  );

  await db.exec('set role anon');
  await assert.rejects(send(org), { code: '42501' });
  await assert.rejects(inbox(1), { code: '42501' });

  await signIn(worker);
  await assert.rejects(db.exec('select * from imprelio_private.feedback_reports'), { code: '42501' });
  await assert.rejects(inbox(1), { code: '42501' });
  await assert.rejects(send(org, null), { code: '22023' });
  await assert.rejects(send(org, randomUUID(), 'other'), { code: '22023' });
  await assert.rejects(send(org, randomUUID(), 'bug', '\n\t   \n'), { code: '22023' });
  await assert.rejects(send(org, randomUUID(), 'bug', title, 'x'.repeat(3001)), { code: '22023' });
  const request = randomUUID();
  const first = await send(org, request, 'bug', `\n  ${title}  `, `  ${description}\n`);
  assert.equal(await send(org, request), first);
  await assert.rejects(send(org, request, 'suggestion'), { code: '22023' });
  await assert.rejects(send(otherOrg, request), { code: '22023' });
  for (let i = 0; i < 9; i++) await send(org);
  await assert.rejects(send(otherOrg), { code: 'PT429' });
  assert.equal(await send(org, request), first);

  await signIn(admin);
  await assert.rejects(send(org), { code: '42501' });
  await assert.rejects(inbox(1), { code: '42501' });
  const second = await send(otherOrg, request, 'suggestion');
  assert.notEqual(second, first);

  await db.exec('reset role');
  for (const migration of ['202611180074_email_segnalazioni.sql', '202611180079_privacy_segnalazioni.sql']) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${migration}`, import.meta.url), 'utf8'));
  }
  const lookup = async id => feedbackInboxSchema.parse(
    (await db.query('select public.imprelio_feedback_lookup($1) as inbox', [id])).rows[0].inbox,
  );
  await signIn(admin);
  await assert.rejects(lookup(second), { code: '42501' });
  await signIn(platform);
  const result = await lookup(second);
  assert.equal(result.has_more, false);
  assert.deepEqual(result.items.map(item => [item.id, item.title, item.description]), [[second, title, description]]);
  assert.deepEqual(await lookup(randomUUID()), { items: [], has_more: false });

  await signIn(platform);
  await assert.rejects(send(otherOrg), { code: '42501' });
  const firstInbox = await inbox(1);
  assert.equal(firstInbox.items.length, 11);
  assert.equal(firstInbox.has_more, false);
  assert.equal(firstInbox.items[0].id, second);
  assert.deepEqual(firstInbox.items.find(report => report.id === first), {
    id: first, kind: 'bug', title, description, created_at: firstInbox.items.at(-1).created_at,
    organization_name: 'Impresa Alfa', reporter_email: 'worker@example.it',
  });

  await db.exec('reset role');
  await db.query('update public.organization_members set active=false where user_id=$1 and organization_id=$2', [worker, org]);
  await signIn(worker);
  await assert.rejects(send(org, request), { code: '42501' });
  await db.exec('reset role');
  await db.query("update imprelio_private.feedback_reports set created_at=clock_timestamp() - interval '61 minutes' where id=$1", [first]);
  await signIn(worker);
  assert.equal(typeof await send(otherOrg), 'string');
  await assert.rejects(send(otherOrg), { code: 'PT429' });

  await db.exec('reset role');
  await db.query(`insert into imprelio_private.feedback_reports (organization_id,reporter_id,request_id,kind,title,description,created_at)
    select $1,$2,gen_random_uuid(),'suggestion','Storico', 'Segnalazione storica.', '2025-01-01T00:00:00Z'::timestamptz
    from generate_series(1,14)`, [org, admin]);
  const previous = (await db.query('select id from imprelio_private.feedback_reports order by created_at desc, id desc')).rows.map(row => row.id);
  await signIn(platform);
  const pageOne = await inbox(0);
  const pageTwo = await inbox(2);
  assert.equal(pageOne.has_more, true);
  assert.equal(pageTwo.has_more, false);
  assert.deepEqual(pageOne.items.map(item => item.id), previous.slice(0, 20));
  assert.deepEqual(pageTwo.items.map(item => item.id), previous.slice(20));
  assert.deepEqual(await inbox(2147483647), { items: [], has_more: false });

  await db.exec('reset role');
  await db.query('delete from auth.users where id=$1', [worker]);
  await db.query('delete from public.organizations where id=$1', [org]);
  await signIn(platform);
  const report = (await inbox(1)).items.find(item => item.id === first);
  assert.equal(report.reporter_email, null);
  assert.equal(report.organization_name, null);
  assert.equal(report.description, description);

  await db.exec('reset role');
  await db.query("update auth.users set email='new@example.it' where id=$1", [platform]);
  await signIn(platform);
  await assert.rejects(inbox(1), { code: '42501' });
});
