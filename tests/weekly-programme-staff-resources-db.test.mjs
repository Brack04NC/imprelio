import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openReferenceSchema } from '../scripts/schema-di-riferimento.mjs';

test('Il Programma salva personale e risorse insieme e annulla tutto in caso di conflitto', async t => {
  // These legacy writer contracts were exposed through 074. New clients use v6.
  const db = await openReferenceSchema('202611180074');
  t.after(() => db.close());
  const [org, actor, outsider, client, site, otherSite, worker, crew, article, van, maintained, scaffold] = Array.from({ length: 12 }, randomUUID);
  const day = '2026-03-25';
  const nextDay = '2026-03-26';
  const lastDay = '2026-03-27';
  const time_slots = [{ start_time: '08:00', end_time: '12:00' }, { start_time: '13:00', end_time: '17:00' }];
  const periods = date => time_slots.map(slot => ({ start_date: date, end_date: date, ...slot }));
  await db.query("insert into public.organizations values ($1,'Azienda')", [org]);
  await db.query("insert into auth.users values ($1,'amministratore@example.test',now()),($2,'esterno@example.test',now())", [actor, outsider]);
  await db.query(`insert into public.organization_members (organization_id,user_id,email,role,active)
    values ($1,$2,'amministratore@example.test','admin',true)`, [org, actor]);
  await db.query("insert into public.clients (organization_id,id,name) values ($1,$2,'Cliente')", [org, client]);
  await db.query(`insert into public.sites (organization_id,id,client_id,name,city,status) values
    ($1,$2,$3,'Piazza Roma','Roma','active'),($1,$4,$3,'Via Torino','Roma','active')`, [org, site, client, otherSite]);
  await db.query(`insert into public.operation_records (organization_id,id,title,kind,status,fields,lines) values
    ($1,$2,'Operaio','worker','active','{}','[]'),
    ($1,$3,'Squadra esterna','crew','available','{"team_type":"external"}','[]'),
    ($1,$4,'Avvitatore','article','active','{"category":"equipment","unit":"pz"}','[]'),
    ($1,$5,'Furgone','article','active','{"category":"vehicles"}','[]'),
    ($1,$6,'Autogru','article','active','{"category":"vehicles","maintenance_from":"2026-03-26","maintenance_to":"2026-03-26"}','[]'),
    ($1,$7,'Ponteggio mobile','article','active','{"category":"equipment","unit":"pz"}','[]')`,
    [org, worker, crew, article, van, maintained, scaffold]);
  await db.exec('set role authenticated');
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor]);
  const call = (name, payload) => db.query(`select public.${name}($1,$2) as result`, [org, JSON.stringify(payload)]).then(r => r.rows[0].result);
  const write = payload => call('imprelio_programme_write_v4', payload);
  const read = () => db.query("select public.imprelio_programme_week_v3($1,'2026-03-23',null) as result", [org]).then(r => r.rows[0].result);
  const staff = (assignee_id, work_date = day) => ({
    action: 'staff_save', site_id: site, assignee_id, work_date, time_slots, expected_updated_at: null,
  });
  const equipment = { id: randomUUID(), assignee_id: worker, article_id: article, quantity: '2' };
  const vehicle = { id: randomUUID(), assignee_id: crew, vehicle_id: van };
  const bundle = { action: 'staff_with_resources', entries: [staff(worker), staff(crew)], equipment, vehicle };

  await assert.rejects(write({ ...bundle, entries: [staff(worker), staff(crew, nextDay)] }), { code: '22023' });
  await assert.rejects(write({ ...bundle, entries: [staff(worker), staff(worker)] }), { code: '22023' });
  await assert.rejects(write({ ...bundle, entries: [staff(worker)] }), { code: '22023' });
  await assert.rejects(write({ ...bundle, equipment: { ...equipment, expected_updated_at: null } }), { code: '22023' });
  await assert.rejects(write({ ...bundle, vehicle: undefined, equipment: undefined }), { code: '22023' });
  assert.equal((await read()).staff.length, 0);

  const saved = await write(bundle);
  assert.equal(saved.equipment.assignee_id, worker);
  assert.deepEqual(saved.equipment.time_slots, time_slots);
  assert.equal(saved.vehicle.assignee_id, crew);
  assert.deepEqual(saved.vehicle.periods, periods(day));
  assert.deepEqual(await write(bundle), saved);
  const before = await read();
  assert.equal(before.staff.length, 2);
  assert.equal(before.equipment.length, 1);
  assert.equal(before.vehicleAssignments.length, 1);

  const occupied = await call('imprelio_vehicle_assignment_write_v3', {
    action: 'save', id: randomUUID(), site_id: otherSite, vehicle_id: van,
    periods: [{ start_date: nextDay, end_date: nextDay }], expected_updated_at: null,
  });
  const snapshot = await read();
  await assert.rejects(write({ ...bundle, entries: [staff(worker, nextDay), staff(crew, nextDay)],
    equipment: { ...equipment, id: randomUUID() }, vehicle: { ...vehicle, id: randomUUID() },
  }), { code: '23P01', message: /Veicolo già prenotato/ });
  assert.deepEqual(await read(), snapshot);
  assert.equal(snapshot.vehicleAssignments.some(row => row.id === occupied.id && row.site_id === otherSite), true);
  await assert.rejects(write({ ...bundle, entries: [staff(crew, nextDay)], equipment: undefined,
    vehicle: { ...vehicle, id: randomUUID(), vehicle_id: maintained },
  }), { code: '23P01', message: /manutenzione/ });
  assert.deepEqual(await read(), snapshot);

  await assert.rejects(write({ ...bundle, entries: [staff(worker, nextDay)], vehicle: undefined,
    equipment: { ...equipment, id: randomUUID(), article_id: randomUUID() },
  }), { code: 'P0002' });
  assert.deepEqual(await read(), snapshot);
  await assert.rejects(write({ ...bundle, entries: [{ ...staff(worker), time_slots: [] }], vehicle: undefined,
    equipment: { ...equipment, id: randomUUID() },
  }), { code: 'PT409' });
  assert.deepEqual(await read(), snapshot);

  const addition = { ...bundle, entries: [{ ...staff(worker, lastDay), time_slots: [],
    expected_updated_at: before.staff.find(row => row.assignee_id === worker).updated_at }],
  equipment: { ...equipment, id: randomUUID() }, vehicle: undefined };
  const allDay = await write(addition);
  assert.equal(allDay.equipment.start_time, null);
  assert.equal(allDay.equipment.time_slots, null);
  assert.equal(allDay.vehicle, null);
  assert.equal((await read()).staff.some(row => row.assignee_id === worker &&
    row.periods.some(period => period.start_date === lastDay && period.start_time === undefined)), true);
  const allDayVehicle = await write({ ...bundle, entries: [{ ...staff(crew, lastDay), time_slots: [] }],
    vehicle: { ...vehicle, id: randomUUID() }, equipment: undefined });
  assert.equal(allDayVehicle.equipment, null);
  assert.deepEqual(allDayVehicle.vehicle.periods, [{ start_date: lastDay, end_date: lastDay }]);

  const multipleDay = '2026-03-28';
  const firstItem = { ...equipment, id: randomUUID() };
  const secondItem = { id: randomUUID(), assignee_id: crew, article_id: scaffold, quantity: '3' };
  const multiple = { action: 'staff_with_resources', entries: [staff(worker, multipleDay), staff(crew, multipleDay)],
    equipment_items: [firstItem, secondItem], vehicle: { ...vehicle, id: randomUUID() } };
  const writeMultiple = data => call('imprelio_programme_write_v5', data);
  const beforeMultiple = await read();
  await assert.rejects(writeMultiple({ ...multiple, equipment_items: [firstItem, { ...secondItem, article_id: randomUUID() }] }), { code: 'P0002' });
  await assert.rejects(writeMultiple({ ...multiple, equipment_items: [firstItem, { ...secondItem, assignee_id: outsider }] }), { code: '22023' });
  await assert.rejects(writeMultiple({ ...multiple, equipment_items: [firstItem, { ...firstItem, id: randomUUID() }] }), { code: '22023' });
  assert.deepEqual(await read(), beforeMultiple);
  const multiSaved = await writeMultiple(multiple);
  assert.deepEqual(multiSaved.equipment_items.map(row => [row.id, row.article_id, row.assignee_id, row.time_slots]),
    [[firstItem.id, article, worker, time_slots], [secondItem.id, scaffold, crew, time_slots]]);
  assert.deepEqual(multiSaved.vehicle.periods, periods(multipleDay));
  assert.deepEqual(await writeMultiple(multiple), multiSaved);

  const singleSlotDay = '2026-03-29';
  const singleSlot = { ...multiple, entries: [staff(worker, singleSlotDay), staff(crew, singleSlotDay)]
    .map(entry => ({ ...entry, time_slots: [time_slots[0]] })),
    equipment_items: [{ ...firstItem, id: randomUUID() }, { ...secondItem, id: randomUUID() }], vehicle: undefined };
  assert.deepEqual((await writeMultiple(singleSlot)).equipment_items.map(row => [row.start_time, row.end_time, row.time_slots]),
    [['08:00', '12:00', null], ['08:00', '12:00', null]]);

  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [outsider]);
  await assert.rejects(write(bundle), { code: '42501' });
  await assert.rejects(writeMultiple(multiple), { code: '42501' });
  await db.exec('reset role; set role anon');
  await assert.rejects(write(bundle), { code: '42501', message: /permission denied/ });
});
