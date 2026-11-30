import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { updateLocalOperation } from '../lib/operations-demo.ts';
import { readLocalSiteStaffAssignments } from '../lib/site-staff-assignments-demo.ts';
import { readLocalWeeklyEquipment, readLocalWeeklyProgram, writeLocalWeeklyProgram } from '../lib/weekly-program-demo.ts';
import { updateWeeklyStaffDays, weeklyEquipmentAvailable, weeklyProgramData, weeklyProgramSelection, weeklyVehicleIncludes } from '../lib/weekly-program.ts';

const today = '2026-11-30';
const dayTwo = '2026-12-01';
const dayThree = '2026-12-02';
const dayFour = '2026-12-03';

function localStorageForTest(t) {
  const values = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const navigatorBefore = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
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
  const divided = updateWeeklyStaffDays(intervals, [dayThree], false);
  assert.deepEqual(divided, [{ start_date: '2026-11-26', end_date: dayTwo }, { start_date: dayFour, end_date: '2026-12-08' }]);
  assert.deepEqual(updateWeeklyStaffDays(divided, [dayThree], true), intervals);
  assert.deepEqual(updateWeeklyStaffDays([], [dayThree, dayTwo, dayTwo, today], true), [{ start_date: today, end_date: dayThree }]);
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
  };
  await assert.rejects(writeLocalWeeklyProgram(today, changedEquipment), /Assegna prima/);
  await writeLocalWeeklyProgram(today, { ...staff(dayTwo), site_id: otherSite.id, assignee_id: coworker.id });
  await writeLocalWeeklyProgram(today, changedEquipment);
  assert.equal(readLocalWeeklyEquipment()[0].assignee_id, coworker.id);
});
