import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

const migration = new URL('../supabase/migrations/202611180082_paginazione_verifica_presenze.sql', import.meta.url);
const workDay = '2025-11-12';
const futureDay = '2099-11-12';
const slot = (day, start_time, end_time) => ({ start_date: day, end_date: day, start_time, end_time });

test('Verifica mese: pagina limitata, filtri mensili, fasce e conferma attraverso due pagine', async t => {
  const db = await openReferenceSchema('202611180080');
  t.after(() => db.close());
  await db.exec(await readFile(migration, 'utf8'));

  const [org, otherOrg, admin, client, site, otherSite] = Array.from({ length: 6 }, randomUUID);
  const people = Array.from({ length: 51 }, randomUUID);
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'admin@example.test',now())", [admin]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active)
    values ($1,$2,'admin@example.test','admin',true)`, [org, admin]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Via Roma','Roma','active'),($1,$4,$3,'Via Milano','Roma','active')`, [org, site, client, otherSite]);
  await db.query(`insert into public.operation_records (organization_id,id,kind,title,status,fields,lines)
    select $1, p.id, 'worker', 'Persona ' || lpad(p.position::text, 2, '0'), 'active', '{}', '[]'
    from unnest($2::uuid[]) with ordinality as p(id, position)`, [org, people]);
  await db.query(`insert into public.site_staff_assignments (organization_id,id,site_id,assignee_id,periods)
    select $1, gen_random_uuid(), $2, p.id, $3::jsonb from unnest($4::uuid[]) p(id)`,
  [org, site, JSON.stringify([slot(workDay, '11:00', '12:00'), slot(workDay, '12:00', '13:00'),
    slot(futureDay, '11:00', '12:00')]), people]);
  await db.query(`insert into public.interventions (organization_id,id,site_id,kind,due_date,time,end_time,status,assignee_ids)
    values ($1,gen_random_uuid(),$2,'other','2025-11-13','09:00',null,'done','{}')`, [org, otherSite]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [admin]);

  async function reviewPage({ page = 1, state = 'all', person = null, cantiere = null, year = 2025, company = org } = {}) {
    const { rows } = await db.query('select public.imprelio_attendance_month_review($1,$2,$3,$4,$5,$6,$7) as value',
      [company, `${year}-11-01`, `${year}-11-30`, person, cantiere, state, page]);
    return rows[0].value;
  }

  const first = await reviewPage({ state: 'pending' });
  assert.equal(first.proposals.length, 50);
  assert.equal(first.next, null);
  assert.deepEqual(first.monthReview, { page: 1, total: 51, pendingMinutes: 6120, plannedMinutes: 0, hasTodayPlans: false });
  assert.deepEqual(first.proposals.map(row => row.person_id), people.slice(0, 50));
  assert.deepEqual(first.proposals[0].periods, [{ start_time: '11:00', end_time: '12:00' }, { start_time: '12:00', end_time: '13:00' }]);
  const second = await reviewPage({ page: 2, state: 'pending' });
  assert.deepEqual(second.proposals.map(row => row.person_id), [people[50]]);
  assert.deepEqual(second.monthReview, { ...first.monthReview, page: 2 });
  const issuePage = await reviewPage({ state: 'issues' });
  assert.equal(issuePage.monthReview.total, 1);
  assert.equal(issuePage.monthReview.pendingMinutes, 6120);
  assert.equal(issuePage.proposals[0].reason, 'missing_person');
  assert.equal((await reviewPage({ cantiere: otherSite })).monthReview.pendingMinutes, 0);
  assert.equal((await reviewPage({ person: people[0], cantiere: site })).monthReview.pendingMinutes, 120);
  const future = await reviewPage({ year: 2099, state: 'planned' });
  assert.equal(future.monthReview.total, 51);
  assert.equal(future.monthReview.plannedMinutes, 3060);
  await assert.rejects(reviewPage({ company: otherOrg }), { code: '42501' });
  await assert.rejects(reviewPage({ page: 0 }), { code: '22023' });

  const confirmed = [first.proposals[0], second.proposals[0]].map(({ id, work_date, person_id }) => ({ id, work_date, person_id }));
  await db.query("select public.imprelio_review_attendance_proposals($1,'confirm',$2)", [org, JSON.stringify(confirmed)]);
  const after = await reviewPage({ page: 2, state: 'pending' });
  assert.equal(after.monthReview.page, 1);
  assert.equal(after.monthReview.total, 49);
  assert.equal(after.monthReview.pendingMinutes, 5880);
  assert.equal(after.confirmedMinutes, 240);
});
