import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { assembleBackup, backupFileName, backupOriginalPath } from '../lib/backup.ts';

async function archiveFiles(blob) {
  const buffer = Buffer.from(await blob.arrayBuffer());
  const end = buffer.length - 22;
  assert.equal(buffer.readUInt32LE(end), 0x06054b50);
  let cursor = buffer.readUInt32LE(end + 16);
  const files = new Map();
  for (let index = 0; index < buffer.readUInt16LE(end + 10); index++) {
    assert.equal(buffer.readUInt32LE(cursor), 0x02014b50);
    const nameSize = buffer.readUInt16LE(cursor + 28);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameSize);
    const size = buffer.readUInt32LE(cursor + 24);
    const local = buffer.readUInt32LE(cursor + 42);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    files.set(name, buffer.subarray(start, start + size));
    cursor += 46 + nameSize + buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32);
  }
  return files;
}

test('Il backup ZIP conserva dati, preferenze e originali, e descrive le omissioni nel manifesto', async () => {
  const org = { id: randomUUID(), name: 'Ponteggi Città', role: 'admin' };
  const identity = { name: 'Admin', email: 'account@example.test', org, orgs: [org], demo: true };
  const preferences = { appearance: { accent: '#202f4f' }, dock: { enabled: false } };
  const now = new Date('2026-11-26T18:00:00Z');
  const contents = Buffer.from('%PDF-fixture');
  const available = { id: randomUUID(), source: 'estimate-pdf', file_name: 'Computo.pdf', mime_type: 'application/pdf',
    size_bytes: contents.length, site_id: null };
  const unavailable = { id: randomUUID(), source: 'intake', file_name: 'Foto.png', mime_type: 'image/png', size_bytes: 15, site_id: null };
  const snapshot = { datasets: { clients: [{ id: randomUUID(), name: 'Cliente demo' }] }, originals: [available, unavailable],
    unavailable: [{ dataset: 'sites', fields: ['region_code'] }] };
  const progress = [];
  const result = await assembleBackup(identity, preferences, snapshot, now, async file => {
    if (file.id === unavailable.id) return new Blob(['incompleto'], { type: file.mime_type });
    return new Blob([contents], { type: file.mime_type });
  }, (...args) => progress.push(args), new AbortController().signal);

  const files = await archiveFiles(result.blob);
  assert.deepEqual([...files.keys()], ['dati.json', 'impostazioni.json', backupOriginalPath(available), 'manifesto.json']);
  assert.deepEqual(JSON.parse(files.get('dati.json')), snapshot.datasets);
  assert.deepEqual(JSON.parse(files.get('impostazioni.json')), preferences);
  assert.deepEqual(files.get(backupOriginalPath(available)), contents);
  const manifest = JSON.parse(files.get('manifesto.json'));
  assert.equal(manifest.version, 1);
  assert.deepEqual(manifest.organization, { id: org.id, name: org.name });
  assert.deepEqual(manifest.unavailable, snapshot.unavailable);
  assert.deepEqual(manifest.originals, [{ ...available, path: backupOriginalPath(available) }]);
  assert.deepEqual(manifest.missing_originals, [unavailable]);
  assert.equal(result.missing, 1);
  assert.deepEqual(progress, [[1, 2], [2, 2]]);
  assert.doesNotMatch(files.get('manifesto.json').toString(), /account@example\.test/);
  assert.equal(backupFileName(org.name, now), 'imprelio-backup-ponteggi-citta-2026-11-26.zip');
  assert.equal(backupFileName(org.name, new Date('2026-11-26T23:30:00Z')), 'imprelio-backup-ponteggi-citta-2026-11-27.zip');
});
