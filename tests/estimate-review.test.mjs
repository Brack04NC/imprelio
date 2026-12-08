import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createEstimateMatcher, matchEstimateRate, reviseQuoteLineText } from '../lib/estimate-pricing.ts';
import { createEstimateReviewer } from '../lib/estimate-review.ts';
import { estimateImportWarnings, readEstimatePages } from '../lib/estimate-import.ts';
import { estimateScanPage } from '../lib/estimate-ocr-layout.ts';

const base = {
  reference: '1', code: 'A.01', page: 1, title: 'Allestimento di ponteggi',
  description: '1 Montaggio ponteggio con un mese di noleggio incluso.', unit: 'mq',
  quantity: '1900', sourcePrice: '19', sourceTotal: '36100', manualPrice: null, selected: true,
};
function rate(changes) {
  return { id: randomUUID(), code: '', label: 'Montaggio', phrase: 'ponteggio', unit: 'm²', price: '12', kind: 'rental', months: 1, ...changes };
}

test('Il confronto indicizzato mantiene priorità, importi e motivazioni del confronto completo', () => {
  const rates = [
    rate({ code: 'A.01.', phrase: '' }), rate({ phrase: 'allestimento di ponteggi' }),
    rate({ phrase: 'montaggio ponteggio' }), rate({ code: 'B', phrase: 'noleggio incluso', price: '14' }),
    rate({ phrase: 'ponteggi', unit: 'm³' }), rate({ phrase: 'Pòntéggi', kind: 'extension', months: null }),
    rate({ code: 'A.01', phrase: 'della' }), rate({ phrase: 'ponteggio', price: '12.00' }),
  ];
  const rows = [
    base, { ...base, code: 'B' }, { ...base, code: 'C', unit: 'm³' }, { ...base, unit: 'kg' },
    { ...base, unit: '' }, { ...base, description: 'Nolo da 1 a 3 mesi.' }, { ...base, code: 'A.01', title: 'Altro', description: 'Altro' },
    { ...base, code: '', title: '', description: '1 Montaggio di ponteggio. Nolo di un mese.' },
    { ...base, code: '', title: 'Mese aggiuntivo ponteggi', description: 'Nolo mensile' },
    { ...base, title: 'Voce modificata', sourceTitle: base.title },
  ];
  for (const rules of [rates, [...rates].reverse(), [rate({}), rate({ price: '13' })], []]) {
    const match = createEstimateMatcher(rules);
    for (const row of rows) for (const repeated of [false, true]) {
      assert.deepEqual(match(row, repeated), matchEstimateRate(row, rules, repeated ? new Set([row.code]) : new Set()));
    }
  }
  const equivalent = [rate({ phrase: 'ponteggi', price: '12.00' }), rate({ phrase: 'ponteggio', price: '12' })];
  assert.equal(createEstimateMatcher(equivalent)(base, false).rate.id, equivalent[0].id);
});

test('350 righe e 500 prezzi: revisione selettiva, duplicati anche se esclusi, manuali e listino aggiornato', () => {
  const items = Array.from({ length: 350 }, (_, i) => ({ ...base, code: 'P' + i, reference: String(i + 1) }));
  const rules = Array.from({ length: 500 }, (_, i) => rate({ code: 'P' + i, phrase: '' }));
  const match = createEstimateMatcher(rules);
  let calls = 0;
  const review = createEstimateReviewer((item, repeated) => { calls++; return match(item, repeated); });
  const initial = review(items);
  assert.equal(calls, 350);
  assert.equal(initial[0].total, 2_280_000n);
  // Editing a quote header leaves the array intact. Even an equivalent call can reuse every row.
  assert.equal(review(items)[0], initial[0]);
  assert.equal(calls, 350);
  const manual = items.with(0, { ...items[0], manualPrice: '9.99' });
  const updated = review(manual);
  assert.equal(calls, 350);
  assert.equal(updated[0].total, 1_898_100n);
  assert.equal(updated[0].match.rate, rules[0]);
  assert.equal(updated[0].appliedRate, null);
  assert.equal(updated[1], initial[1]);
  const revised = { ...manual[0], ...reviseQuoteLineText(manual[0], { title: 'Titolo nuovo', description: 'Descrizione nuova' }) };
  assert.equal(review(manual.with(0, revised))[0].line.title, 'Titolo nuovo');
  assert.equal(calls, 350);
  assert.equal(review(manual.with(0, { ...manual[0], manualPrice: '' }))[0].line, null);
  assert.equal(calls, 350);
  const duplicate = items.with(1, { ...items[1], code: 'P0', selected: false });
  const repeated = review(duplicate);
  assert.equal(calls, 352);
  assert.equal(repeated[0].reason, 'Codice ripetuto. Verifica la voce.');
  assert.equal(repeated[1].repeatedCode, true);
  assert.equal(repeated[2], initial[2]);
  assert.equal(review(items)[0].appliedRate, rules[0]);
  assert.equal(calls, 354);
  const savedItem = { ...items[0], saved: true, manualPrice: '12', sourceChecked: true };
  const newer = createEstimateReviewer(createEstimateMatcher([rate({ code: 'P0', phrase: '', price: '15' })]));
  const [saved] = newer([savedItem]);
  assert.equal(saved.line.price, '12');
  assert.equal(saved.reason, 'Prezzo salvato');
  assert.equal(newer([{ ...savedItem, saved: false, manualPrice: null }])[0].line.price, '15');
  assert.equal(newer([{ ...items[0], quantity: '1500' }])[0].sourceMismatch, true);
  assert.equal(newer([{ ...items[0], quantity: '1500', sourceChecked: true }])[0].total, 2_250_000n);
});

test('Un computo scansionato conserva pagina e colonne e richiede conferma prima di usare il listino', () => {
  const word = (text, x, y) => ({
    text,
    bbox: { x0: x * 2, x1: (x + 25) * 2, y0: (842 - y - 5) * 2, y1: (842 - y + 5) * 2 },
  });
  const blocks = [{ paragraphs: [{ lines: [{ words: [
    word('Indicazione', 95, 763), word('dei', 135, 762), word('lavori', 151, 763),
    word('Quantità', 412, 763), word('Unitario', 461, 763), word('Totale', 519, 763),
    word('Nr.', 47, 675), word('1', 64, 675), word('PON.01', 79, 675),
    word('Montaggio', 79, 660), word('ponteggio', 148, 660),
    word('Sommano', 170, 602), word('mq', 214, 602),
    word('1.900,000', 415, 602), word('19,00', 469, 602), word('36.100,00', 515, 602),
  ] }] }] }];
  const scanned = estimateScanPage(2, blocks, 1190, 1684);
  const [item] = readEstimatePages([scanned]);
  assert.deepEqual([item.page, item.ocr, item.quantity, item.unit, item.sourcePrice, item.sourceTotal],
    [2, true, '1900', 'm²', '19', '36100']);
  const draft = { ...item, manualPrice: null, selected: true };
  const review = createEstimateReviewer(createEstimateMatcher([rate({ code: item.code, phrase: '', kind: 'standard', months: null })]));
  assert.equal(review([draft])[0].appliedRate, null);
  assert.equal(review([{ ...draft, manualPrice: '12' }])[0].line, null);
  const confirmed = review([{ ...draft, sourceChecked: true }])[0];
  assert.equal(confirmed.line.ocr, true);
  assert.equal(confirmed.total, 2_280_000n);

  const partial = { ...scanned, items: scanned.items.filter(value => value.y > 602) };
  const continuation = { ...scanned, number: 4, items: scanned.items.filter(value => value.y > 745 || value.y < 610) };
  const gap = estimateScanPage(3, null, 1190, 1684);
  const [missingSubtotal] = readEstimatePages([partial, gap, continuation]);
  assert.equal(missingSubtotal.quantity, '');
  assert.deepEqual(estimateImportWarnings([partial, gap, continuation], [missingSubtotal]),
    ['Pagine senza tabella riconosciuta: 3.']);
});
