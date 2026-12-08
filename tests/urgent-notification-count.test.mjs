import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { readUrgentNotificationCount } from '../lib/urgent-notification-count.ts';

test('La campanella conta le singole scadenze senza caricare schede, PDF o cronologia', async () => {
  const org = '2c95011e-6c11-4aa8-9cb9-275c551abb25';
  const requests = [];
  let workersAvailable = true;
  const db = createClient('https://example.invalid', 'test', { global: { fetch: async (input, init) => {
    const url = new URL(input);
    requests.push({ url, method: init.method });
    if (url.pathname.endsWith('/interventions')) {
      return new Response(null, { headers: { 'content-range': '0-1/2' } });
    }
    if (url.pathname.endsWith('/worker_deadlines')) {
      return workersAvailable ? new Response(null, { headers: { 'content-range': '0-0/1' } }) : new Response(null, { status: 403 });
    }
    if (url.pathname.endsWith('/site_scaffold_records')) {
      return new Response(null, { headers: { 'content-range': '0-1/2' } });
    }
    const kind = url.searchParams.get('kind');
    const page = Number(url.searchParams.get('offset'));
    const rows = kind === 'eq.invoice' ? Array.from({length: page === 0 ? 500 : 1}, () => ({ due_date: '2026-01-01' })) :
      kind === 'eq.article' ? [{ insurance_due_on: '2026-11-21', revision_due_on: '2026-11-20', road_tax_due_on: '2026-02-30', service_due_on: '' }] : [];
    return Response.json(rows);
  } } });
  assert.deepEqual(await readUrgentNotificationCount(db, org, '2026-11-21'), { count: 508, partial: false });
  workersAvailable = false;
  assert.deepEqual(await readUrgentNotificationCount(db, org, '2026-11-21'), { count: 507, partial: true });
  for (const { url, method } of requests) {
    assert.equal(url.searchParams.get('organization_id'), 'eq.' + org);
    if (url.pathname.endsWith('/operation_records')) {
      assert.equal(method, 'GET');
      assert.equal(url.searchParams.get('archived'), 'eq.false');
      assert.match(url.searchParams.get('or'), /lte\.2026-11-21/);
      assert.doesNotMatch(url.searchParams.get('select'), /title|notes|lines|\*/);
    } else {
      assert.equal(method, 'HEAD');
      assert.match(url.pathname, /\/(interventions|worker_deadlines|site_scaffold_records)$/);
      if (url.pathname.endsWith('/site_scaffold_records')) {
        assert.equal(url.searchParams.get('select'), 'id');
        assert.equal(url.searchParams.get('removed_at'), 'is.null');
        assert.equal(url.searchParams.get('dismantled_on'), 'is.null');
        assert.deepEqual(url.searchParams.getAll('rental_end_on'), ['gte.0001-01-01', 'lte.2026-11-21']);
      }
    }
  }
});
