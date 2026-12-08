import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { buildNotifications, notificationOccurrenceKey } from '../lib/notifications.ts';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Le scadenze registrate restano visibili solo a chi conserva accesso all’azienda e al cantiere', async t => {
  const db = await openReferenceSchema('202611180083');
  t.after(() => db.close());
  const [org, otherOrg, worker, client, foreignClient, site, otherSite, foreignSite, record] = Array.from({ length: 9 }, randomUUID);

  await db.query("insert into public.organizations values ($1,'Imprelio prova'),($2,'Seconda azienda')", [org, otherOrg]);
  await db.query("insert into auth.users (id,email,email_confirmed_at) values ($1,'staff@example.test',now())", [worker]);
  await db.query(`insert into public.organization_members (organization_id, user_id, email, role, active, all_sites, site_ids) values
    ($1,$3,'staff@example.test','foreman',true,false,array[$4]::uuid[]),
    ($2,$3,'staff@example.test','admin',true,false,'{}')`, [org, otherOrg, worker, site]);
  await db.query("insert into public.clients (id,organization_id,name) values ($1,$3,'Cliente Roma'),($2,$4,'Cliente Milano')",
    [client, foreignClient, org, otherOrg]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$3,$6,'Palazzo Verdi','Roma','active'),($1,$4,$6,'Palazzo Rossi','Roma','active'),($2,$5,$7,'Palazzo Blu','Milano','active')`,
  [org, otherOrg, site, otherSite, foreignSite, client, foreignClient]);
  await db.query(`insert into public.site_scaffold_records (organization_id,id,site_id,label,area_hundredths,rental_start_on,rental_end_on) values
    ($1,$2,$3,'Facciata est',1800,'2026-11-01','2026-11-20'),
    ($1,$4,$5,'Facciata non assegnata',1200,'2026-11-01','2026-11-20')`, [org, record, site, randomUUID(), otherSite]);

  const today = '2026-11-20';
  const sources = { agenda: [], operations: [], quotes: [], pendingPdfs: [], workerDeadlines: [] };
  const [notice] = buildNotifications({ ...sources, scaffoldRentals: [
    { id: record, site_id: site, label: 'Facciata est', siteName: 'Palazzo Verdi', rental_end_on: today, removed_at: null, dismantled_on: null },
  ] }, today);
  async function signIn() {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [worker]);
  }
  const save = (organization, item) => db.query('select public.imprelio_record_notifications($1,$2)',
    [organization, JSON.stringify([{ key: notificationOccurrenceKey(item), item }])]);
  const history = () => db.query('select organization_id, item from public.notification_history').then(({ rows }) => rows);
  const visible = () => db.query('select id from public.site_scaffold_records').then(({ rows }) => rows.map(row => row.id));

  await signIn();
  assert.deepEqual(await visible(), [record]);
  await save(otherOrg, notice);
  await save(org, { ...notice, href: notice.href.replace(site, otherSite) });
  await save(org, { ...notice, id: 'scaffold-rental:------------------------------------' });
  assert.deepEqual(await history(), []);
  await save(org, notice);
  assert.deepEqual(await history(), [{ organization_id: org, item: notice }]);

  await db.exec('reset role');
  await db.query("update public.organization_members set site_ids = array[$1]::uuid[] where organization_id = $2", [otherSite, org]);
  await signIn();
  assert.deepEqual(await history(), []);
  assert.ok(!(await visible()).includes(record));

  await db.exec('reset role');
  await db.query("update public.organization_members set site_ids = array[$1]::uuid[] where organization_id = $2", [site, org]);
  await signIn();
  assert.deepEqual(await history(), [{ organization_id: org, item: notice }]);
  await db.exec('reset role');
  await db.query("update public.organization_members set role = 'site_manager', all_sites = false, site_ids = '{}' where organization_id = $1", [org]);
  await signIn();
  await db.query("select public.imprelio_trash_write($1, 'site', $2, 'delete')", [org, site]);
  assert.deepEqual(await history(), []);
  assert.ok(!(await visible()).includes(record));
});
