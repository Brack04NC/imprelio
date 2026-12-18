import assert from 'node:assert/strict';
import test from 'node:test';
import { documentIndexControl, documentMetadataInput, documentSearchInput, documentSearchPage, documentSearchResponseBytes } from '../lib/document-registry.ts';
import { documentApiError, documentJson, readDocumentJson } from '../lib/document-registry-http.ts';
import { draftFrom, metadataSuggestions } from '../lib/document-registry-prefill.ts';

const uuid = '11111111-2222-4333-8444-555555555555';
const url = 'https://app.example.test/api/ricerca-documenti?azienda=' + uuid;

function request(body, headers = {}, options = {}) {
  return new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body, ...options });
}

test('document search defaults, date bounds and supported filters', () => {
  assert.deepEqual(documentSearchInput.parse({}), { term: '', filters: {}, page: 1 });
  assert.deepEqual(documentSearchInput.parse({
    term: '  ponteggi  ', filters: { start_date: '2026-01-01', end_date: '2026-02-01', status: 'ready', match_source: 'ocr', site_id: uuid }, page: 2,
  }), {
    term: 'ponteggi', filters: { start_date: '2026-01-01', end_date: '2026-02-01', status: 'ready', match_source: 'ocr', site_id: uuid }, page: 2,
  });
  for (const payload of [
    { term: 'x'.repeat(251) }, { term: '\0' }, { page: 1001 }, { page: 0 },
    { filters: { start_date: '2026-02-01', end_date: '2026-01-01' } },
    { filters: { site_id: 'any' } }, { filters: { organization_id: uuid } }, { filters: { status: 'unknown' } },
  ]) assert.equal(documentSearchInput.safeParse(payload).success, false);
});

test('result payload omits full text and fits the 64 KiB cap', () => {
  const record = {
    id: uuid, source: 'intake', source_id: uuid, kind: 'invoice',
    title: '字'.repeat(1000), snippet: '\x01'.repeat(1000),
    created_at: '2026-02-01T00:00:00+00:00', match_source: 'ocr', page_number: 17,
    site_id: null, archived: false, status: 'ready', native_text: 'full unbounded content',
  };
  const page = documentSearchPage.parse({ results: Array(12).fill(record), page: 1, has_more: true });
  assert.equal(page.results[0].title.length, 250);
  assert.equal(page.results[0].snippet.length, 320);
  assert.equal(page.results[0].page_number, 17);
  assert.equal('native_text' in page.results[0], false);
  assert.ok(new TextEncoder().encode(JSON.stringify(page)).byteLength < documentSearchResponseBytes);
  assert.equal(documentSearchPage.safeParse({ ...page, results: Array(13).fill(record) }).success, false);
});

test('metadata mutation excludes ownership and extraction fields', () => {
  assert.deepEqual(documentMetadataInput.parse({ title: '  Fattura ', tags: [' edilizia ', 'edilizia'], search_excluded: true }),
    { title: 'Fattura', tags: ['edilizia'], search_excluded: true });
  assert.equal(documentMetadataInput.safeParse({ uploaded_by: uuid }).success, false);
  assert.equal(documentMetadataInput.safeParse({ extracted: {} }).success, false);
  assert.equal(documentMetadataInput.safeParse({ tags: Array(21).fill('edilizia') }).success, false);
  assert.equal(documentIndexControl.safeParse({ action: 'retry' }).success, false);
  assert.equal(documentIndexControl.safeParse({ action: 'backfill', document_id: uuid }).success, false);
  assert.deepEqual(documentIndexControl.parse({ action: 'retry', document_id: uuid }), { action: 'retry', document_id: uuid });
});

test('JSON boundary rejects unsupported origins, media types and malformed bodies', async () => {
  assert.deepEqual(await readDocumentJson(request('{"term":"edilizia"}', { origin: 'https://app.example.test' })), { term: 'edilizia' });
  assert.deepEqual(await readDocumentJson(request('{}', { origin: 'https://public.example.test', 'sec-fetch-site': 'same-origin' })), {});
  for (const sample of [
    request('{}', { origin: 'https://outside.example.test' }),
    request('{}', { 'sec-fetch-site': 'cross-site' }),
    request('{}', { 'sec-fetch-site': 'same-site' }),
    request('{}', { 'content-type': 'text/plain' }),
    request('{"term":'),
  ]) await assert.rejects(readDocumentJson(sample), { status: 400, code: 'invalid_request' });
});

test('streamed body limit also applies without a content length', async () => {
  const chunks = ['{"term":"', 'x'.repeat(32), '"}'];
  const body = new ReadableStream({
    pull(controller) {
      if (!chunks.length) controller.close();
      else controller.enqueue(new TextEncoder().encode(chunks.shift()));
    },
  });
  await assert.rejects(readDocumentJson(request(body, {}, { duplex: 'half' }), 20), { status: 413, code: 'request_too_large' });
});

test('authenticated document JSON is private and database error details remain server-side', async () => {
  const response = documentJson({ ok: true });
  assert.match(response.headers.get('cache-control'), /private.*no-store/);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  const error = documentApiError({ code: '42501', message: 'private tenant metadata' });
  assert.equal(error.status, 403);
  assert.deepEqual(await error.json(), { code: 'forbidden', error: 'Operazione non consentita.' });
});

test('extractions suggest optional metadata while preserving manually set values', () => {
  const source = {
    title: 'Titolo manuale', author: '', tags: ['tag-manuale'], description: '',
    extracted: {
      metadata: { title: 'Titolo estratto', author: 'Autore di prova', keywords: ['nel-file'] },
      structured: { invoices: [{ cause: ['Ponteggio temporaneo'] }] },
    },
  };
  assert.deepEqual(metadataSuggestions(source), { author: 'Autore di prova', description: 'Ponteggio temporaneo' });
});

test('only recognized uploaded documents offer a prefilled management draft', () => {
  const source = {
    id: uuid, source: 'intake', status: 'ready', search_excluded: false, archived: false, site_id: null, title: '',
    extracted: {
      kind: 'invoice',
      fields: { number: '2026-04', issuer: 'Fornitore di prova', date: '2026-01-21' },
      structured: { invoices: [{
        vat: [{ rate: '22' }, { rate: '10' }],
        lines: [{ description: 'Ponteggio', quantity: '1.000', unit: 'pz', unitPrice: '50.00' }],
      }] },
    },
  };
  const draft = draftFrom(source);
  assert.equal(draft.title, '2026-04');
  assert.equal(draft.fields.party, 'Fornitore di prova');
  assert.equal(draft.fields.vat, '');
  assert.equal(draft.fields.direction, '');
  assert.deepEqual(draft.lines, [{ description: 'Ponteggio', unit: 'pz', quantity: '1.000', unit_price: '50.00' }]);
  assert.equal(draftFrom({ ...source, search_excluded: true }), undefined);
  assert.equal(draftFrom({ ...source, source: 'operation' }), undefined);
  assert.equal(draftFrom({ ...source, status: 'processing' }), undefined);
});
