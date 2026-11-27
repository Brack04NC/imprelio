import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogSha256, parseMarcheCatalogWorkbook, parseRegionalCatalogCsv, regionalCatalogFileMaxBytes, regionalCatalogMaxRows,
} from '../lib/regional-catalog-import.ts';

const header = 'codice;descrizione;unita;prezzo';
const parse = text => parseRegionalCatalogCsv(Buffer.from(text, 'utf8'));

test('Il CSV mantiene codici, unità e prezzi netti esatti', () => {
  const rows = parse('\uFEFFCODICE;DESCRIZIONE;unità;PREZZO\r\n01.24.001*.001;"Profilo; acciaio ""A""";m²;175,50\r\n' +
    '04.03 bis.01.001;"Due\nrighi";m;42.4\r\n\r\n001;Minimo;cad;0,01\r\n');
  assert.deepEqual(rows, [
    { source_row: 2, code: '01.24.001*.001', description: 'Profilo; acciaio "A"', unit: 'm²', price_cents: 17550 },
    { source_row: 3, code: '04.03 bis.01.001', description: 'Due\nrighi', unit: 'm', price_cents: 4240 },
    { source_row: 5, code: '001', description: 'Minimo', unit: 'cad', price_cents: 1 },
  ]);
  assert.equal(parse(`${header}\n01;Massimo;m;999999999,99`)[0].price_cents, 99_999_999_999);
});

test('Il CSV blocca doppioni, sintassi ambigua e quantità eccessive', () => {
  assert.throws(() => parse(`${header}\n01 bis;Uno;m;42\n01BIS;Due;m;43`), /Codice tariffa duplicato/);
  assert.throws(() => parse('codice;unità;prezzo;descrizione\n01;m;12;Voce'), /Intestazione CSV/);
  assert.throws(() => parse(`${header}\n01;"Voce non chiusa;m;42`), /Formato CSV/);
  assert.throws(() => parse(`${header}\n01;"Voce"trailing;m;42`), /Formato CSV/);
  assert.throws(() => parse(`${header}\n01;Voce;m;42;Extra`), /Formato CSV/);
  for (const price of ['0', '-1', '2e3', '1.234', '1.234,56', '1,234.56', '1000000000']) {
    assert.throws(() => parse(`${header}\n01;Voce;m;${price}`), /Prezzo unitario non valido/);
  }
  assert.throws(() => parse(`${header}\n01;Voce;;42`), /Voce di catalogo non valida/);
  assert.throws(() => parse(`${header}\n01;${'a'.repeat(8001)};m;42`), /Voce di catalogo non valida/);
  assert.throws(() => parseRegionalCatalogCsv(Uint8Array.of(0xff, 0xfe)), /UTF-8/);
  assert.throws(() => parseRegionalCatalogCsv(new Uint8Array(regionalCatalogFileMaxBytes + 1)), /3,5 MB/);
  assert.throws(() => parse(header + '\n' + Array.from({ length: regionalCatalogMaxRows + 1 }, (_, i) => `${i};Voce;m;42`).join('\n')), /20.000/);
});

test('Il foglio Excel richiede lo stesso SHA-256 della pubblicazione verificata', () => {
  assert.equal(catalogSha256(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.throws(() => parseMarcheCatalogWorkbook(Buffer.from('PK\u0003\u0004')), /checksum/);
});
