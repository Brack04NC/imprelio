import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { demoSeed } from '../lib/demo.ts';
import {
  readLocalScaffolds, scaffoldStorageKey, writeLocalScaffold,
} from '../lib/site-scaffolds-demo.ts';
import {
  parseScaffoldArea, parseScaffoldRate, scaffoldExpiry, scaffoldMonthlyCents, scaffoldStatus, validateScaffoldAction,
} from '../lib/site-scaffolds.ts';

const today = '2026-11-30';
const save = {
  id: randomUUID(), action: 'save', expected_updated_at: null,
  label: 'Facciata nord', area_hundredths: 190_000, monthly_rate_cents: 1200, notes: '',
  planned_mount_on: null, mounted_on: today, dismantled_on: null,
  rental_start_on: today, rental_end_on: '2026-12-07',
};

test('Il registro valida le date e calcola superficie, scadenze e canone in unità esatte', () => {
  assert.equal(parseScaffoldArea('1.900,50'), 190_050);
  assert.equal(parseScaffoldArea('1900.50'), 190_050);
  assert.equal(parseScaffoldArea('0'), null);
  assert.equal(parseScaffoldArea('19,001'), null);
  assert.equal(parseScaffoldRate('0'), 0);
  assert.equal(parseScaffoldRate('12,40'), 1240);
  assert.equal(parseScaffoldRate('10000,01'), null);
  assert.deepEqual(validateScaffoldAction(save, today), save);
  assert.equal(validateScaffoldAction({ ...save, label: '🧱'.repeat(160) }, today).label, '🧱'.repeat(160));
  assert.throws(() => validateScaffoldAction({ ...save, label: '🧱'.repeat(161) }, today), /zona/);
  assert.throws(() => validateScaffoldAction({ ...save, mounted_on: null, dismantled_on: today }, today), /smontaggio/i);
  assert.throws(() => validateScaffoldAction({ ...save, mounted_on: '2026-12-01' }, today), /effettivi/i);
  assert.throws(() => validateScaffoldAction({ ...save, rental_end_on: null }, today), /sia l’inizio/i);
  assert.throws(() => validateScaffoldAction({ ...save, rental_end_on: '2026-11-29' }, today), /successiva/i);
  assert.throws(() => validateScaffoldAction({ ...save, rental_start_on: null, rental_end_on: null }, today), /canone/i);

  assert.equal(scaffoldStatus({ ...save, mounted_on: null }), 'planned');
  assert.equal(scaffoldStatus(save), 'mounted');
  assert.equal(scaffoldStatus({ ...save, dismantled_on: today }), 'dismantled');
  assert.equal(scaffoldMonthlyCents(save), 2_280_000);
  assert.equal(scaffoldMonthlyCents({ area_hundredths: 155, monthly_rate_cents: 101 }), 157);
  assert.equal(scaffoldMonthlyCents({ ...save, monthly_rate_cents: null }), null);
  const record = { ...save, removed_at: null };
  assert.equal(scaffoldExpiry(record, today), 'soon');
  assert.equal(scaffoldExpiry({ ...record, rental_end_on: today }, today), 'due');
  assert.equal(scaffoldExpiry({ ...record, rental_end_on: '2026-11-29' }, today), 'overdue');
  assert.equal(scaffoldExpiry({ ...record, rental_end_on: '2026-12-08' }, today), 'upcoming');
  assert.equal(scaffoldExpiry({ ...record, dismantled_on: today }, today), null);
  assert.equal(scaffoldExpiry({ ...record, removed_at: '2026-11-30T12:00:00Z' }, today), null);
});

test('La demo separa i cantieri e conserva proroghe, rimozione e ripristino', async t => {
  const values = new Map();
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  t.after(() => {
    for (const [name, descriptor] of [['localStorage', originalStorage], ['navigator', originalNavigator]]) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  const [site, otherSite] = demoSeed(today).sites;
  const org = randomUUID();
  const write = action => writeLocalScaffold(org, today, site.id, action);
  const created = await write(save);
  assert.deepEqual(await write(save), created);
  assert.deepEqual(readLocalScaffolds(org, today, otherSite.id), []);
  assert.deepEqual(readLocalScaffolds(randomUUID(), today, site.id), []);
  await assert.rejects(() => writeLocalScaffold(org, today, otherSite.id, save), /non disponibile/);

  const extend = { action: 'extend', id: created.id, expected_updated_at: created.updated_at, end_on: '2026-12-14', note: 'Proroga concordata' };
  await assert.rejects(() => write({ ...extend, end_on: '2026-12-07' }), /successiva/);
  const extended = await write(extend);
  assert.deepEqual(extended.extensions, [{ previous_end_on: save.rental_end_on, end_on: extend.end_on, note: extend.note, extended_at: extended.updated_at }]);
  await assert.rejects(() => write({ ...extend, end_on: '2026-12-21' }), /modificata/);
  const edit = { ...save, expected_updated_at: extended.updated_at, rental_end_on: extended.rental_end_on, notes: 'Ancoraggi verificati' };
  await assert.rejects(() => write({ ...edit, rental_start_on: '2026-11-29' }), /storico/);
  const edited = await write(edit);
  assert.equal(edited.notes, 'Ancoraggi verificati');
  assert.deepEqual(edited.extensions, extended.extensions);

  const removed = await write({ action: 'remove', id: edited.id, expected_updated_at: edited.updated_at });
  assert.ok(removed.removed_at);
  assert.equal(readLocalScaffolds(org, today, site.id)[0].removed_at, removed.removed_at);
  const restore = { action: 'restore', id: removed.id, expected_updated_at: removed.updated_at };
  await assert.rejects(() => write({ ...restore, id: randomUUID() }), /non disponibile/);
  const restored = await write(restore);
  assert.equal(restored.removed_at, null);
  assert.deepEqual(restored.extensions, extended.extensions);
  assert.equal(readLocalScaffolds(org, today)[0].id, restored.id);

  const damaged = '{dati incompleti';
  values.set(scaffoldStorageKey(org), damaged);
  assert.throws(() => readLocalScaffolds(org, today, site.id), /Impossibile leggere/);
  assert.equal(values.get(scaffoldStorageKey(org)), damaged);
});
