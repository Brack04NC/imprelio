import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { backupChunkBytes, backupChunks, backupDownloadResponse } from '../lib/backup-chunks.ts';
import { streamWorkspaceBackup } from '../lib/backup.ts';

test('I blocchi dello ZIP conservano ogni byte ai confini e interrompono la lettura in caso di annullamento', async () => {
  const controller = new AbortController();
  let cancelled = false;
  const input = new ReadableStream({
    start(target) {
      target.enqueue(Uint8Array.of(1, 2, 3));
      target.enqueue(Uint8Array.of(4, 5, 6, 7));
    },
    cancel() { cancelled = true; },
  });
  const parts = backupChunks(input, controller.signal, 5);
  assert.deepEqual((await parts.next()).value, Uint8Array.of(1, 2, 3, 4, 5));
  controller.abort();
  await assert.rejects(parts.next(), { name: 'AbortError' });
  assert.equal(cancelled, true);
});

test('Dieci originali da 25 MiB generano uno ZIP per Storage con memoria limitata a blocchi da 4 MiB', async () => {
  const signal = new AbortController().signal;
  const org = { id: randomUUID(), name: 'Prova', role: 'admin' };
  const oneMiB = new Uint8Array(1024 * 1024);
  const originals = Array.from({ length: 10 }, (_, n) => ({ id: randomUUID(), source: 'intake', file_name: n + '.pdf',
    mime_type: 'application/pdf', size_bytes: 25 * oneMiB.length, site_id: null }));
  const counts = {};
  async function* data() {
    counts.clients = 1;
    yield '{"clients":';
    yield '[{"id":"cliente"}]}';
  }
  const retrieved = [];
  const result = await streamWorkspaceBackup({ org, demo: false }, { theme: 'light' }, {
    data: data(), originals, counts, unavailable: [],
  }, new Date(), async file => {
    retrieved.push(file.id);
    let remaining = file.size_bytes;
    return new ReadableStream({ pull(controller) {
      if (!remaining) return controller.close();
      remaining -= oneMiB.length;
      controller.enqueue(oneMiB);
    } });
  }, () => {}, signal);
  let size = 0;
  let blocks = 0;
  let last;
  for await (const part of backupChunks(result.stream, signal)) {
    if (last) assert.equal(last.byteLength, backupChunkBytes);
    blocks++;
    size += part.length;
    last = part;
  }
  assert.deepEqual(retrieved, originals.map(item => item.id));
  assert.equal(counts.clients, 1);
  assert.equal(blocks, 63);
  assert.equal(result.missing.length, 0);
  assert.ok(size > 250 * oneMiB.length && size < 250 * oneMiB.length + 64 * 1024);
  assert.ok(Buffer.from(last).includes('"missing_originals": []'));
});

test('Il download HTTP sopra 4,5 MB parte in streaming e Range attraversa il confine tra blocchi', async () => {
  const size = 2 * backupChunkBytes + 1200;
  const calls = [];
  const read = async i => {
    calls.push(i);
    return new Blob([new Uint8Array(Math.min(backupChunkBytes, size - i * backupChunkBytes)).fill(i + 1)]);
  };
  const response = backupDownloadResponse(new Request('http://localhost/backup'), 'export.zip', size, read);
  assert.equal(response.headers.get('content-type'), 'application/zip');
  assert.equal(response.headers.get('content-length'), String(size));
  assert.deepEqual(calls, []);
  const reader = response.body.getReader();
  assert.equal((await reader.read()).value.length, backupChunkBytes);
  assert.deepEqual(calls, [0]);
  await reader.cancel();
  assert.deepEqual(calls, [0]);
  calls.length = 0;
  const range = backupDownloadResponse(new Request('http://localhost/backup', { headers: { Range:
    'bytes=' + (backupChunkBytes - 1) + '-' + backupChunkBytes } }), 'export.zip', size, read);
  assert.equal(range.status, 206);
  assert.deepEqual(new Uint8Array(await range.arrayBuffer()), Uint8Array.of(1, 2));
  assert.deepEqual(calls, [0, 1]);
});
