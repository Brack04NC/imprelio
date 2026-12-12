import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Il recupero aziendale risolve solo la casella Auth del membro ammesso', async t => {
  const db = await openReferenceSchema();
  t.after(() => db.close());
  const org = randomUUID(), other = randomUUID();
  await db.query("insert into public.organizations values ($1,'Azienda A'), ($2,'Azienda B')", [org, other]);
  async function membership(id, tenant, email, role = 'personnel', active = true) {
    await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active)
      values ($1,$2,$3,$4,$5)`, [tenant, id, email, role, active]);
  }
  async function create(email, { tenant = org, role = 'personnel', active = true, confirmed = true, banned = false, listedEmail = email } = {}) {
    const id = randomUUID();
    await db.query(`insert into auth.users (id,email,email_confirmed_at,banned_until)
      values ($1,$2,case when $3 then now() end,case when $4 then now()+interval '1 hour' end)`,
    [id, email, confirmed, banned]);
    await membership(id, tenant, listedEmail, role, active);
    return id;
  }
  const owner = await create('admin@azienda.test', { role: 'admin' });
  const collaborator = await create('NUOVO@azienda.test', { listedEmail: 'precedente@azienda.test' });
  await membership(collaborator, other, 'nuovo@azienda.test', 'admin');
  const coordinator = await create('coordinatore@azienda.test', { role: 'coordinator' });
  const secondAdmin = await create('altro-admin@azienda.test', { role: 'admin' });
  const disabledAdmin = await create('admin-disattivato@azienda.test', { role: 'admin', active: false });
  const unconfirmedAdmin = await create('admin-nuovo@azienda.test', { role: 'admin', confirmed: false });
  const bannedAdmin = await create('admin-bloccato@azienda.test', { role: 'admin', banned: true });
  const external = await create('esterno@altra.test', { tenant: other });
  const disabled = await create('sospeso@azienda.test', { active: false });
  const unconfirmed = await create('non-confermato@azienda.test', { confirmed: false });
  const banned = await create('bloccato@azienda.test', { banned: true });
  const privileged = await create('delegato@azienda.test');
  await db.query('insert into imprelio_private.platform_admins (user_id,email) values ($1,$2)', [privileged,'delegato@azienda.test']);
  const system = await create('admin@imprelio.it');
  const local = await create('ufficio@azienda.local');
  const noEmail = await create('', { listedEmail: 'nonusare@azienda.test' });
  const lookup = async (id, tenant = org) =>
    (await db.query('select public.imprelio_member_password_recovery_email($1,$2) as email', [tenant, id])).rows[0].email;
  const signIn = id => db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]);

  await db.exec('set role anon');
  await assert.rejects(lookup(collaborator), { code: '42501' });
  await db.exec('set role service_role');
  await assert.rejects(lookup(collaborator), { code: '42501' });
  await db.exec('set role authenticated');
  await assert.rejects(lookup(collaborator), { code: '42501' });
  for (const actor of [coordinator, disabledAdmin, unconfirmedAdmin, bannedAdmin, external, privileged]) {
    await signIn(actor);
    await assert.rejects(lookup(collaborator), { code: '42501' });
  }
  await signIn(owner);
  assert.equal(await lookup(collaborator), 'nuovo@azienda.test');
  assert.equal(await lookup(coordinator), 'coordinatore@azienda.test');
  await assert.rejects(lookup(external, other), { code: '42501' });
  for (const target of [owner, secondAdmin, disabled, unconfirmed, banned, privileged, system, local, noEmail, external, randomUUID(), null]) {
    assert.equal(await lookup(target), null);
  }
  await db.exec('reset role');
  await db.query('update public.organization_members set active=false where organization_id=$1 and user_id=$2', [org, collaborator]);
  await db.exec('set role authenticated');
  await signIn(owner);
  assert.equal(await lookup(collaborator), null);
});
