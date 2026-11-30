import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { updateLocalOperation } from '../lib/operations-demo.ts';
import { readLocalSiteStaffAssignments } from '../lib/site-staff-assignments-demo.ts';
import { putSiteStaffDay, removeSiteStaffDay } from '../lib/site-staff-assignments.ts';
import { localVehicleAssignments, vehicleAssignmentsKey } from '../lib/vehicle-assignments.ts';
import { readLocalWeeklyEquipment, readLocalWeeklyProgram, writeLocalWeeklyProgram } from '../lib/weekly-program-demo.ts';
import { validateWeeklyProgramAction, weeklyEquipmentAvailable, weeklyProgramData, weeklyProgramSelection, weeklyVehicleIncludes } from '../lib/weekly-program.ts';

const today = '2026-11-30';
const dayTwo = '2026-12-01';
const dayThree = '2026-12-02';
const dayFour = '2026-12-03';

function localStorageForTest(t) {
  const values = new Map();
  const unwritable = new Set();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => {
        if (unwritable.has(key)) throw new Error('Spazio di prova esaurito');
        values.set(key, value);
      },
      removeItem: key => values.delete(key),
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { locks: { request: async (_key, callback) => callback() } },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
    if (navigatorBefore) Object.defineProperty(globalThis, 'navigator', navigatorBefore);
    else delete globalThis.navigator;
  });
  return unwritable;
}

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
    article_id: equipmentId, quantity: '3', expected_updated_at: null,
  };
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
  assert.equal(weeklyEquipmentAvailable(article, current.equipment, dayTwo), -1000n);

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
