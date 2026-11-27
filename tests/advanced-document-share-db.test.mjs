import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const digest = () => randomBytes(32).toString('hex');

test('La migrazione conserva i link esistenti e limita destinatari, anteprime e codici monouso', async t => {
  const db = await openReferenceSchema('202611180028');
  t.after(() => db.close());
  const [org, otherOrg, owner, colleague, admin, foreign, file, otherFile] = Array.from({ length: 8 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Una'),($2,'Due')", [org, otherOrg]);
  await db.query(`insert into auth.users values ($1,'a@example.test',now()),($2,'b@example.test',now()),
    ($3,'c@example.test',now()),($4,'d@example.test',now())`, [owner, colleague, admin, foreign]);
  await db.query(`insert into public.organization_members values
    ($1,$3,'a@example.test','coordinator',true),($1,$4,'b@example.test','coordinator',true),
    ($1,$5,'c@example.test','admin',true),($2,$6,'d@example.test','admin',true)`, [org, otherOrg, owner, colleague, admin, foreign]);
  const [site, client, otherSite, otherClient] = Array.from({ length: 4 }, randomUUID);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente'),($3,$4,'Altro')", [org, client, otherOrg, otherClient]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status)
    values ($1,$2,$3,'Sito','Roma','active'), ($4,$5,$6,'Altro sito','Bari','active')`, [org,site,client,otherOrg,otherSite,otherClient]);
  await db.query(`insert into public.estimate_pdf_files (organization_id,id,site_id,file_name,size_bytes,uploaded_at) values
    ($1,$3,$5,'Computo.pdf',200,now()),($2,$4,$6,'Secondo.pdf',333,now())`, [org, otherOrg, file, otherFile, site, otherSite]);
  const signIn = async user => {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  };
  const rpc = async (sql, args) => (await db.query(sql, args)).rows[0].value;
  const source = 'estimate-pdf';
  const legacy = token => rpc('select public.imprelio_create_document_share($1,$2,$3,$4,24) value', [org, source, file, token]);
  const create = (token, hours, mode, email, organization = org, id = file) =>
    rpc('select public.imprelio_create_advanced_document_share($1,$2,$3,$4,$5,$6,$7) value', [organization, source, id, token, hours, mode, email]);
  const list = () => db.query('select * from public.imprelio_list_advanced_document_shares($1,$2,$3)', [org, source, file]).then(result => result.rows);
  const resolve = token => rpc('select public.imprelio_resolve_advanced_document_share($1) value', [token]);
  const legacyResolve = token => rpc('select public.imprelio_resolve_document_share($1) value', [token]);
  const issue = (token, code) => rpc('select public.imprelio_issue_document_share_code($1,$2) value', [token,code]);
  const confirm = (token, code) => rpc('select public.imprelio_confirm_document_share_code($1,$2) value', [token,code]);
  const revoke = id => rpc('select public.imprelio_revoke_advanced_document_share($1,$2) value', [org,id]);
  const ageRequests = async (id, age) => {
    await db.exec('reset role');
    await db.query(`update imprelio_private.document_share_codes set requests = array(
      select t - $2::interval from unnest(requests) as t) where share_id = $1`, [id, age]);
    await db.exec('set role service_role');
  };
  const oldToken = digest();
  await signIn(owner);
  const oldShare = await legacy(oldToken);
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/202611180029_condivisioni_documenti_avanzate.sql', import.meta.url), 'utf8'));
  const token = digest(), code = digest(), email = 'cliente@example.test';
  const recipient = { recipient_email: email };
  await signIn(owner);
  for (const [duration, mode, address] of [[null,'original',null], [0,'preview',email], [24,'scarica',null],
    [24,'preview',' '], [null,'preview','solo-nome'], [24,'preview','uno@example.test,postmaster'],
    [24,'preview','a..b@example.test'], [24,'original','due@example.test\nseconda@example.test']]) {
    await assert.rejects(create(digest(), duration, mode, address), { code: '22023' });
  }
  await assert.rejects(create(digest(), 24, 'preview', email, otherOrg, otherFile), { code: '42501' });
  await assert.rejects(create(digest(), 24, 'preview', email, org, otherFile), { code: 'P0002' });
  const share = await create(token, null, 'preview', ' CLIENTE@Example.Test ');
  assert.deepEqual(share, { id: share.id, created_at: share.created_at, expires_at: null, revoked_at: null, mode: 'preview', recipient_email: email });
  assert.equal((await list()).find(item => item.id === oldShare.id).mode, 'original');
  assert.deepEqual((await list()).map(item => item.id).sort(), [oldShare.id, share.id].sort());
  assert.deepEqual((await db.query('select id from public.imprelio_list_document_shares($1,$2,$3)', [org, source, file])).rows,
    [{ id: oldShare.id }]);
  const publicToken = digest(), publicPreview = await create(publicToken, 168, 'preview', null);
  assert.ok(publicPreview.expires_at);
  assert.equal(publicPreview.recipient_email, null);
  assert.ok((await legacy(digest())).expires_at);
  await signIn(colleague);
  assert.deepEqual(await list(), []);
  await assert.rejects(revoke(share.id), { code: 'P0002' });
  await signIn(admin);
  assert.ok((await list()).some(item => item.id === share.id && item.recipient_email === email));
  for (const role of ['authenticated', 'anon']) {
    await db.exec('set role ' + role);
    await assert.rejects(issue(token, code), { code: '42501' });
    await assert.rejects(confirm(token, code), { code: '42501' });
    await assert.rejects(resolve(token), { code: '42501' });
  }
  await db.exec('set role service_role');
  await assert.rejects(db.query('select * from imprelio_private.document_share_codes'), { code: '42501' });
  assert.equal((await resolve(oldToken)).recipient_email, null);
  assert.equal((await resolve(oldToken)).mode, 'original');
  assert.equal((await resolve(publicToken)).mode, 'preview');
  assert.equal((await resolve(token)).expires_at, null);
  assert.equal((await resolve(token)).recipient_email, email);
  assert.equal((await legacyResolve(oldToken)).file_name, 'Computo.pdf');
  assert.equal('mode' in await legacyResolve(oldToken), false);
  assert.equal(await legacyResolve(token), null);
  assert.equal(await legacyResolve(publicToken), null);
  assert.equal(await issue(publicToken, code), null);
  assert.equal(await issue(token, '123456'), null);
  assert.equal(await confirm(token,code), null);
  assert.deepEqual(await issue(token,code), recipient);
  assert.equal(await issue(token,digest()), null);
  assert.equal(await confirm(oldToken,code), null);
  assert.deepEqual(await confirm(token,code), recipient);
  assert.equal(await confirm(token,code), null);
  await ageRequests(share.id, '61 seconds');
  const replacement = digest();
  assert.deepEqual(await issue(token, replacement), recipient);
  await ageRequests(share.id, '61 seconds');
  assert.deepEqual(await issue(token, code), recipient);
  assert.equal(await confirm(token, replacement), null);
  for (let i = 1; i < 5; i++) assert.equal(await confirm(token, digest()), null);
  assert.equal(await confirm(token,code), null);
  await ageRequests(share.id, '61 seconds');
  assert.deepEqual(await issue(token,replacement), recipient);
  for (let i = 0; i < 5; i++) assert.equal(await confirm(token, digest()), null);
  await ageRequests(share.id, '61 seconds');
  assert.equal(await issue(token,code), null); // Dieci errori nell'ultima ora, anche su codici diversi.
  await db.exec('reset role');
  await db.query(`update imprelio_private.document_share_codes set failed_attempts = array(
    select t - interval '61 minutes' from unnest(failed_attempts) as t) where share_id = $1`, [share.id]);
  await db.exec('set role service_role');
  assert.deepEqual(await issue(token,code), recipient);
  await ageRequests(share.id, '61 seconds');
  assert.equal(await issue(token,replacement), null); // Cinque invii nell'ultima ora.
  await ageRequests(share.id, '61 minutes');
  assert.deepEqual(await issue(token,replacement), recipient);
  await db.exec('reset role');
  await db.query("update imprelio_private.document_share_codes set expires_at=now() - interval '1 second' where share_id=$1", [share.id]);
  await db.exec('set role service_role');
  assert.equal(await confirm(token,replacement), null);

  // Il link breve limita anche la durata del codice che sta per essere emesso.
  await signIn(owner);
  const shortToken = digest(), shortShare = await create(shortToken, 24, 'original', email);
  await db.exec('reset role');
  await db.query("update imprelio_private.document_shares set expires_at=now()+ interval '2 minutes' where id=$1", [shortShare.id]);
  await db.exec('set role service_role');
  assert.equal(await legacyResolve(shortToken), null);
  assert.deepEqual(await issue(shortToken,code), recipient);
  await db.exec('reset role');
  const [{ capped }] = (await db.query(`select c.expires_at=s.expires_at as capped from imprelio_private.document_share_codes c
    join imprelio_private.document_shares s on s.id=c.share_id where s.id=$1`, [shortShare.id])).rows;
  assert.equal(capped, true);
  await db.query('update public.organization_members set active=false where user_id=$1', [owner]);
  await db.exec('set role service_role');
  assert.equal(await resolve(shortToken), null);
  assert.equal(await confirm(shortToken,code), null);
  await db.exec('reset role');
  await db.query('update public.organization_members set active=true where user_id=$1', [owner]);
  await signIn(owner);
  await rpc("select public.imprelio_trash_write($1,'site',$2,'delete') value", [org,site]);
  await db.exec('set role service_role');
  assert.equal(await resolve(shortToken), null);
  assert.equal(await confirm(shortToken,code), null);
  await signIn(owner);
  await rpc("select public.imprelio_trash_write($1,'site',$2,'restore') value", [org,site]);
  await db.exec('set role service_role');
  assert.deepEqual(await confirm(shortToken,code), recipient);
  await ageRequests(share.id, '61 minutes');
  assert.deepEqual(await issue(token,code), recipient);
  await signIn(admin);
  const revoked = await revoke(share.id);
  assert.ok(revoked.revoked_at);
  assert.equal(revoked.mode, 'preview');
  assert.equal(revoked.recipient_email, email);
  assert.equal((await list()).some(item => item.id === share.id), false);
  await db.exec('set role service_role');
  assert.equal(await resolve(token), null);
  assert.equal(await issue(token,code), null);
  assert.equal(await confirm(token,code), null);
});
