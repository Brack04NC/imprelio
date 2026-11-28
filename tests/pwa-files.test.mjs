import assert from 'node:assert/strict';
import test from 'node:test';
import { clearOfflineFiles, loadOfflineFile, offlineFiles, offlineFileScope, openOfflineFile } from '../lib/pwa-files.ts';

test('I file offline sono completi, temporanei e separati per account, ruolo e azienda', async t => {
  const windowMock = Object.assign(new EventTarget(), { clearTimeout, setTimeout });
  globalThis.window = windowMock;
  t.after(() => { clearOfflineFiles(); delete globalThis.window; });
  const identity = { demo: false, email: 'operatore@example.test', org: { id: crypto.randomUUID(), role: 'admin' } };
  const other = { ...identity, org: { id: crypto.randomUUID(), role: 'admin' } };
  const file = { source: 'intake', id: crypto.randomUUID(), file_name: 'Rapporto.pdf', mime_type: 'application/pdf', size_bytes: 3 };
  const scope = offlineFileScope(identity);
  const complete = () => new Response('PDF', { headers: { 'content-type': 'application/pdf', 'content-length': '3' } });
  const mock = t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input, 'https://example.test');
    assert.equal(url.pathname, '/documenti-interni/file');
    assert.equal(url.searchParams.get('id'), file.id);
    assert.equal(url.searchParams.get('azienda'), identity.org.id);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    return complete();
  });

  assert.equal(await (await loadOfflineFile(identity, file)).blob.text(), 'PDF');
  assert.deepEqual(offlineFiles(scope), [{ source: file.source, id: file.id }]);
  assert.equal(openOfflineFile(offlineFileScope(other), file.source, file.id), null);
  const replacementAccount = { ...identity, accountId: crypto.randomUUID() };
  assert.equal(openOfflineFile(offlineFileScope(replacementAccount), file.source, file.id), null);
  const reduced = { ...identity, org: { ...identity.org, role: 'coordinator' } };
  assert.equal(openOfflineFile(offlineFileScope(reduced), file.source, file.id), null);

  mock.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  await assert.rejects(loadOfflineFile(identity, file), { name: 'NotAllowedError' });
  assert.deepEqual(offlineFiles(scope), []);

  mock.mock.mockImplementation(async () => new Response('PD', { headers: { 'content-type': 'application/pdf' } }));
  await assert.rejects(loadOfflineFile(identity, file), /non è completo/);
  assert.deepEqual(offlineFiles(scope), []);

  let respond;
  mock.mock.mockImplementation(() => new Promise(resolve => { respond = resolve; }));
  const blocked = loadOfflineFile(identity, file);
  clearOfflineFiles();
  respond(complete());
  await assert.rejects(blocked, { name: 'AbortError' });
  assert.deepEqual(offlineFiles(scope), []);
});
