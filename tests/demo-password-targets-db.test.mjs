import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Il proprietario può gestire solo credenziali demo dedicate e il destinatario viene verificato nuovamente', async t => {
  const db = await openReferenceSchema();
  t.after(() => db.close());
  const [demo, other] = [randomUUID(), randomUUID()];
  await db.query("insert into public.organizations values ($1,'Ponteggi Tubolari'),($2,'Altra azienda')", [demo, other]);

  async function create(email, { marked = false, credential = null, metadata = {}, confirmed = true, signedIn = false } = {}) {
    const id = randomUUID();
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, encrypted_password, raw_user_meta_data, last_sign_in_at)
      values ($1, $2, case when $3 then now() end, $4, $5, $6, case when $7 then now() end)`,
    [id, email, confirmed, JSON.stringify({ imprelio_demo: marked }), credential, JSON.stringify(metadata), signedIn]);
    return { id, email };
  }
  const member = (user, org = demo, active = true) => db.query(`insert into public.organization_members
    (organization_id, user_id, email, role, active) values ($1,$2,$3,'admin',$4)`, [org, user.id, user.email, active]);
  const delegate = (user, active = true) => db.query('insert into imprelio_private.platform_admins (user_id,email,active) values ($1,$2,$3)',
    [user.id, user.email, active]);
  const asUser = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user.id]);
  };
  const list = async org => (await db.query('select * from public.imprelio_platform_demo_password_targets($1)', [org])).rows;
  const self = async org => (await db.query('select public.imprelio_demo_password_self_eligible($1) as eligible', [org])).rows[0].eligible;

  const owner = await create('admin@imprelio.local');
  const alternate = await create('admin@imprelio.it', { marked: true });
  const delegateOnly = await create('delegato@example.test', { marked: true });
  const tenantAdmin = await create('ufficio@example.test');
  const firstAccess = await create('PonteggiTubolari@imprelio.it', { credential: 'fixture-generated-by-auth' });
  const configured = await create('demo@example.test', { marked: true, credential: 'fixture', signedIn: true });
  const justConfigured = await create('completato@example.test', {
    marked: true, credential: 'fixture', metadata: { imprelio_demo_password_configured: true },
  });
  const emptyCredential = await create('senza@example.test', {
    marked: true, signedIn: true, metadata: { imprelio_demo_password_configured: true },
  });
  const pending = await create('invito@example.test', {
    marked: true, credential: 'fixture', signedIn: true,
    metadata: { imprelio_password_pending: true, imprelio_demo_password_configured: true },
  });
  const notConfirmed = await create('nuovo@example.test', { marked: true, confirmed: false });
  const suspended = await create('sospeso@example.test', { marked: true });
  const banned = await create('bloccato@example.test', { marked: true });
  const shared = await create('condiviso@example.test', { marked: true });
  const invitedElsewhere = await create('altrainvito@example.test', { marked: true });
  const internal = await create('personale@imprelio.local', { marked: true });
  const selfMarked = await create('claim@example.test', { metadata: { imprelio_demo: true } });
  for (const user of [firstAccess, configured, justConfigured, emptyCredential, pending, alternate, delegateOnly, tenantAdmin, shared,
    notConfirmed, banned, invitedElsewhere, internal, selfMarked]) await member(user);
  await member(suspended, demo, false);
  await member(shared, other, false);
  await db.query('insert into public.invitations (organization_id,email) values ($1,$2)', [other, invitedElsewhere.email]);
  await db.query("update auth.users set banned_until=now()+interval '1 hour' where id=$1", [banned.id]);
  await delegate(owner);
  await delegate(delegateOnly);

  await db.exec('set role anon');
  await assert.rejects(list(demo), { code: '42501' });
  await assert.rejects(self(demo), { code: '42501' });
  for (const actor of [tenantAdmin, firstAccess, delegateOnly, alternate]) {
    await asUser(actor);
    await assert.rejects(list(demo), { code: '42501' });
  }
  await asUser(owner);
  const expected = [
    { user_id: justConfigured.id, email: justConfigured.email, password_configured: true },
    { user_id: configured.id, email: configured.email, password_configured: true },
    { user_id: pending.id, email: pending.email, password_configured: false },
    { user_id: firstAccess.id, email: firstAccess.email, password_configured: false },
    { user_id: emptyCredential.id, email: emptyCredential.email, password_configured: false },
  ];
  assert.deepEqual(await list(demo), expected);
  assert.deepEqual(await list(other), []);
  await assert.rejects(db.query('select * from imprelio_private.demo_password_targets($1,null)', [demo]), { code: '42501' });
  await assert.rejects(db.query('select encrypted_password from auth.users'), { code: '42501' });

  await asUser(firstAccess);
  assert.equal(await self(demo), true);
  assert.equal(await self(other), false);
  for (const actor of [owner, alternate, tenantAdmin, shared, invitedElsewhere, internal, suspended, banned, notConfirmed, selfMarked]) {
    await asUser(actor);
    assert.equal(await self(demo), false);
  }
  await db.exec('reset role');
  await delegate(alternate);
  await db.query('update auth.users set encrypted_password=$1 where id=$2', ['fixture-new', firstAccess.id]);
  await member(firstAccess, other);
  await asUser(alternate);
  assert.deepEqual(await list(demo), expected.filter(target => target.user_id !== firstAccess.id));
  await asUser(firstAccess);
  assert.equal(await self(demo), false);
  await db.exec('reset role');
  await db.query('update imprelio_private.platform_admins set active=false where user_id=$1', [owner.id]);
  await asUser(owner);
  await assert.rejects(list(demo), { code: '42501' });
});
