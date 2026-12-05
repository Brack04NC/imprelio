import assert from 'node:assert/strict';
import test from 'node:test';
import { performanceEnabled } from '../lib/performance-rollout.ts';
import { measuredRoute, measuredRequestRoute } from '../lib/performance-metrics.ts';
import { brandingSummary, brandingDisplaySchema } from '../lib/organization-branding.ts';

test('Rollout per modulo e azienda con esclusione specifica e misure opt-in', t => {
  const previous = process.env.IMPRELIO_PERFORMANCE_ROLLOUT;
  t.after(() => { if (previous === undefined) delete process.env.IMPRELIO_PERFORMANCE_ROLLOUT;
    else process.env.IMPRELIO_PERFORMANCE_ROLLOUT = previous; });
  process.env.IMPRELIO_PERFORMANCE_ROLLOUT = '*@alfa,!pdf@alfa,magazzino@beta,misure@beta';
  assert.equal(performanceEnabled('dashboard','alfa'), true);
  assert.equal(performanceEnabled('pdf','alfa'), false);
  assert.equal(performanceEnabled('backup','beta'), false);
  assert.equal(performanceEnabled('magazzino','beta'), true);
  assert.equal(performanceEnabled('misure','alfa'), false);
  assert.equal(performanceEnabled('misure','beta'), true);
  assert.equal(measuredRoute('/cantieri/customer-private-id'), 'cantieri');
  assert.equal(measuredRoute('/gestione/archivio-documenti'), 'archivio-documenti');
  assert.equal(measuredRoute('/condivisi/private-token'), undefined);
  assert.equal(measuredRequestRoute('/api/archivio-documenti'), 'archivio-documenti');
  assert.equal(measuredRequestRoute('/api/prestazioni'), undefined);
});

test('In produzione l’archivio paginato è predefinito e rispetta le esclusioni', t => {
  const stage = process.env.NODE_ENV;
  const rollout = process.env.IMPRELIO_PERFORMANCE_ROLLOUT;
  t.after(() => {
    if (stage === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = stage;
    if (rollout === undefined) delete process.env.IMPRELIO_PERFORMANCE_ROLLOUT;
    else process.env.IMPRELIO_PERFORMANCE_ROLLOUT = rollout;
  });
  process.env.NODE_ENV = 'production';
  delete process.env.IMPRELIO_PERFORMANCE_ROLLOUT;
  assert.equal(performanceEnabled('archivio', 'alfa'), true);
  assert.equal(performanceEnabled('pwa', 'alfa'), false);
  assert.equal(performanceEnabled('misure', 'alfa'), false);

  process.env.IMPRELIO_PERFORMANCE_ROLLOUT = 'misure@alfa,!archivio@alfa';
  assert.equal(performanceEnabled('archivio', 'alfa'), false);
  assert.equal(performanceEnabled('archivio', 'beta'), true);
  assert.equal(performanceEnabled('misure', 'alfa'), true);

  process.env.IMPRELIO_PERFORMANCE_ROLLOUT = '*@*,!archivio@*';
  assert.equal(performanceEnabled('archivio', 'alfa'), false);
  assert.equal(performanceEnabled('pwa', 'alfa'), true);
  assert.equal(performanceEnabled('misure', 'alfa'), false);
});

test('Il marchio storico e la proiezione compatta producono lo stesso URL privato versionato', () => {
  const org = '1e588227-5a61-45fc-9ceb-7d6e565a2358';
  const meta = { sidebar_name: 'Demo', updated_at: '2026-11-28T01:02:03.000123+00:00' };
  const old = brandingSummary(org, { ...meta, sidebar_logo: 'data:image/webp;base64,UklGRg==' });
  const summary = brandingSummary(org, { ...meta, has_logo: true });
  assert.deepEqual(old, summary);
  assert.ok(brandingDisplaySchema.safeParse(summary).success);
  assert.equal(new URL(summary.sidebar_logo, 'https://example.test').searchParams.get('v'), meta.updated_at);
  assert.equal(brandingSummary(org, { ...meta, has_logo: false }).sidebar_logo, null);
  assert.equal(brandingSummary(org, { ...meta, sidebar_logo: 'https://example.test/unknown' }), undefined);
});
