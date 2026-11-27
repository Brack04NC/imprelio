import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { hasVehicleConflict, validateVehicleAssignment, vehicleAssignmentState } from '../lib/vehicle-assignments.ts';
import { periodsOverlap, repeatVehiclePeriod, romeTime } from '../lib/vehicle-periods.ts';
import { buildBusinessReport } from '../lib/business-reports.ts';

const date = '2026-11-26';
const vehicleId = randomUUID();
const site = randomUUID();
const base = { action: 'save', id: randomUUID(), vehicle_id: vehicleId, site_id: site };
const fullDay = { start_date: date, end_date: date };
const slot = (from, to, day = date) => ({ start_date: day, end_date: day, start_time: from, end_time: to });

test('Le fasce adiacenti e i periodi precedenti alla mezzanotte non si sovrappongono', () => {
  const morning = slot('08:00', '12:00');
  const next = slot('12:00', '16:00');
  const booking = validateVehicleAssignment({ ...base, periods: [next, morning] });
  assert.deepEqual(booking.periods, [morning, next]);
  assert.equal(booking.expected_updated_at, null);
  assert.equal(vehicleAssignmentState(booking, date, '07:59'), 'scheduled');
  assert.equal(vehicleAssignmentState(booking, date, '12:00'), 'active');
  assert.equal(vehicleAssignmentState(booking, date, '16:00'), 'past');
  assert.equal(periodsOverlap(fullDay, morning), true);
  assert.equal(periodsOverlap({ start_date: '2026-11-25', start_time: '22:00', end_date: date, end_time: '00:00' }, fullDay), false);
  assert.equal(hasVehicleConflict(booking, [{ ...booking, id: randomUUID(), periods: [slot('15:59', '18:00')] }]), true);
  assert.throws(() => validateVehicleAssignment({ ...base, periods: [fullDay, morning] }), /sovrappongono/);
  assert.throws(() => validateVehicleAssignment({ ...base, periods: [{ ...fullDay, start_time: '08:00' }] }), /entrambi/);
});

test('La ripetizione seleziona i giorni, gestisce la notte e rispetta il limite delle occorrenze', () => {
  const result = repeatVehiclePeriod('2026-11-25', '2026-12-01', '22:00', '06:00', [1, 3, 5]);
  assert.deepEqual(result.map(period => [period.start_date, period.end_date]), [
    ['2026-11-25', '2026-11-26'], ['2026-11-27', '2026-11-28'], ['2026-11-30', '2026-12-01'],
  ]);
  assert.throws(() => repeatVehiclePeriod(date, '9999-12-31', '08:00', '12:00', [4]), /50/);
  assert.throws(() => repeatVehiclePeriod(date, date, '08:00', '12:00', [1]), /comprende/);
  assert.equal(repeatVehiclePeriod('9999-12-31', '9999-12-31', '08:00', '12:00', [5]).length, 1);
});

test('Il cambio dell’ora di Roma rifiuta estremi ambigui o inesistenti e ammette turni che lo attraversano', () => {
  for (const day of ['2026-03-29', '2026-10-25']) {
    assert.throws(() => validateVehicleAssignment({ ...base, periods: [slot('02:30', '04:00', day)] }), /cambio dell’ora/);
    assert.doesNotThrow(() => validateVehicleAssignment({ ...base, periods: [slot('01:00', '04:00', day)] }));
  }
  assert.equal(romeTime(new Date('2026-11-26T12:06:00Z')), '13:06');
});

test('Il riepilogo conta i veicoli in servizio al minuto corrente e fornisce il prossimo cambio', () => {
  const assignment = { ...base, periods: [slot('08:00', '12:00'), slot('14:00', '17:00')] };
  const data = {
    sites: [{ id: site, name: 'Sede', client_id: null, client: '', city: '', status: 'active' }],
    jobs: [], quotes: [], assignments: [assignment],
    records: [{ id: vehicleId, kind: 'article', fields: { category: 'vehicles' }, lines: [], status: 'active', archived: false }],
  };
  const filters = { from: date, to: date, site };
  const first = buildBusinessReport(data, filters, date, '11:59');
  const pause = buildBusinessReport(data, filters, date, '12:00');
  assert.equal(first.activity.vehiclesAssigned, 1);
  assert.equal(first.nextVehicleChange, date + 'T12:00');
  assert.equal(pause.activity.vehiclesAssigned, 0);
  assert.equal(pause.nextVehicleChange, date + 'T14:00');
});
