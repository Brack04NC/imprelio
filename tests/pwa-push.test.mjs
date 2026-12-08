import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { agendaReminderDestination, agendaReminderReturnPath, isSupportedPushEndpoint, pwaPushDestination, pwaPushStatus, urgentPushCandidates } from '../lib/pwa-push.ts';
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

test('Un promemoria apre il suo intervento anche dopo il login, con ritorno solo interno', () => {
  const org = randomUUID();
  const intervention = randomUUID();
  const date = '2026-12-06';
  const target = agendaReminderDestination(date, 'agenda-reminder:' + intervention + '|1796553600', org);
  assert.equal(target, '/agenda?periodo=data&data=' + date + '&intervento=' + intervention + '&azienda=' + org);
  assert.equal(agendaReminderReturnPath(target), target);
  assert.equal(agendaReminderReturnPath(target + '&ritorno=https://esempio.com'), target);
  assert.equal(agendaReminderReturnPath('//esempio.com' + target), null);
  assert.equal(agendaReminderReturnPath(target.replace(intervention, 'invalid')), null);
  assert.equal(agendaReminderDestination(date, 'previous-format', org),
    '/agenda?periodo=data&data=' + date + '&azienda=' + org);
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

test('I promemoria Agenda si prenotano nella finestra dei cinque minuti, una volta per orario e dispositivo', async t => {
  const db = await openReferenceSchema('202611180047');
  t.after(() => db.close());
  const [org, user, site, hiddenSite, scheduled, late, future, done, progress, untimed, hiddenJob, lease, nextLease] =
    Array.from({ length: 13 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Impresa')", [org]);
  await db.query('insert into auth.users (id) values ($1)', [user]);
  await db.query(`insert into public.organization_members (organization_id,user_id,role,email)
    values ($1,$2,'admin','admin@example.test')`, [org, user]);
  const client = randomUUID();
  await db.query("insert into public.clients (id,organization_id,name) values ($1,$2,'Cliente')", [client, org]);
  await db.query(`insert into public.sites (id,organization_id,name,city,status,client_id)
    values ($1,$3,'Cantiere','Roma','active',$4),($2,$3,'Nascosto','Roma','active',$4)`, [site, hiddenSite, org, client]);
  await db.query("insert into imprelio_private.trashed_records (organization_id,entity,id,snapshot) values ($1,'site',$2,'{}')", [org, hiddenSite]);
  await db.query('insert into public.pwa_push_settings values ($1,true)', [org]);
  for (const category of ['agenda', 'vehicles']) {
    await db.query(`insert into public.pwa_push_subscriptions
      (organization_id,user_id,device_id,endpoint,p256dh,auth_secret,categories,scan_after)
      values ($1,$2,$3,$4,$5,$6,$7,now()+interval '1 hour')`,
    [org, user, randomUUID(), 'https://fcm.googleapis.com/fcm/send/' + category, 'B' + 'A'.repeat(86), 'A'.repeat(22), [category]]);
  }
  for (const [id, target, status, minutes] of [
    [scheduled, site, 'scheduled', 4], [late, site, 'scheduled', -1], [future, site, 'scheduled', 6],
    [done, site, 'done', 4], [progress, site, 'progress', 4], [untimed, site, 'scheduled', null],
    [hiddenJob, hiddenSite, 'scheduled', 4],
  ]) {
    await db.query(`insert into public.interventions (id,organization_id,site_id,kind,status,due_date,time)
      select $1,$2,$3,'survey',$4,coalesce(local_start::date,current_date),local_start::time
      from (select (now()+make_interval(mins => $5)) at time zone 'Europe/Rome' as local_start) schedule`,
    [id, org, target, status, minutes]);
  }
  const claim = token => db.query('select * from public.imprelio_claim_agenda_push_reminders($1,16)', [token]);
  await db.exec('set role authenticated');
  await assert.rejects(claim(lease), { code: '42501' });
  await db.exec('reset role; set role service_role');
  const { rows: [row, ...others] } = await claim(lease);
  assert.deepEqual(others, []);
  assert.equal(row.endpoint, 'https://fcm.googleapis.com/fcm/send/agenda');
  assert.ok(row.occurrence.startsWith('agenda-reminder:' + scheduled + '|'));
  assert.deepEqual((await claim(nextLease)).rows, []);
  await db.query("select public.imprelio_finish_agenda_push_reminder($1,$2,$3,$4,'sent')",
    [row.subscription_id, row.revision, lease, row.occurrence]);
  assert.deepEqual((await claim(nextLease)).rows, []);
  await db.exec('reset role');
  await db.query(`update public.interventions set (due_date,time) = (
    select local_start::date,local_start::time from
      (select (now()+interval '3 minutes') at time zone 'Europe/Rome' as local_start) schedule)
    where id = $1`, [scheduled]);
  await db.exec('set role service_role');
  const { rows: [rescheduled] } = await claim(nextLease);
  assert.ok(rescheduled.occurrence.startsWith('agenda-reminder:' + scheduled + '|'));
  assert.notEqual(rescheduled.occurrence, row.occurrence);
});

test('Lo stato del servizio promemoria distingue verifica mancata, errore e ultima riuscita', async t => {
  const db = await openReferenceSchema('202611180081');
  t.after(() => db.close());
  const [org, otherOrg, user, device] = Array.from({ length: 4 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Imprelio'),($2,'Altra azienda')", [org, otherOrg]);
  await db.query('insert into auth.users (id) values ($1)', [user]);
  await db.query(`insert into public.organization_members (organization_id,user_id,role,email)
    values ($1,$2,'admin','admin@example.test')`, [org, user]);
  async function preferences(target = org) {
    await db.exec('reset role; set role authenticated;');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
    const { rows: [{ prefs }] } = await db.query('select public.imprelio_pwa_push_preferences($1,$2) as prefs', [target, device]);
    return pwaPushStatus.parse({ ...prefs, publicKey: null }).agendaReminders;
  }
  const record = success => db.query('select public.imprelio_record_agenda_push_check($1)', [success]);

  assert.deepEqual(await preferences(), { state: 'waiting', lastSuccessAt: null });
  await assert.rejects(record(true), { code: '42501' });
  await assert.rejects(preferences(otherOrg), { code: '42501' });
  await db.exec('reset role; set role service_role;');
  await record(true);
  const first = await preferences();
  assert.equal(first.state, 'working');
  assert.ok(first.lastSuccessAt);
  await db.exec('reset role; set role service_role;');
  await record(false);
  assert.deepEqual(await preferences(), { state: 'failed', lastSuccessAt: first.lastSuccessAt });
  await db.exec("reset role; update imprelio_private.agenda_push_service set checked_at=now()-interval '6 minutes'");
  assert.deepEqual(await preferences(), { state: 'delayed', lastSuccessAt: first.lastSuccessAt });
});
