import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createEstimateMatcher, matchEstimateRate, reviseQuoteLineText } from '../lib/estimate-pricing.ts';
import { createEstimateReviewer } from '../lib/estimate-review.ts';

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
