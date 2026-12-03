import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { writeLocalAttendance } from '../lib/attendance-demo.ts';
import { writeLocalCrewMembership } from '../lib/crew-memberships-demo.ts';
import { writeLocalWorkspaceAction } from '../lib/demo-program-conflicts.ts';
import { getDemo } from '../lib/demo.ts';
import { localOperations, updateLocalOperation } from '../lib/operations-demo.ts';
import { ScheduleBlockError } from '../lib/schedule-block.ts';
import { parseScheduleConflict, ScheduleConflictError } from '../lib/schedule-conflicts.ts';
import { readLocalSiteStaffAssignments, siteStaffAssignmentsKey } from '../lib/site-staff-assignments-demo.ts';
import { putSiteStaffDay, removeSiteStaffDay } from '../lib/site-staff-assignments.ts';
import { localVehicleAssignments, vehicleAssignmentsKey } from '../lib/vehicle-assignments.ts';
import { readLocalWeeklyEquipment, readLocalWeeklyProgram, writeLocalWeeklyProgram } from '../lib/weekly-program-demo.ts';
import { validateWeeklyProgramAction, weeklyEquipmentAvailable, weeklyProgramData, weeklyProgramSelection, weeklyVehicleIncludes } from '../lib/weekly-program.ts';

const today = '2026-11-30';
const dayTwo = '2026-12-01';
const dayThree = '2026-12-02';
const dayFour = '2026-12-03';

function localStorageForTest(t, { withLocks = true, quota } = {}) {
  const values = new Map();
  const unwritable = new Set();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => {
        if (unwritable.has(key)) throw new Error('Spazio di prova esaurito');
        if (quota) {
          const used = [...values].reduce((size, [otherKey, stored]) => otherKey === key ? size : size + otherKey.length + stored.length, 0);
          if (used + key.length + value.length > quota.units) throw new DOMException('Spazio di prova esaurito', 'QuotaExceededError');
        }
        values.set(key, value);
      },
      removeItem: key => values.delete(key),
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: withLocks ? { locks: { request: async (_key, callback) => callback() } } : {},
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
    if (navigatorBefore) Object.defineProperty(globalThis, 'navigator', navigatorBefore);
    else delete globalThis.navigator;
  });
  return unwritable;
}

test('Le risorse abbinate accettano solo destinatari con lo stesso cantiere, giorno e orari', () => {
  const entry = {
    action: 'staff_save', site_id: randomUUID(), assignee_id: randomUUID(), work_date: dayTwo,
    expected_updated_at: null, start_time: '08:00', end_time: '12:00',
  };
  const second = {
    ...entry, assignee_id: randomUUID(), start_time: null, end_time: null,
    time_slots: [{ start_time: '08:00', end_time: '12:00' }],
  };
  const action = {
    action: 'staff_with_resources', entries: [entry, second],
    equipment: { id: randomUUID(), assignee_id: entry.assignee_id, article_id: randomUUID(), quantity: '2,5' },
    vehicle: { id: randomUUID(), assignee_id: second.assignee_id, vehicle_id: randomUUID() },
  };
  assert.equal(validateWeeklyProgramAction(action).equipment.quantity, '2.5');
  const secondEquipment = { ...action.equipment, id: randomUUID(), assignee_id: second.assignee_id };
  const multiple = { ...action, equipment: undefined, equipment_items: [action.equipment, secondEquipment] };
  assert.deepEqual(validateWeeklyProgramAction(multiple).equipment_items.map(item => item.quantity), ['2.5', '2.5']);
  assert.throws(() => validateWeeklyProgramAction({ ...multiple, equipment: action.equipment }), /sola lista/);
  assert.throws(() => validateWeeklyProgramAction({ ...multiple, equipment_items: [action.equipment,
    { ...secondEquipment, assignee_id: entry.assignee_id }] }), /sola riga/);
  assert.throws(() => validateWeeklyProgramAction({ ...action, equipment: undefined, vehicle: undefined }), /da abbinare/);
  assert.throws(() => validateWeeklyProgramAction({ ...action, entries: [entry, entry] }), /una sola volta/);
  assert.throws(() => validateWeeklyProgramAction({ ...action, vehicle: { ...action.vehicle, assignee_id: randomUUID() } }), /risorsa/);
  for (const mismatch of [{ site_id: randomUUID() }, { work_date: dayThree }, { time_slots: [{ start_time: '13:00', end_time: '17:00' }] }]) {
    assert.throws(() => validateWeeklyProgramAction({ ...action, entries: [entry, { ...second, ...mismatch }] }), /stesso cantiere/);
  }
});

test('Il Programma usa una settimana lunedì–domenica anche a cavallo di due anni', () => {
  const selected = weeklyProgramSelection('2027-01-01', today);
  assert.equal(selected.weekStart, '2026-12-28');
  assert.equal(selected.weekEnd, '2027-01-03');
  assert.equal(selected.days.length, 7);
  assert.equal(weeklyProgramSelection('data errata', today).weekStart, today);
  assert.equal(weeklyVehicleIncludes({ start_date: today, end_date: dayTwo, start_time: '22:00', end_time: '00:00' }, dayTwo), false);
});

test('Le variazioni giornaliere preservano le altre date del periodo e riuniscono i giorni adiacenti', () => {
  const intervals = [{ start_date: '2026-11-26', end_date: '2026-12-08' }];
  const divided = removeSiteStaffDay(intervals, dayThree);
  assert.deepEqual(divided, [{ start_date: '2026-11-26', end_date: dayTwo }, { start_date: dayFour, end_date: '2026-12-08' }]);
  assert.deepEqual(putSiteStaffDay(divided, dayThree), intervals);
  assert.deepEqual([dayThree, dayTwo, today].reduce((periods, day) => putSiteStaffDay(periods, day), []), [
    { start_date: today, end_date: dayThree },
  ]);
});

test('La pianificazione demo aggiorna la scheda cantiere, conserva l’attrezzatura da riassegnare e non muove le scorte', async t => {
  localStorageForTest(t);
  const initial = weeklyProgramData(readLocalWeeklyProgram(today, today), today);
  const [site, otherSite] = initial.sites;
  const [worker, coworker] = initial.assignees;
  const staff = (work_date, expected_updated_at = null) =>
    ({ action: 'staff_save', site_id: site.id, assignee_id: worker.id, work_date, expected_updated_at });

  await writeLocalWeeklyProgram(today, { action: 'staff_batch', entries: [staff(today), staff(dayTwo), staff(dayThree)] });
  assert.equal(readLocalSiteStaffAssignments(today, site.id).assignments.length, 1);
  let current = readLocalWeeklyProgram(today, today);
  const started = current.staff[0];
  assert.deepEqual(started.periods, [{ start_date: today, end_date: dayThree }]);
  await assert.rejects(writeLocalWeeklyProgram(today, { action: 'staff_batch', entries: [
    staff(dayFour, started.updated_at), { ...staff(dayFour), site_id: randomUUID() },
  ] }), /non è più disponibile/);
  assert.deepEqual(readLocalWeeklyProgram(today, today).staff, current.staff);

  // La persona è assegnata solo in questa settimana. L’aggiunta nella successiva usa una versione nulla.
  await writeLocalWeeklyProgram(today, staff('2026-12-07'));
  assert.equal(readLocalWeeklyProgram(today, '2026-12-07').staff[0].id, started.id);
  current = readLocalWeeklyProgram(today, today);
  const equipmentId = randomUUID();
  updateLocalOperation(today, {
    action: 'save', id: equipmentId, kind: 'article', title: 'Argano', status: 'active', site_id: null,
    record_date: null, fields: { category: 'equipment', unit: 'pz' }, lines: [], expected_updated_at: null,
  });
  updateLocalOperation(today, {
    action: 'save', id: randomUUID(), kind: 'movement', title: 'Arrivo argani', status: 'recorded', site_id: null,
    record_date: today, fields: { article_id: equipmentId, direction: 'in', quantity: '2' }, lines: [], expected_updated_at: null,
  });
  const equipment = {
    action: 'equipment_save', id: randomUUID(), work_date: dayTwo, site_id: site.id, assignee_id: worker.id,
    article_id: equipmentId, quantity: '2', expected_updated_at: null,
  };
  await assert.rejects(writeLocalWeeklyProgram(today, { ...equipment, quantity: '3' }),
    error => error instanceof ScheduleBlockError && error.block.reason === 'insufficient_stock');
  await writeLocalWeeklyProgram(today, equipment);
  await assert.rejects(writeLocalWeeklyProgram(today, { ...equipment, id: randomUUID() }), /già assegnata/);
  await writeLocalWeeklyProgram(today, { ...staff(dayTwo, current.staff[0].updated_at), action: 'staff_remove' });
  current = readLocalWeeklyProgram(today, today);
  assert.deepEqual(readLocalSiteStaffAssignments(today, site.id).assignments[0].periods, [
    { start_date: today, end_date: today }, { start_date: dayThree, end_date: dayThree },
    { start_date: '2026-12-07', end_date: '2026-12-07' },
  ]);
  assert.equal(current.equipment.length, 1);
  const article = current.articles.find(candidate => candidate.id === equipmentId);
  assert.equal(article.quantity, '2.000');
  assert.equal(weeklyEquipmentAvailable(article, current.equipment, dayTwo), 0n);

  const changedEquipment = {
    ...equipment, expected_updated_at: current.equipment[0].updated_at, site_id: otherSite.id, assignee_id: coworker.id,
    start_time: '10:00', end_time: '15:30',
  };
  await assert.rejects(writeLocalWeeklyProgram(today, changedEquipment), /Assegna prima/);
  await writeLocalWeeklyProgram(today, { ...staff(dayTwo), site_id: otherSite.id, assignee_id: coworker.id });
  await writeLocalWeeklyProgram(today, changedEquipment);
  const [bookedEquipment] = readLocalWeeklyEquipment();
  assert.equal(bookedEquipment.assignee_id, coworker.id);
  assert.equal(bookedEquipment.start_time, '10:00');
  assert.equal(bookedEquipment.end_time, '15:30');
});

test('Modificare il giorno e gli orari del personale preserva il resto del periodo', async t => {
  localStorageForTest(t);
  const initial = readLocalWeeklyProgram(today, today);
  const [site, destination] = initial.sites;
  const [worker, coworker] = initial.assignees;
  const base = { site_id: site.id, assignee_id: worker.id, expected_updated_at: null };
  await writeLocalWeeklyProgram(today, { action: 'staff_batch', entries: [today, dayTwo, dayThree].map(work_date => ({
    action: 'staff_save', ...base, work_date,
  })) });
  const previous = readLocalSiteStaffAssignments(today, site.id).assignments[0];
  const edit = {
    action: 'staff_edit', site_id: destination.id, assignee_id: coworker.id, work_date: dayFour,
    previous_site_id: site.id, previous_assignee_id: worker.id, previous_work_date: dayTwo,
    expected_updated_at: previous.updated_at, start_time: '08:00', end_time: '12:00',
  };
  assert.throws(() => validateWeeklyProgramAction({ ...edit, end_time: null }), /inizio e fine/);
  assert.throws(() => validateWeeklyProgramAction({ ...edit, end_time: '07:00' }), /successiva/);
  await writeLocalWeeklyProgram(today, edit);
  assert.deepEqual(readLocalSiteStaffAssignments(today, site.id).assignments[0].periods, [
    { start_date: today, end_date: today }, { start_date: dayThree, end_date: dayThree },
  ]);
  assert.deepEqual(readLocalSiteStaffAssignments(today, destination.id).assignments[0].periods, [
    { start_date: dayFour, end_date: dayFour, start_time: '08:00', end_time: '12:00' },
  ]);
  await assert.rejects(writeLocalWeeklyProgram(today, { ...edit, previous_work_date: today }), /cambiato/);
});

test('L’attrezzatura conta il picco di uso e riutilizza le quantità tra fasce adiacenti', () => {
  const article = { id: randomUUID(), quantity: '4.000' };
  const base = { article_id: article.id, work_date: dayTwo, quantity: '3' };
  const morning = { ...base, id: randomUUID(), start_time: '08:00', end_time: '12:00' };
  const afternoon = { ...base, id: randomUUID(), start_time: '12:00', end_time: '16:00' };
  const bookings = [morning, afternoon];
  assert.equal(weeklyEquipmentAvailable(article, bookings, dayTwo), 1000n);
  assert.equal(weeklyEquipmentAvailable(article, bookings, dayTwo, morning.id, morning), 4000n);
  const overlap = { ...base, id: randomUUID(), start_time: '11:00', end_time: '13:00' };
  assert.equal(weeklyEquipmentAvailable(article, [...bookings, overlap], dayTwo), -2000n);
});

test('Il veicolo e il personale aggiunto insieme rispettano le fasce e gli errori preservano i dati', async t => {
  const unwritable = localStorageForTest(t);
  const initial = readLocalWeeklyProgram(today, today);
  const [site, secondSite] = initial.sites;
  const [worker, coworker] = initial.assignees;
  const [vehicle] = initial.vehicles;
  const base = { action: 'vehicle_save', vehicle_id: vehicle.id, work_date: dayTwo, expected_updated_at: null, add_staff: true };
  const morning = {
    ...base, id: randomUUID(), site_id: site.id, assignee_id: worker.id, start_time: '08:00', end_time: '12:00',
  };
  await writeLocalWeeklyProgram(today, morning, 'Marco');
  const afternoon = {
    ...base, id: randomUUID(), site_id: secondSite.id, assignee_id: coworker.id, start_time: '12:00', end_time: '16:00',
  };
  await assert.rejects(writeLocalWeeklyProgram(today, { ...afternoon, start_time: '11:30' }, 'Anna'),
    error => /già assegnato/.test(error.message) && error.message.includes(worker.title) && error.message.includes('Marco'));
  assert.equal(readLocalSiteStaffAssignments(today, secondSite.id).assignments.length, 0);
  unwritable.add(vehicleAssignmentsKey);
  await assert.rejects(writeLocalWeeklyProgram(today, afternoon, 'Anna'), /Spazio di prova esaurito/);
  assert.equal(readLocalSiteStaffAssignments(today, secondSite.id).assignments.length, 0);
  unwritable.delete(vehicleAssignmentsKey);
  await writeLocalWeeklyProgram(today, afternoon, 'Anna');
  const assignment = localVehicleAssignments(today).find(row => row.id === afternoon.id);
  assert.equal(assignment.booked_by, 'Anna');
  assert.deepEqual(readLocalSiteStaffAssignments(today, secondSite.id).assignments[0].periods, assignment.periods);
  await writeLocalWeeklyProgram(today, {
    ...afternoon, work_date: dayThree, previous_work_date: dayTwo, expected_updated_at: assignment.updated_at,
  }, 'Luca');
  const moved = localVehicleAssignments(today).find(row => row.id === afternoon.id);
  assert.equal(moved.booked_by, 'Anna');
  assert.equal(moved.periods[0].start_date, dayThree);
});

test('Più fasce si salvano e si modificano insieme per personale, attrezzature e veicoli', async t => {
  localStorageForTest(t);
  const initial = readLocalWeeklyProgram(today, today);
  const [site] = initial.sites;
  const [worker] = initial.assignees;
  const slots = [{ start_time: '08:00', end_time: '12:00' }, { start_time: '13:00', end_time: '17:00' }];
  const target = { site_id: site.id, assignee_id: worker.id, work_date: dayTwo };
  await writeLocalWeeklyProgram(today, { action: 'staff_save', ...target, expected_updated_at: null, time_slots: slots });
  let person = readLocalSiteStaffAssignments(today, site.id).assignments[0];
  assert.deepEqual(person.periods, slots.map(slot => ({ start_date: dayTwo, end_date: dayTwo, ...slot })));
  await writeLocalWeeklyProgram(today, { action: 'staff_save', ...target, work_date: dayThree, expected_updated_at: person.updated_at });
  person = readLocalSiteStaffAssignments(today, site.id).assignments[0];
  await writeLocalWeeklyProgram(today, {
    action: 'staff_edit', ...target, previous_site_id: site.id, previous_assignee_id: worker.id, previous_work_date: dayTwo,
    expected_updated_at: person.updated_at, time_slots: [{ start_time: '09:00', end_time: '12:00' }, slots[1]],
  });
  person = readLocalSiteStaffAssignments(today, site.id).assignments[0];
  assert.equal(person.periods.length, 3);
  assert.equal(person.periods[0].start_time, '09:00');
  assert.deepEqual(person.periods[2], { start_date: dayThree, end_date: dayThree });
  const [vehicle] = initial.vehicles;
  const vehicleId = randomUUID();
  await writeLocalWeeklyProgram(today, { action: 'vehicle_save', ...target, id: vehicleId, vehicle_id: vehicle.id,
    time_slots: slots, expected_updated_at: null }, 'Collega');
  const vehicleBooking = localVehicleAssignments(today).find(row => row.id === vehicleId);
  assert.deepEqual(vehicleBooking.periods, slots.map(slot => ({ start_date: dayTwo, end_date: dayTwo, ...slot })));
  assert.equal(vehicleBooking.booked_by, 'Collega');
  await writeLocalWeeklyProgram(today, { action: 'vehicle_save', ...target, id: vehicleId, vehicle_id: vehicle.id,
    time_slots: [slots[0]], expected_updated_at: vehicleBooking.updated_at });
  assert.equal(localVehicleAssignments(today).find(row => row.id === vehicleId).periods.length, 1);
  const articleId = demoEquipment(today);
  await writeLocalWeeklyProgram(today, { action: 'equipment_save', ...target, id: randomUUID(), article_id: articleId,
    quantity: '2', time_slots: slots, expected_updated_at: null });
  const [booking] = readLocalWeeklyEquipment();
  assert.deepEqual(booking.time_slots, slots);
  assert.equal(booking.start_time, slots[0].start_time);
  const article = { id: articleId, quantity: '3.000' };
  assert.equal(weeklyEquipmentAvailable(article, [booking], dayTwo, undefined, { start_time: '12:00', end_time: '13:00' }), 3000n);
  assert.equal(weeklyEquipmentAvailable(article, [booking], dayTwo, undefined, { time_slots: slots }), 1000n);
  const lunch = { ...booking, id: randomUUID(), quantity: '3', start_time: '12:00', end_time: '13:00', time_slots: null };
  assert.equal(weeklyEquipmentAvailable(article, [lunch], dayTwo, undefined, { time_slots: slots }), 3000n);
  assert.throws(() => validateWeeklyProgramAction({ action: 'staff_save', ...target, expected_updated_at: null,
    time_slots: [slots[0], { start_time: '11:00', end_time: '14:00' }] }), /sovrapporsi/);
  assert.throws(() => validateWeeklyProgramAction({ action: 'staff_save', ...target, expected_updated_at: null,
    time_slots: slots, start_time: '08:00', end_time: '12:00' }), /sostituiscono/);
});

test('Il personale della demo salva insieme le risorse facoltative e ripristina i dati dopo un errore', async t => {
  const unwritable = localStorageForTest(t);
  const initial = readLocalWeeklyProgram(today, today);
  const [site, otherSite] = initial.sites;
  const worker = initial.assignees.find(row => row.kind === 'worker');
  const crew = initial.assignees.find(row => row.kind === 'crew');
  const [vehicle] = initial.vehicles;
  const articleId = demoEquipment(today);
  const existingBooking = {
    action: 'vehicle_save', id: randomUUID(), site_id: otherSite.id, assignee_id: worker.id, vehicle_id: vehicle.id,
    work_date: dayTwo, start_time: '09:00', end_time: '11:00', expected_updated_at: null, add_staff: true,
  };
  await writeLocalWeeklyProgram(today, existingBooking, 'Marco');
  const slots = [{ start_time: '08:00', end_time: '12:00' }, { start_time: '14:00', end_time: '16:00' }];
  const entries = [worker, crew].map(person => ({ action: 'staff_save', site_id: site.id, assignee_id: person.id,
    work_date: dayTwo, time_slots: slots, expected_updated_at: null }));
  const bundle = {
    action: 'staff_with_resources', entries,
    equipment_items: [{ id: randomUUID(), assignee_id: crew.id, article_id: articleId, quantity: '2' },
      { id: randomUUID(), assignee_id: worker.id, article_id: articleId, quantity: '1' }],
    vehicle: { id: randomUUID(), assignee_id: worker.id, vehicle_id: vehicle.id },
  };
  const before = readLocalWeeklyProgram(today, today);
  await assert.rejects(writeLocalWeeklyProgram(today, bundle, 'Anna'), /già assegnato.*Prenotato da Marco/);
  assert.deepEqual(readLocalWeeklyProgram(today, today), before);

  const existing = before.vehicleAssignments.find(row => row.id === existingBooking.id);
  await writeLocalWeeklyProgram(today, { action: 'vehicle_remove', id: existing.id, work_date: dayTwo,
    expected_updated_at: existing.updated_at });
  const priorStaff = before.staff.find(row => row.site_id === otherSite.id && row.assignee_id === worker.id);
  await writeLocalWeeklyProgram(today, { action: 'staff_remove', site_id: otherSite.id, assignee_id: worker.id,
    work_date: dayTwo, expected_updated_at: priorStaff.updated_at });
  const available = readLocalWeeklyProgram(today, today);
  unwritable.add(vehicleAssignmentsKey);
  await assert.rejects(writeLocalWeeklyProgram(today, bundle, 'Anna'), /Spazio di prova esaurito/);
  assert.deepEqual(readLocalWeeklyProgram(today, today), available);
  unwritable.delete(vehicleAssignmentsKey);

  await assert.rejects(writeLocalWeeklyProgram(today, { ...bundle, equipment_items: [bundle.equipment_items[0],
    { ...bundle.equipment_items[1], article_id: randomUUID() }] }, 'Anna'),
  error => error instanceof ScheduleBlockError && error.block.reason === 'unavailable' && error.block.resource_kind === 'equipment');
  assert.deepEqual(readLocalWeeklyProgram(today, today), available);

  await writeLocalWeeklyProgram(today, bundle, 'Anna');
  const saved = readLocalWeeklyProgram(today, today);
  const staff = readLocalSiteStaffAssignments(today, site.id).assignments;
  const expectedPeriods = slots.map(slot => ({ start_date: dayTwo, end_date: dayTwo, ...slot }));
  assert.equal(staff.length, 2);
  for (const assignment of staff) assert.deepEqual(assignment.periods, expectedPeriods);
  assert.equal(saved.equipment.length, 2);
  const equipment = saved.equipment.find(row => row.assignee_id === crew.id);
  assert.equal(equipment.assignee_id, crew.id);
  assert.deepEqual(equipment.time_slots, slots);
  assert.equal(saved.articles.find(row => row.id === articleId).quantity, '3.000');
  const [booking] = saved.vehicleAssignments;
  assert.equal(booking.assignee_id, worker.id);
  assert.equal(booking.booked_by, 'Anna');
  assert.deepEqual(booking.periods, expectedPeriods);
  await writeLocalWeeklyProgram(today, bundle, 'Anna');
  assert.deepEqual(readLocalWeeklyProgram(today, today), saved);
});

test('Un’assegnazione composta non salva il veicolo quando le fasce del personale sono cambiate', async t => {
  localStorageForTest(t);
  const { sites: [site], assignees: [worker, coworker], vehicles: [vehicle] } = readLocalWeeklyProgram(today, today);
  const staff = { action: 'staff_save', work_date: dayTwo, site_id: site.id, assignee_id: worker.id, expected_updated_at: null };
  await writeLocalWeeklyProgram(today, { ...staff, start_time: '08:00', end_time: '12:00' });
  const before = readLocalWeeklyProgram(today, today);
  await assert.rejects(writeLocalWeeklyProgram(today, { action: 'staff_with_resources', entries: [staff, { ...staff, assignee_id: coworker.id }],
    vehicle: { id: randomUUID(), assignee_id: worker.id, vehicle_id: vehicle.id } }), /cambiato/);
  assert.deepEqual(readLocalWeeklyProgram(today, today), before);
});

test('La demo senza Web Locks ripristina i periodi precedenti quando esaurisce lo spazio', async t => {
  const quota = { units: Infinity };
  localStorageForTest(t, { withLocks: false, quota });
  const { sites: [site], assignees: [person], vehicles: [vehicle] } = readLocalWeeklyProgram(today, today);
  const staff = { action: 'staff_save', site_id: site.id, assignee_id: person.id, expected_updated_at: null };
  await writeLocalWeeklyProgram(today, { action: 'staff_batch', entries: [{ ...staff, work_date: today }, { ...staff, work_date: dayThree }] });
  const previous = localStorage.getItem(siteStaffAssignmentsKey);
  quota.units = siteStaffAssignmentsKey.length + previous.length;
  const input = {
    action: 'staff_with_resources', entries: [{ ...staff, work_date: dayTwo }],
    vehicle: { id: randomUUID(), assignee_id: person.id, vehicle_id: vehicle.id },
  };
  await assert.rejects(writeLocalWeeklyProgram(today, input), { name: 'QuotaExceededError' });
  assert.equal(localStorage.getItem(siteStaffAssignmentsKey), previous);
  assert.equal(localStorage.getItem(vehicleAssignmentsKey), null);
  quota.units = Infinity;
  await writeLocalWeeklyProgram(today, input);
  assert.ok(localStorage.getItem(siteStaffAssignmentsKey).length < previous.length);
  assert.equal(localVehicleAssignments(today).find(row => row.id === input.vehicle.id).site_id, site.id);
});

test('Le fasce del Programma rispettano il cambio dell’ora italiano per tutte le risorse', () => {
  const target = { site_id: randomUUID(), assignee_id: randomUUID(), expected_updated_at: null };
  const staff = { action: 'staff_save', ...target };
  const equipment = { action: 'equipment_save', ...target, id: randomUUID(), article_id: randomUUID(), quantity: '1' };
  const vehicle = { action: 'vehicle_save', ...target, id: randomUUID(), vehicle_id: randomUUID() };
  for (const action of [staff, equipment, vehicle]) {
    for (const work_date of ['2027-03-28', '2027-10-31']) {
      assert.throws(() => validateWeeklyProgramAction({ ...action, work_date,
        time_slots: [{ start_time: '02:15', end_time: '03:30' }] }), /cambio dell’ora/);
      assert.throws(() => validateWeeklyProgramAction({ ...action, work_date,
        start_time: '02:15', end_time: '03:30' }), /cambio dell’ora/);
    }
    assert.doesNotThrow(() => validateWeeklyProgramAction({ ...action, work_date: '2027-03-28',
      time_slots: [{ start_time: '03:15', end_time: '04:30' }] }));
  }
  assert.throws(() => validateWeeklyProgramAction({ action: 'staff_batch', entries: [{ ...staff,
    work_date: '2027-03-28', time_slots: [{ start_time: '01:15', end_time: '02:15' }] }] }), /cambio dell’ora/);
});

function calendarAction(site_id, extra = {}) {
  return {
    action: 'job', id: randomUUID(), site_id, due_date: dayTwo,
    kind: 'assembly', status: 'scheduled', zone: '', notes: '', time: '10:00', end_time: '11:00', ...extra,
  };
}

function demoEquipment(today, quantity = '3') {
  const id = randomUUID();
  updateLocalOperation(today, { action: 'save', id, kind: 'article', title: 'Martello', status: 'active', site_id: null,
    record_date: null, fields: { category: 'equipment', unit: 'pz' }, lines: [], expected_updated_at: null });
  updateLocalOperation(today, { action: 'save', id: randomUUID(), kind: 'movement', title: 'Carico martelli', status: 'recorded', site_id: null,
    record_date: today, fields: { article_id: id, quantity, direction: 'in' }, lines: [], expected_updated_at: null });
  return id;
}

async function warning(attempt) {
  let payload;
  await assert.rejects(attempt, error => {
    assert.ok(error instanceof ScheduleConflictError);
    payload = parseScheduleConflict(error.conflict);
    assert.ok(payload);
    return true;
  });
  return payload;
}

test('La demo blocca gli impegni effettivi tra Calendario e Programma e tra interventi', async t => {
  localStorageForTest(t);
  const { sites: [site, destination, thirdSite], assignees, vehicles: [vehicle] } = readLocalWeeklyProgram(today, today);
  const crew = assignees.find(row => row.kind === 'crew');
  const worker = assignees.find(row => row.kind === 'worker');
  const equipmentId = demoEquipment(today);
  writeLocalCrewMembership(today, { action: 'save', id: randomUUID(), crew_id: crew.id, person_id: worker.id,
    start_date: today, end_date: dayTwo, expected_updated_at: null });
  const forCrew = { action: 'staff_save', site_id: site.id, assignee_id: crew.id,
    work_date: dayTwo, start_time: '08:00', end_time: '12:00', expected_updated_at: null };
  await writeLocalWeeklyProgram(today, { action: 'staff_with_resources', entries: [forCrew],
    equipment: { id: randomUUID(), assignee_id: crew.id, article_id: equipmentId, quantity: '1' },
    vehicle: { id: randomUUID(), assignee_id: crew.id, vehicle_id: vehicle.id } });
  const job = calendarAction(destination.id, {
    assignee_ids: [worker.id], equipment_ids: [equipmentId], vehicle_ids: [vehicle.id],
  });
  const occupied = error => error instanceof ScheduleBlockError && error.block.reason === 'occupied';
  await assert.rejects(writeLocalWorkspaceAction(today, { ...job, confirm_conflicts: 'a'.repeat(32) }),
    error => occupied(error) && error.block.resource_name === worker.title && error.block.site_title === site.name);
  assert.equal(getDemo(today).jobs.some(row => row.id === job.id), false);
  await assert.rejects(writeLocalWeeklyProgram(today, { ...forCrew, assignee_id: worker.id, site_id: thirdSite.id }), occupied);
  await assert.rejects(writeLocalWeeklyProgram(today, { ...forCrew, assignee_id: worker.id }), occupied);
  const sameSite = { ...job, site_id: site.id };
  await writeLocalWorkspaceAction(today, sameSite);
  await assert.rejects(writeLocalWorkspaceAction(today, { ...sameSite, id: randomUUID() }), occupied);
  await writeLocalWorkspaceAction(today, { ...sameSite, notes: 'Accesso dal retro' });
  assert.equal(getDemo(today).jobs.find(row => row.id === job.id).notes, 'Accesso dal retro');
  await writeLocalWorkspaceAction(today, { ...job, id: randomUUID(), time: '12:00', end_time: '13:00' });
});

test('Le assegnazioni composte del Programma rispettano gli impegni del Calendario', async t => {
  localStorageForTest(t, { withLocks: false });
  const { sites: [origin, destination], assignees: [person], vehicles: [vehicle] } = readLocalWeeklyProgram(today, today);
  const equipmentId = demoEquipment(today);
  const job = calendarAction(origin.id, { assignee_ids: [person.id], equipment_ids: [equipmentId], vehicle_ids: [vehicle.id] });
  await writeLocalWorkspaceAction(today, job);
  const entry = { action: 'staff_save', site_id: destination.id, assignee_id: person.id,
    work_date: dayTwo, start_time: '10:00', end_time: '11:00', expected_updated_at: null };
  const action = { action: 'staff_with_resources', entries: [entry],
    equipment: { id: randomUUID(), assignee_id: person.id, article_id: equipmentId, quantity: '1' },
    vehicle: { id: randomUUID(), assignee_id: person.id, vehicle_id: vehicle.id } };
  const before = readLocalWeeklyProgram(today, today);
  await assert.rejects(writeLocalWeeklyProgram(today, { ...action, confirm_conflicts: 'a'.repeat(32) }),
    error => error instanceof ScheduleBlockError && error.block.reason === 'occupied' && error.block.site_title === origin.name);
  assert.deepEqual(readLocalWeeklyProgram(today, today), before);
  await writeLocalWeeklyProgram(today, { ...action, entries: [{ ...entry, start_time: '11:00', end_time: '12:00' }] });
  assert.equal(readLocalWeeklyProgram(today, today).equipment.length, 1);
  assert.equal(readLocalWeeklyEquipment()[0].confirm_conflicts, undefined);
});

test('La manutenzione del veicolo blocca il Calendario anche con conferma e lascia modificare le note esistenti', async t => {
  localStorageForTest(t);
  const { sites: [site], vehicles: [vehicle] } = readLocalWeeklyProgram(today, today);
  const job = calendarAction(site.id, { vehicle_ids: [vehicle.id] });
  await writeLocalWorkspaceAction(today, job);
  const record = localOperations(today, 'magazzino').find(row => row.id === vehicle.id);
  const { archived: _, updated_at, ...vehicleDetails } = record;
  updateLocalOperation(today, { ...vehicleDetails, action: 'save', expected_updated_at: updated_at,
    fields: { ...record.fields, maintenance_from: dayTwo, maintenance_to: dayTwo } });
  await writeLocalWorkspaceAction(today, { ...job, notes: 'Nota aggiunta durante il fermo' });
  await assert.rejects(writeLocalWorkspaceAction(today, { ...job, time: '11:00', end_time: '12:00', confirm_conflicts: 'a'.repeat(32) }),
    error => error instanceof ScheduleBlockError && error.block.reason === 'maintenance');
  assert.equal(getDemo(today).jobs.find(row => row.id === job.id).time, job.time);
});

test('La demo distingue le assenze totali e parziali anche per i membri di una squadra', async t => {
  localStorageForTest(t);
  const { sites: [site, destination], assignees, vehicles: [vehicle] } = readLocalWeeklyProgram(today, today);
  const crew = assignees.find(row => row.kind === 'crew');
  const worker = assignees.find(row => row.kind === 'worker');
  const equipmentId = demoEquipment(today);
  writeLocalCrewMembership(today, { action: 'save', id: randomUUID(), crew_id: crew.id, person_id: worker.id,
    start_date: today, end_date: '2026-12-05', expected_updated_at: null });
  const entry = { action: 'staff_save', site_id: site.id, assignee_id: crew.id, work_date: dayTwo,
    start_time: '10:00', end_time: '11:00', expected_updated_at: null };
  await writeLocalWeeklyProgram(today, entry);
  const kinds = ['vacation', 'leave', 'sick', 'rest', 'other'];
  for (const [index, kind] of kinds.entries()) {
    const work_date = '2026-12-0' + (index + 1);
    writeLocalAttendance(today, { action: 'save', id: randomUUID(), person_id: worker.id, work_date, kind,
      start_time: index % 2 === 0 ? null : '09:30', end_time: index % 2 === 0 ? null : '10:30',
      workplace: null, site_id: null });
    const job = calendarAction(destination.id, { due_date: work_date, assignee_ids: [crew.id], confirm_conflicts: 'a'.repeat(32) });
    if (index % 2 === 0) {
      await assert.rejects(writeLocalWorkspaceAction(today, job), error => error instanceof ScheduleBlockError
        && error.block.reason === 'absence' && error.block.absence_kind === kind && error.block.resource_name === worker.title);
    } else {
      const notice = await warning(writeLocalWorkspaceAction(today, job));
      const [overlap] = notice.conflicts;
      assert.deepEqual([overlap.source, overlap.resource_title, overlap.absence_kind, overlap.start_time, overlap.end_time],
        ['absence', worker.title, kind, '10:00', '10:30']);
      assert.deepEqual(overlap.available_slots, [{ start_time: '10:30', end_time: '11:00' }]);
      await writeLocalWorkspaceAction(today, { ...job, confirm_conflicts: notice.token });
    }
  }
  const { action: _, ...target } = entry;
  for (const asset of [{ action: 'equipment_save', article_id: equipmentId, quantity: '1' },
    { action: 'vehicle_save', vehicle_id: vehicle.id }]) {
    await assert.rejects(writeLocalWeeklyProgram(today, { ...target, ...asset, id: randomUUID() }),
      error => error instanceof ScheduleBlockError && error.block.reason === 'absence' && error.block.absence_kind === 'vacation');
  }
  await assert.rejects(writeLocalWeeklyProgram(today, { ...entry, site_id: destination.id }),
    error => error instanceof ScheduleBlockError && error.block.reason === 'absence' && error.block.absence_kind === 'vacation');
});

test('La conferma della demo conserva l’esclusione oraria della singola persona nel Calendario e nel Programma', async t => {
  localStorageForTest(t);
  const { sites: [site, destination], assignees } = readLocalWeeklyProgram(today, today);
  const crew = assignees.find(row => row.kind === 'crew');
  const worker = assignees.find(row => row.kind === 'worker');
  const colleague = assignees.find(row => row.kind === 'employee');
  writeLocalCrewMembership(today, { action: 'save', id: randomUUID(), crew_id: crew.id, person_id: worker.id,
    start_date: today, end_date: null, expected_updated_at: null });
  const absence = { action: 'save', id: randomUUID(), person_id: worker.id, work_date: dayTwo,
    kind: 'leave', start_time: '10:00', end_time: '11:00', workplace: null, site_id: null };
  writeLocalAttendance(today, absence);
  const job = calendarAction(site.id, { time: '08:00', end_time: '12:00', assignee_ids: [crew.id, colleague.id] });
  const first = await warning(writeLocalWorkspaceAction(today, job));
  assert.equal(getDemo(today).jobs.some(row => row.id === job.id), false);
  writeLocalAttendance(today, { ...absence, start_time: '10:30', end_time: '11:15' });
  const changed = await warning(writeLocalWorkspaceAction(today, { ...job, confirm_conflicts: first.token }));
  assert.notEqual(changed.token, first.token);
  assert.deepEqual(changed.conflicts[0].available_slots, [
    { start_time: '08:00', end_time: '10:30' }, { start_time: '11:15', end_time: '12:00' },
  ]);
  await writeLocalWorkspaceAction(today, { ...job, confirm_conflicts: changed.token });
  assert.deepEqual(getDemo(today).jobs.find(row => row.id === job.id).assignee_ids, [crew.id, colleague.id]);
  writeLocalAttendance(today, { action: 'remove', id: absence.id });
  await writeLocalWorkspaceAction(today, { ...job, notes: 'Il collega rimane sul posto' });

  const openGap = calendarAction(destination.id, { time: '10:30', end_time: '11:15', assignee_ids: [worker.id] });
  await writeLocalWorkspaceAction(today, openGap);
  const occupied = error => error instanceof ScheduleBlockError && error.block.reason === 'occupied';
  await assert.rejects(writeLocalWorkspaceAction(today, { ...openGap, id: randomUUID(), assignee_ids: [colleague.id] }), occupied);
  await assert.rejects(writeLocalWorkspaceAction(today, { ...openGap, id: randomUUID(), time: '09:00', end_time: '10:00' }), occupied);

  const nextAbsence = { ...absence, id: randomUUID(), work_date: dayThree, start_time: '09:00', end_time: '10:00' };
  writeLocalAttendance(today, nextAbsence);
  const staffing = { action: 'staff_save', site_id: site.id, assignee_id: worker.id, work_date: dayThree,
    start_time: '08:00', end_time: '12:00', expected_updated_at: null };
  const programmeNotice = await warning(writeLocalWeeklyProgram(today, staffing));
  await writeLocalWeeklyProgram(today, { ...staffing, confirm_conflicts: programmeNotice.token });
  const stored = readLocalWeeklyProgram(today, today).staff.find(row => row.assignee_id === worker.id && row.site_id === site.id);
  assert.equal(stored.periods[0].start_time, '08:00');
  assert.equal(stored.periods[0].end_time, '12:00');
  writeLocalAttendance(today, { action: 'remove', id: nextAbsence.id });
  await writeLocalWorkspaceAction(today, calendarAction(destination.id, {
    due_date: dayThree, time: '09:00', end_time: '10:00', assignee_ids: [worker.id],
  }));
  await assert.rejects(writeLocalWorkspaceAction(today, calendarAction(destination.id, {
    due_date: dayThree, time: '08:00', end_time: '09:00', assignee_ids: [worker.id],
  })), occupied);
});

test('La demo calcola la disponibilità simultanea senza raddoppiare la stessa dotazione di cantiere', async t => {
  localStorageForTest(t);
  const { sites: [site, destination], assignees: [person] } = readLocalWeeklyProgram(today, today);
  const equipmentId = demoEquipment(today, '1');
  const schedule = { action: 'staff_save', site_id: site.id, assignee_id: person.id, work_date: dayTwo,
    start_time: '08:00', end_time: '12:00', expected_updated_at: null };
  await writeLocalWeeklyProgram(today, { action: 'staff_with_resources', entries: [schedule],
    equipment: { id: randomUUID(), assignee_id: person.id, article_id: equipmentId, quantity: '1' } });
  const sameSite = calendarAction(site.id, { equipment_ids: [equipmentId] });
  await writeLocalWorkspaceAction(today, sameSite);
  // The Calendar intervention may be moved without consuming an additional unit.
  await writeLocalWorkspaceAction(today, { ...sameSite, time: '09:00', end_time: '11:00' });
  const secondSite = calendarAction(destination.id, { equipment_ids: [equipmentId], confirm_conflicts: 'a'.repeat(32) });
  await assert.rejects(writeLocalWorkspaceAction(today, secondSite), error => error instanceof ScheduleBlockError
    && error.block.reason === 'insufficient_stock' && error.block.resource_kind === 'equipment');
  await writeLocalWorkspaceAction(today, { ...secondSite, time: '12:00', end_time: '13:00' });
});

test('Un veicolo fuori uso resta indisponibile nel Calendario e nel Programma', async t => {
  localStorageForTest(t);
  const { sites: [site], assignees: [person], vehicles: [vehicle] } = readLocalWeeklyProgram(today, today);
  const record = localOperations(today, 'magazzino').find(row => row.id === vehicle.id);
  const { archived: _, updated_at, ...vehicleDetails } = record;
  updateLocalOperation(today, { ...vehicleDetails, action: 'save', status: 'inactive', expected_updated_at: updated_at });
  const unavailable = error => error instanceof ScheduleBlockError
    && error.block.resource_kind === 'vehicle' && error.block.reason === 'unavailable' && error.block.resource_name === vehicle.title;
  await assert.rejects(writeLocalWorkspaceAction(today, calendarAction(site.id, { vehicle_ids: [vehicle.id] })), unavailable);
  await assert.rejects(writeLocalWeeklyProgram(today, {
    action: 'vehicle_save', id: randomUUID(), site_id: site.id, work_date: dayTwo,
    vehicle_id: vehicle.id, assignee_id: person.id, add_staff: true, expected_updated_at: null,
  }), unavailable);
  assert.equal(readLocalWeeklyProgram(today, today).staff.length, 0);
});

test('Lo stato del personale blocca le modifiche agli orari e un’assenza registrata ha precedenza', async t => {
  localStorageForTest(t);
  const { sites: [site], assignees } = readLocalWeeklyProgram(today, today);
  const worker = assignees.find(row => row.kind === 'worker');
  const crew = assignees.find(row => row.kind === 'crew');
  const job = calendarAction(site.id, { assignee_ids: [worker.id] });
  const crewJob = calendarAction(site.id, { assignee_ids: [crew.id] });
  await writeLocalWorkspaceAction(today, job);
  await writeLocalWorkspaceAction(today, crewJob); // Squadra impegnata, ancora assegnabile.
  writeLocalAttendance(today, { action: 'save', id: randomUUID(), person_id: worker.id, work_date: dayTwo,
    kind: 'leave', start_time: '10:00', end_time: '11:00', workplace: null, site_id: null });
  function setStatus(id, status) {
    const { archived: _, updated_at, ...data } = localOperations(today, 'personale').find(row => row.id === id);
    updateLocalOperation(today, { ...data, action: 'save', status, expected_updated_at: updated_at });
  }
  setStatus(worker.id, 'on_leave');
  setStatus(crew.id, 'unavailable');
  await writeLocalWorkspaceAction(today, { ...job, notes: 'Nota senza cambiare la pianificazione' });
  await assert.rejects(writeLocalWorkspaceAction(today, { ...job, time: '10:15' }), error => error instanceof ScheduleBlockError
    && error.block.reason === 'absence' && error.block.absence_kind === 'leave');
  const unavailable = name => error => error instanceof ScheduleBlockError
    && error.block.reason === 'unavailable' && error.block.resource_name === name;
  await assert.rejects(writeLocalWorkspaceAction(today, { ...job, time: '12:00', end_time: '13:00' }), unavailable(worker.title));
  await assert.rejects(writeLocalWorkspaceAction(today, { ...crewJob, time: '12:00', end_time: '13:00' }), unavailable(crew.title));
  await assert.rejects(writeLocalWeeklyProgram(today, { action: 'staff_save', site_id: site.id, assignee_id: worker.id,
    work_date: dayTwo, start_time: '12:00', end_time: '13:00', expected_updated_at: null }), unavailable(worker.title));
  updateLocalOperation(today, { action: 'archive', id: worker.id, kind: 'worker' });
  await assert.rejects(writeLocalWorkspaceAction(today, { ...job, time: '10:15' }), unavailable(worker.title));
});
