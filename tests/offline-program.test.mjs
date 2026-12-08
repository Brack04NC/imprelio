import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { offlineProgrammeDays, offlineProgrammeRows } from '../lib/offline-program.ts';

test('La copia del Programma include due date italiane anche a fine mese o settimana', () => {
  assert.deepEqual(offlineProgrammeDays('2026-05-31'), ['2026-05-31', '2026-06-01']);
});

test('Il Programma offline proietta solo le assegnazioni datate dei cantieri visibili', () => {
  const site = randomUUID();
  const hidden = randomUUID();
  const day = '2026-12-06';
  const next = '2026-12-07';
  const worker = randomUUID();
  const article = randomUUID();
  const vehicle = randomUUID();
  const privateData = 'Dato estraneo da non copiare';
  const data = {
    sites: [{ id: site, name: 'Cantiere Alfa', city: 'Ancona', client: privateData }],
    assignees: [{ id: worker, title: 'Squadra Alfa', detail: privateData }],
    articles: [{ id: article, title: 'Trapano', unit: 'pz' }],
    vehicles: [{ id: vehicle, title: 'Furgone', fields: { notes: privateData } }],
    staff: [
      { site_id: site, assignee_id: worker, periods: [
        { start_date: day, end_date: day, start_time: '07:30', end_time: '12:00' },
        { start_date: day, end_date: day, start_time: '13:00', end_time: '16:00' },
      ] },
      { site_id: hidden, assignee_id: worker, periods: [{ start_date: day, end_date: day }] },
    ],
    equipment: [
      { site_id: site, work_date: day, assignee_id: worker, article_id: article, quantity: '2' },
      { site_id: site, work_date: '2026-12-08', assignee_id: worker, article_id: article, quantity: '8' },
    ],
    vehicleAssignments: [{ site_id: site, assignee_id: null, vehicle_id: vehicle, booked_by: privateData, periods: [
      { start_date: day, start_time: '22:30', end_date: next, end_time: '02:00' },
    ] }],
  };
  const rows = offlineProgrammeRows(data, day);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].site_id, site);
  assert.deepEqual(rows[0].programme_staff, ['Squadra Alfa · 07:30–12:00, 13:00–16:00']);
  assert.deepEqual(rows[0].programme_equipment, ['Trapano · 2 pz · Squadra Alfa · Giornata intera']);
  assert.deepEqual(rows[0].programme_vehicles, ['Furgone · Assegnato al cantiere · 22:30–24:00']);
  assert.doesNotMatch(JSON.stringify(rows), new RegExp(privateData));
  const [following] = offlineProgrammeRows(data, next);
  assert.deepEqual(following.programme_staff, []);
  assert.deepEqual(following.programme_equipment, []);
  assert.deepEqual(following.programme_vehicles, ['Furgone · Assegnato al cantiere · 00:00–02:00']);
});
