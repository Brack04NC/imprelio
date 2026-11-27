import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { isSupportedPushEndpoint, pwaPushDestination, urgentPushCandidates } from '../lib/pwa-push.ts';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('I push usano solo destinazioni interne e servizi di consegna riconosciuti', () => {
  const org = '39de0184-cf42-4af6-8237-b002a01cb371';
  assert.equal(pwaPushDestination('/gestione/magazzino?veicolo=abc', org), '/gestione/magazzino?veicolo=abc&azienda=' + org);
  assert.equal(pwaPushDestination('//esempio.com/agenda', org), '/notifiche?azienda=' + org);
  assert.equal(pwaPushDestination('/condivisi/token', org), '/notifiche?azienda=' + org);
  assert.equal(isSupportedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true);
  assert.equal(isSupportedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'), true);
  assert.equal(isSupportedPushEndpoint('https://web.push.apple.com/abc'), true);
  assert.equal(isSupportedPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=abc'), true);
  assert.equal(isSupportedPushEndpoint('https://fcm.googleapis.com@esempio.com/fcm/send/abc'), false);
  assert.equal(isSupportedPushEndpoint('https://fcm.googleapis.com:443/fcm/send/abc'), false);
  assert.equal(isSupportedPushEndpoint('https://fcm.googleapis.com/fcm/send/../admin'), false);
  assert.equal(isSupportedPushEndpoint('https://127.0.0.1:9000/'), false);
});

test('La spedizione rispetta categorie e occorrenze urgenti', () => {
  const vehicle = { id: 'vehicle-review:abc', category: 'vehicles', priority: 'urgent', date: '2026-11-27' };
  const future = { ...vehicle, priority: 'soon', date: '2026-11-28' };
  const worker = { ...vehicle, id: 'worker:abc', category: 'workers' };
  assert.deepEqual([...urgentPushCandidates([vehicle, future, worker], ['vehicles'])], [['vehicle-review:abc|2026-11-27', vehicle]]);
});

test('Il database isola sottoscrizioni, esclude utenze revocate e deduplica ogni occorrenza', async t => {
  const db = await openReferenceSchema('202611180034');
  t.after(() => db.close());
  const [org, otherOrg, admin, user, otherUser, device, otherDevice, lease, secondLease, hidden] = Array.from({ length: 10 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Officina'),($2,'Altra azienda')", [org, otherOrg]);
  await db.query("insert into auth.users (id) values ($1),($2),($3)", [admin, user, otherUser]);
  await db.query(`insert into public.organization_members (organization_id,user_id,role,email)
    values ($1,$3,'admin','admin@example.test'),($1,$4,'coordinator','user@example.test'),($2,$5,'admin','other@example.test')`,
  [org, otherOrg, admin, user, otherUser]);
  await db.query("insert into imprelio_private.trashed_records (organization_id,entity,id,snapshot) values ($1,'operation',$2,'{}')",
    [org, hidden]);

  async function actor(subject) {
    await db.exec('reset role; set role authenticated;');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [subject]);
  }
  function prefs(target, installation) {
    return db.query('select public.imprelio_pwa_push_preferences($1,$2) as status', [target, installation]);
  }
  function subscribe(target, installation, endpoint) {
    return db.query('select public.imprelio_subscribe_pwa_push($1,$2,$3,$4,$5,$6)',
      [target, installation, endpoint, 'B' + 'A'.repeat(86), 'A'.repeat(22), ['vehicles']]);
  }

  await actor(user);
  assert.equal((await prefs(org, device)).rows[0].status.enabled, false);
  await assert.rejects(prefs(otherOrg, device), { code: '42501' });
  await assert.rejects(db.query('select public.imprelio_configure_pwa_push($1,true)', [org]), { code: '42501' });
  await assert.rejects(db.exec('select * from public.pwa_push_subscriptions'), { code: '42501' });
  await assert.rejects(db.exec('select * from public.imprelio_scan_pwa_push(1)'), { code: '42501' });
  await assert.rejects(db.query('select * from public.imprelio_pwa_push_exclusions($1)', [org]), { code: '42501' });
  await actor(admin);
  await db.query('select public.imprelio_configure_pwa_push($1,true)', [org]);
  await actor(user);
  await subscribe(org, device, 'https://fcm.googleapis.com/fcm/send/account');
  assert.deepEqual((await prefs(org, device)).rows[0].status, { enabled: true, subscribed: true, categories: ['vehicles'] });

  await actor(otherUser);
  await db.query('select public.imprelio_configure_pwa_push($1,true)', [otherOrg]);
  await subscribe(otherOrg, otherDevice, 'https://fcm.googleapis.com/fcm/send/other');
  await db.exec('reset role; set role service_role');
  assert.deepEqual((await db.query('select * from public.imprelio_pwa_push_exclusions($1)', [org])).rows,
    [{ entity: 'operation', id: hidden }]);
  assert.deepEqual((await db.query('select * from public.imprelio_pwa_push_exclusions($1)', [otherOrg])).rows, []);
  const one = (await db.exec('select * from public.imprelio_scan_pwa_push(20)'))[0].rows;
  assert.equal(one.length, 2);
  const subscription = one.find(row => row.organization_id === org);
  const notice = 'vehicle-review:abc|2026-11-27';
  const claim = (row, request) => db.query('select * from public.imprelio_claim_pwa_push($1,$2,$3,$4)',
    [row.id, row.revision, request, [notice]]);
  assert.deepEqual((await claim(subscription, lease)).rows, [{ occurrence: notice }]);
  assert.deepEqual((await claim(subscription, secondLease)).rows, []);
  await db.query("select public.imprelio_finish_pwa_push($1,$2,$3,'sent')", [subscription.id, subscription.revision, lease]);
  assert.deepEqual((await claim(subscription, secondLease)).rows, []);

  await db.exec('reset role');
  await db.query('update public.organization_members set active=false where organization_id=$1 and user_id=$2', [org, user]);
  await db.query('update public.pwa_push_subscriptions set scan_after=now()');
  await db.exec('set role service_role');
  assert.deepEqual((await claim(subscription, secondLease)).rows, []);
  assert.deepEqual((await db.exec('select organization_id from public.imprelio_scan_pwa_push(20)'))[0].rows,
    [{ organization_id: otherOrg }]);
  await actor(user);
  await db.query('select public.imprelio_clear_pwa_push($1)', [device]);
  await db.exec('reset role');
  assert.deepEqual((await db.query('select organization_id from public.pwa_push_subscriptions')).rows,
    [{ organization_id: otherOrg }]);
});
