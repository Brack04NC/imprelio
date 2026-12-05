import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Il programma modifica le fasce e condivide con il magazzino prenotazioni e attribuzione', async t => {
  // These legacy writer contracts were exposed through 074. New clients use v6.
  const db = await openReferenceSchema('202611180074');
  t.after(() => db.close());
  const [org, otherOrg, actor, colleague, stranger, client, site, secondSite, worker, crew, article, vehicle, spare, maintained] =
    Array.from({ length: 14 }, randomUUID);
  const day = '2026-03-25';
  const nextDay = '2026-03-26';
  await db.query("insert into public.organizations values ($1,'Prima'),($2,'Seconda')", [org, otherOrg]);
  await db.query("insert into auth.users values ($1,'uno@example.test',now()),($2,'due@example.test',now()),($3,'altro@example.test',now())",
    [actor, colleague, stranger]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active,profile_alias) values
    ($1,$2,'uno@example.test','coordinator',true,'Martina'),
    ($1,$3,'due@example.test','admin',true,null),
    ($4,$5,'altro@example.test','admin',true,'Altro')`, [org, actor, colleague, otherOrg, stranger]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Piazza Roma','Roma','active'),($1,$4,$3,'Via Torino','Roma','planned')`, [org, site, client, secondSite]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Luca','worker','active','{}','[]'),($1,$3,'Squadra Nord','crew','available','{"team_type":"internal"}','[]'),
    ($1,$4,'Avvitatore','article','active','{"category":"equipment","unit":"pz"}','[]'),
    ($1,$5,'Furgone','article','active','{"category":"vehicles"}','[]'),
    ($1,$6,'Camion','article','active','{"category":"vehicles"}','[]'),
    ($1,$7,'Autogru','article','active','{"category":"vehicles","maintenance_from":"2026-03-25","maintenance_to":"2026-03-26"}','[]')`,
    [org, worker, crew, article, vehicle, spare, maintained]);

  async function signIn(user) {
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
  }
  async function call(sql, parameters) {
    return (await db.query('select ' + sql + ' as result', parameters)).rows[0].result;
  }
  const write = payload => call('public.imprelio_programme_write_v2($1,$2)', [org, JSON.stringify(payload)]);
  const writeLegacy = payload => call('public.imprelio_programme_write($1,$2)', [org, JSON.stringify(payload)]);
  const read = () => call('public.imprelio_programme_week_v2($1,$2,$3)', [org, '2026-03-23', null]);
  const hours = (start_time, end_time) => ({ start_time, end_time });

  await signIn(actor);
  const existing = await call('public.imprelio_vehicle_assignment_write_v3($1,$2)', [org, JSON.stringify({
    action: 'save', id: randomUUID(), vehicle_id: vehicle, site_id: site, assignee_id: crew, expected_updated_at: null,
    periods: [{ start_date: day, end_date: day, ...hours('09:00','11:00') }],
  })]);
  assert.equal(existing.booked_by, 'Martina');
  await signIn(colleague);

  const booking = {
    action: 'vehicle_save', id: randomUUID(), vehicle_id: vehicle, site_id: secondSite, assignee_id: worker,
    work_date: day, expected_updated_at: null, add_staff: true, ...hours('10:00','12:00'),
  };
  await assert.rejects(write(booking), {
    code: '23P01', message: /Assegnato a Squadra Nord · Cantiere Piazza Roma · Prenotato da Martina · 25\/03\/2026 09:00–11:00/,
  });
  assert.equal((await read()).staff.length, 0);
  await assert.rejects(write({ ...booking, ...hours('11:00','12:00'), add_staff: false }), { code: 'P0002' });
  await assert.rejects(write({ ...booking, id: randomUUID(), vehicle_id: maintained }), { code: '23P01', message: /manutenzione/ });
  assert.equal((await read()).staff.length, 0);
  const scheduled = await write({ ...booking, ...hours('11:00','12:00') });
  assert.equal(scheduled.booked_by, 'due');
  assert.equal(scheduled.assignee_id, worker);
  const firstSlot = { start_date: day, end_date: day, ...hours('11:00','12:00') };
  assert.deepEqual((await read()).staff[0].periods, [firstSlot]);
  assert.deepEqual(scheduled.periods, [firstSlot]);
  assert.deepEqual(await write({ ...booking, ...hours('11:00','12:00') }), scheduled);

  const automatic = { ...booking, id: randomUUID(), vehicle_id: spare, assignee_id: null, add_staff: false, ...hours('15:00','16:00') };
  const autoBooked = await write(automatic);
  assert.equal(autoBooked.assignee_id, worker);
  assert.deepEqual(await write(automatic), autoBooked);
  assert.equal((await read()).vehicleAssignments.find(row => row.id === existing.id).booked_by, 'Martina');

  await signIn(actor);
  const moved = await write({
    ...booking, work_date: nextDay, previous_work_date: day, expected_updated_at: scheduled.updated_at, ...hours('13:00','16:00'),
  });
  assert.equal(moved.booked_by, 'due');
  assert.deepEqual(moved.periods, [{ start_date: nextDay, end_date: nextDay, ...hours('13:00','16:00') }]);
  assert.equal((await read()).vehicleAssignments.find(row => row.id === existing.id).periods[0].start_time, '09:00');
  await assert.rejects(write({ ...booking, ...hours('12:00','13:00'), work_date: nextDay,
    expected_updated_at: scheduled.updated_at }), { code: 'PT409' });

  const equipment = {
    action: 'equipment_save', id: randomUUID(), site_id: secondSite, assignee_id: worker, article_id: article, work_date: day,
    quantity: '2', expected_updated_at: null, ...hours('11:00','12:00'),
  };
  const allocated = await write(equipment);
  assert.equal(allocated.start_time, '11:00');
  assert.equal((await read()).equipment[0].end_time, '12:00');
  assert.deepEqual(await write(equipment), allocated);
  await assert.rejects(write({ ...equipment, start_time: '10:00', end_time: null }), { code: '22023' });
  await assert.rejects(write({ ...equipment, ...hours('10:00','12:00') }), { code: 'PT409' });
  await assert.rejects(writeLegacy({ action: 'equipment_remove', id: equipment.id, expected_updated_at: allocated.updated_at }), { code: 'PT409' });
  const edited = await write({
    ...equipment, work_date: nextDay, quantity: '3.500', ...hours('13:30','16:00'), expected_updated_at: allocated.updated_at,
  });
  assert.equal(edited.quantity, '3.500');
  assert.equal(edited.start_time, '13:30');
  assert.equal((await read()).equipment[0].work_date, nextDay);
  await write({ action: 'equipment_remove', id: equipment.id, expected_updated_at: edited.updated_at });
  await write({ action: 'vehicle_remove', id: moved.id, work_date: nextDay, expected_updated_at: moved.updated_at });
  assert.equal((await read()).vehicleAssignments.length, 2);
  assert.equal((await read()).equipment.length, 0);

  await signIn(stranger);
  await assert.rejects(read(), { code: '42501' });
  await assert.rejects(write(booking), { code: '42501' });
});
