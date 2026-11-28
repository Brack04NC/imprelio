import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';
import { collectOptions } from '../lib/option-pages.ts';
import { widgetRequests, defaultDashboardWidgets } from '../lib/home-dashboard.ts';

test('La configurazione privata richiede soltanto i tipi e gli elementi visibili', () => {
  const [calendar, warehouse] = defaultDashboardWidgets;
  assert.deepEqual(widgetRequests([{ ...calendar, height: 2 }, calendar]), [{ kind: 'calendar', target: null, limit: 8 }]);
  const target = randomUUID();
  assert.deepEqual(widgetRequests([warehouse, { ...warehouse, target }, calendar]),
    [{ kind: 'calendar', target: null, limit: 4 }, { kind: 'warehouse', target: null, limit: 4 }, { kind: 'warehouse', target, limit: 4 }]);
});

test('Le opzioni in più pagine mantengono ordine e destinazioni senza duplicati', async () => {
  const first = { options: [{ value: 'b', label: 'Zoo', updated: '2026-11-28' }], next: 500 };
  const offsets = [];
  const all = await collectOptions(async offset => {
    offsets.push(offset);
    return { options: [first.options[0], { value: 'a', label: 'Àncora', updated: '2026-11-28' }], next: null };
  }, first);
  assert.deepEqual(offsets, [500]);
  assert.deepEqual(all.map(item => item.value), ['a','b']);
});

test('Magazzino paginato e widget calendario conservano giacenze, conteggi e isolamento aziendale', async t => {
  const articleCount = process.env.IMPRELIO_PERF_VOLUME === 'warehouse' ? 20000 : 48;
  const db = await openReferenceSchema('202611180002');
  t.after(() => db.close());
  for (const name of ['202611180038_magazzino_paginato','202611180039_dashboard_calendario'])
    await db.exec(await readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8'));
  const [org, other, admin, site, article, vehicle, archivedVehicle, inbound, outbound, unrelated] =
    Array.from({ length: 10 }, randomUUID);
  await db.query("insert into organizations values ($1,'Azienda A'),($2,'Azienda B')", [org,other]);
  await db.query("insert into auth.users values ($1,'prova@example.test',now())", [admin]);
  await db.query("insert into organization_members values ($1,$2,'prova@example.test','admin',true)",[org,admin]);
  await db.query("insert into sites (id, organization_id, name, city, status) values ($1,$2,'Cantiere lago','Roma','active')", [site,org]);
  await db.query(`insert into operation_records (id,organization_id,kind,title,status,fields,lines,archived)
    select gen_random_uuid(),$1,'article','Giunto ' || i,'active','{"category":"materials"}','[]',false from generate_series(1,$2::integer) i`, [org,articleCount]);
  const add = (id, tenant, kind, name, fields, archived = false, place = null) => db.query(`
    insert into operation_records (id,organization_id,kind,title,status,fields,lines,archived,site_id,updated_at)
    values ($1,$2,$3,$4,$5,$6,'[]',$7,$8,'2026-01-01')`,[id,tenant,kind,name,kind === 'movement' ? 'recorded' : 'active',JSON.stringify(fields),archived,place]);
  await add(article,org,'article','Bullone',{ category:'materials',stock_min:'1',unit:'pz',notes:'Nota % univoca' });
  await add(vehicle,org,'article','Camion',{ category:'vehicles',plate:'XY123',maintenance_from:'2026-11-27',maintenance_to:'2026-11-28' });
  await add(archivedVehicle,org,'article','Mezzo storico',{ category:'vehicles',maintenance_from:'',maintenance_to:'2026-11-28' },true);
  const titles = ['Albero', 'àlbero', 'Zoo', 'zebra'];
  for (const title of titles) await add(randomUUID(),org,'order',title,{});
  await add(unrelated,other,'article','Privato',{ category:'materials' });
  await add(inbound,org,'movement','Carico',{ article_id:article,direction:'in',quantity:'1,125' });
  await add(outbound,org,'movement','Scarico',{ article_id:article,direction:'out',quantity:'0.125' },false,site);
  await add(randomUUID(),org,'movement','Vecchio',{ article_id:article,direction:'in',quantity:'90' },true);
  await add(randomUUID(),org,'movement','Storico mezzo',{ article_id:vehicle,direction:'in',quantity:'9' },true);
  await db.query(`insert into interventions(id,organization_id,site_id,kind,due_date,time,status)
    select gen_random_uuid(),$1,$2,'assembly','2026-11-27','08:00','scheduled' from generate_series(1,17)`,[org,site]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin]);
  const day = '2026-11-27';
  const page = async ({ tenant=org, kind='article', fleet=false, archived=false, place=null, selectedVehicle=null, selected=null,
    needle='', status='', number=1, today=day, articleId=null }={}) => (await db.query(`
    select public.imprelio_warehouse_page($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as result`,
    [tenant,kind,fleet,archived,place,selectedVehicle,selected,needle,status,number,today,articleId])).rows[0].result;
  const first = await page();
  assert.equal(first.records.length,12);
  assert.equal(first.total,articleCount + 2);
  assert.equal(first.archived,1);
  assert(!first.records.some(row => row.id === unrelated));
  const projections = async (tenant, kind, target, limit) => (await db.query(
    'select public.imprelio_dashboard_operations($1,$2,$3,$4) as result',[tenant,kind,target,limit])).rows[0].result;
  assert.deepEqual((await projections(org,'documents',null,4)).records.map(record => record.title),
    [...titles].sort((a,b) => a.localeCompare(b,'it')));
  const previewArticle = await projections(org,'warehouse',article,4);
  assert.equal(previewArticle.balances[article],'1000');
  assert.equal(previewArticle.records[0].fields.notes,undefined);
  assert.deepEqual((await projections(other,'warehouse',unrelated,4)).records,[]);
  assert.equal((await projections(org,'fleet',null,4)).records[0].id,vehicle);
  assert.equal((await projections(org,'warehouse',null,4)).records.length,4);
  const linked = await page({ selected:article });
  assert.equal(linked.records[0].id,article);
  assert.equal(linked.balances[article],'1000');
  const search = await page({ needle:'% UNIVOCA',number:30 });
  assert.deepEqual(search.records.map(row => row.id),[article]);
  assert.equal(search.records[0].fields.notes, undefined);
  assert.equal(search.page,1);
  const moves = await page({ kind:'movement',place:site,needle:'CANTIERE LAGO' });
  assert.deepEqual(moves.records.map(row => row.id),[outbound]);
  assert.equal(moves.related[0].title,'Bullone');
  const history = await page({ kind:'movement',articleId:article,archived:true });
  assert.equal(history.total,1);
  assert.equal(history.linkedArticle.title,'Bullone');
  assert.equal(history.records[0].title,'Vecchio');
  const trucks = await page({ fleet:true,status:'inactive' });
  assert.equal(trucks.records[0].id,vehicle);
  assert.deepEqual(trucks.balances,{});
  assert.equal((await page({ fleet:true,status:'inactive',today:'2026-11-29' })).total,0);
  assert.equal((await page({ archived:null,selectedVehicle:archivedVehicle })).archive,true);
  assert.equal((await page({ fleet:true,archived:true,status:'active' })).total,1);
  assert.equal((await page({ tenant:other })).total,0);
  await db.exec('reset role');
  await db.query('update operation_records set archived=true where id=$1',[outbound]);
  await db.exec('set role authenticated');
  assert.equal((await page({ selected:article })).balances[article],'1125');
  await db.exec('reset role');
  await db.query('update operation_records set archived=false where id=$1',[outbound]);
  // A calendar-only dashboard also works without permission to read any operational records.
  await db.exec('revoke select on operation_records from authenticated; set role authenticated');
  const calendar = async orgId => (await db.query('select public.imprelio_dashboard_calendar($1,$2,null) as result',[orgId,day])).rows[0].result;
  const preview = await calendar(org);
  assert.equal(preview.calendar.length,8);
  assert.deepEqual(preview.dayCounts,{ [day]:17 });
  assert.deepEqual((await calendar(other)).calendar,[]);
  await db.exec('set role anon');
  await assert.rejects(page(),{ code:'42501' });
  await assert.rejects(calendar(org),{ code:'42501' });
});
