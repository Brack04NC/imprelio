import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTimesheet, timesheetCsv, timesheetFilters, timesheetRange } from '../lib/attendance-timesheet.ts';
import { csvDocument } from '../lib/csv-download.ts';

const worker = '1f3874ff-140f-43ab-bd10-3da707808c43';
const employee = '52ee2621-ed8f-4eb2-a38f-9de4354d7d43';
const site = '59d59ecf-a3e8-4042-926b-00aa38b41622';
const people = [{ id: worker, name: '=2+2', kind: 'worker', archived: false },
  { id: employee, name: 'Mario', kind: 'employee', archived: true }];
const sites = [{ id: site, name: 'Via Abruzzo' }];
const item = (id, extra = {}) => ({ id, person_id: worker, work_date: '2026-11-30', kind: 'work', workplace: 'site', site_id: site,
  start_time: '08:00', end_time: '10:15', updated_at: '2026-11-30T12:00:00Z', ...extra });
const shifts = [item('cantiere'), item('magazzino', { work_date: '2026-12-01', workplace: 'warehouse', site_id: null }),
  item('permesso', { person_id: employee, work_date: '2026-12-06', kind: 'leave', workplace: null, site_id: null }),
  item('ferie', { person_id: employee, work_date: '2026-12-05', kind: 'vacation', workplace: null, site_id: null, start_time: null, end_time: null }),
  item('ufficio', { person_id: employee, work_date: '2026-12-03', workplace: 'office', site_id: null }),
  item('dopo', { work_date: '2026-12-07' }), item('prima', { work_date: '2026-11-29' }), item('cantiere')];
const filters = { period: 'settimana', date: '2026-12-02', person: '', place: '' };

test('Intervalli inclusivi di giorno, settimana lunedì–domenica e mese civile', () => {
  assert.deepEqual(timesheetRange(filters), { from: '2026-11-30', to: '2026-12-06' });
  assert.deepEqual(timesheetRange({ ...filters, date: '2027-01-01' }), { from: '2026-12-28', to: '2027-01-03' });
  assert.deepEqual(timesheetRange({ ...filters, date: '2028-02-29', period: 'mese' }), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual(timesheetRange({ ...filters, period: 'giorno' }), { from: filters.date, to: filters.date });
  assert.deepEqual(timesheetFilters({ periodo: 'settimana', data: '2026-02-30', luogo: 'site:invalid' }, filters.date), filters);
});

test('CSV e stampa derivano dalle medesime fasce, con totali separati e protezione delle celle', () => {
  const report = buildTimesheet(shifts, people, sites, filters);
  assert.deepEqual(report.summary, { workMinutes: 405, workDays: 3, fullDayAbsences: 1, timedAbsences: 1, absenceMinutes: 135, incomplete: 0 });
  const csv = timesheetCsv(report);
  assert.deepEqual(csv.slice(1).map(row => row[0]), report.groups.flatMap(group => group.rows.map(row => row.date)));
  assert.equal(csv.length, 6);
  assert.equal(csv.find(row => row[3] === 'Ferie')[9], 1);
  assert.deepEqual(csv.find(row => row[3] === 'Permesso').slice(7), [null, 135, null]);
  assert.match(csvDocument(csv), /"'=2\+2"/);
  assert.equal(report.groups.find(group => group.id === employee).archived, true);
});

test('Filtri persona, cantieri, singolo cantiere, magazzino e ufficio', () => {
  for (const [place, person, labels] of [
    ['site', '', ['Via Abruzzo']], ['site:' + site, worker, ['Via Abruzzo']], ['warehouse', worker, ['Magazzino']],
    ['office', employee, ['Ufficio']], ['office', worker, []], ['site:00000000-0000-4000-9000-000000000000', '', []],
  ]) {
    const report = buildTimesheet(shifts, people, sites, { ...filters, person, place });
    assert.deepEqual(report.groups.flatMap(group => group.rows.map(row => row.place)), labels);
    assert.equal(report.summary.fullDayAbsences, 0);
    assert.equal(report.summary.absenceMinutes, 0);
  }
});
