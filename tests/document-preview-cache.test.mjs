import assert from 'node:assert/strict';
import test from 'node:test';
import { createPreviewCache } from '../lib/document-preview-cache.ts';

test('Dieci pagine riusano una lettura Storage per versione e destinatari distinti hanno rese distinte', async () => {
  const original = createPreviewCache(28 * 1024 * 1024, 60_000, data => data.byteLength);
  const page = createPreviewCache(1024, 60_000, text => text.length);
  let fetched = 0;
  async function authorized(scope, version, pageNumber, recipient) {
    const key = JSON.stringify([scope, version]);
    return page(JSON.stringify([key, recipient, pageNumber]), async () => {
      await original(key, async () => { fetched++; return new Uint8Array(25 * 1024 * 1024); });
      return recipient + '-' + pageNumber;
    });
  }
  const pages = await Promise.all(Array.from({ length: 10 }, (_, i) => authorized('a', 'v1', i + 1, 'Alice')));
  assert.equal(pages[9], 'Alice-10');
  assert.equal(fetched, 1);
  assert.equal(await authorized('a', 'v1', 10, 'Bob'), 'Bob-10');
  await authorized('b', 'v1', 10, 'Alice');
  await authorized('a', 'v2', 10, 'Alice');
  assert.equal(fetched, 3);
});

test('Una lettura fallita o priva di validatore non viene memorizzata', async () => {
  const get = createPreviewCache(10, 60_000, n => n);
  await assert.rejects(get('x', async () => { throw Error('rete'); }));
  assert.equal(await get('x', async () => 2), 2);
  assert.equal(await get(null, async () => 3), 3);
  assert.equal(await get(null, async () => 4), 4);
});
