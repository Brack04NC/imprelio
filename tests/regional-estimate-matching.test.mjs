import assert from 'node:assert/strict';
import test from 'node:test';
import { quoteLineSchema } from '../lib/estimate-pricing.ts';
import { compareRegionalWork } from '../lib/regional-estimate-matching.ts';
import { regionalCatalogEditionSchema, regionalCatalogSourceUrlSchema } from '../lib/regional-pricing.ts';

const fromPdf = {
  title: 'Allestimento ponteggio', description: 'Montaggio ponteggio con un mese di noleggio incluso.', unit: 'm²',
};
const catalog = {
  id: '97de8b91-a802-4b59-9fbe-8ac61e3caba9', catalog_id: 'b1e23f67-782e-49ae-bbf0-8211ca444a08',
  code: '01.24.001*.001', description: fromPdf.description, unit: 'm²', price_cents: 1750,
};

test('Il prezzario distingue il primo mese e le prestazioni dal noleggio mensile', () => {
  assert.equal(compareRegionalWork(fromPdf, { ...catalog, unit: 'mq' }).certainty, 'same');
  assert.equal(compareRegionalWork(fromPdf, { ...catalog, unit: 'm²xmese' }).certainty, 'different');
  assert.equal(compareRegionalWork(fromPdf, { ...catalog, description: 'Montaggio ponteggio con due mesi di noleggio.' }).certainty, 'review');
  assert.equal(compareRegionalWork(fromPdf, { ...catalog, description: 'Smontaggio ponteggio con un mese di noleggio incluso.' }).certainty, 'review');
  assert.equal(compareRegionalWork({ ...fromPdf, unit: 'm²/mese' }, { ...catalog, unit: 'm²xmese' }).certainty, 'same');
});

test('Il preventivo conserva solo riferimenti regionali coerenti con il prezzo confermato', () => {
  const regionalReference = {
    edition_id: catalog.catalog_id, region_code: '11', edition: '2026', code: catalog.code, price: '17.50',
    source_url: 'https://www.regione.marche.it/Regione-Utile/Edilizia-e-Lavori-Pubblici/Prezzario-regionale-lavori-pubblici',
  };
  const line = { ...fromPdf, code: catalog.code, reference: '1', page: 1, quantity: '50',
    sourcePrice: '19', sourceTotal: '950', price: '17.50', regionalReference };
  assert.equal(quoteLineSchema.parse(line).regionalReference.code, '01.24.001*.001');
  assert.equal(quoteLineSchema.safeParse({ ...line, price: '12.00' }).success, false);
  assert.equal(quoteLineSchema.safeParse({ ...line, regionalReference: { ...regionalReference, source_url: 'http://example.test' } }).success, false);
  const lombardia = { ...regionalReference, region_code: '03', source_url: 'https://www.regione.lombardia.it/prezzario' };
  assert.deepEqual(quoteLineSchema.parse({ ...line, regionalReference: lombardia }).regionalReference, lombardia);
  assert.equal(quoteLineSchema.safeParse({ ...line, regionalReference: { ...lombardia, region_code: '99' } }).success, false);
  assert.equal(quoteLineSchema.parse({ ...line, regionalReference: undefined, price: '12.00' }).price, '12.00');
});

test('Il catalogo distingue le edizioni aziendali e accetta fonti HTTPS senza credenziali', () => {
  const edition = { id: catalog.catalog_id, region_code: '03', title: 'Prezzario Lombardia aziendale', edition: '2026',
    organization_id: '7c2b7150-59d1-44a2-a075-e680a1b677f8', decision: 'CSV aziendale',
    source_url: 'https://www.regione.lombardia.it/prezzario', workbook_url: 'https://www.regione.lombardia.it/prezzario',
    valid_from: '2026-01-01', valid_to: '2026-12-31', sha256: 'a'.repeat(64) };
  assert.deepEqual(regionalCatalogEditionSchema.parse(edition), edition);
  for (const url of ['file:///tmp/dati.csv', 'https://www.regione.lombardia.it@altro.test/', 'https://localhost/', 'https://127.0.0.1/', 'x']) {
    assert.equal(regionalCatalogSourceUrlSchema.safeParse(url).success, false);
  }
});
