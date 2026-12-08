import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const origin = 'https://app.imprelio.test';
const assets = ['/offline.html', '/pwa-vault.js'];
const worker = readFileSync(new URL('../scripts/pwa-service-worker.js', import.meta.url), 'utf8')
  .replace('/* __IMPRELIO_PWA_ASSETS__ */ []', JSON.stringify(assets));

function serviceWorker({ fetch = async () => { throw new Error('Connessione assente'); } } = {}) {
  const handlers = new Map();
  const precached = [];
  const notifications = [];
  const opened = [];
  runInNewContext(worker, {
    Request, Response, URL, fetch,
    caches: {
      open: async () => ({ addAll: async requests => precached.push(...requests) }),
      match: async url => url === origin + '/offline.html' ? new Response('<h1>Offline</h1>') : undefined,
    },
    self: {
      location: { origin },
      addEventListener: (event, handler) => handlers.set(event, handler),
      registration: { showNotification: async (title, options) => notifications.push({ title, ...options }) },
      clients: { matchAll: async () => [], openWindow: async url => opened.push(url) },
    },
  });
  function trigger(event, input) {
    let result;
    const hold = work => { result = work; };
    handlers.get(event)({ ...input, waitUntil: hold, respondWith: hold });
    return result;
  }
  return { trigger, precached, notifications, opened };
}

function request(path, options) {
  return { request: { url: new URL(path, origin).href, method: 'GET', mode: 'navigate', destination: 'document', signal: {}, ...options } };
}

test('precache includes only explicit public resources and sends no credentials', async () => {
  const worker = serviceWorker();
  await worker.trigger('install');
  assert.deepEqual(worker.precached.map(item => new URL(item.url).pathname), assets);
  assert.ok(worker.precached.every(item => item.credentials === 'omit' && item.redirect === 'error'));
});

test('offline fallback is limited to workspace pages and the public shell', async () => {
  const worker = serviceWorker();
  const id = 'fa2a518b-00d0-49d3-a03a-f6755cd1502f';
  for (const path of ['/', '/agenda?data=2026-10-03', '/programma?data=2026-10-03', `/cantieri/${id}`, '/gestione/bilanci', '/offline.html',
    '/gestione/consuntivo-cantieri', `/gestione/squadre/${id}/componenti`, '/accessi/cronologia?pagina=2']) {
    assert.match(await (await worker.trigger('fetch', request(path))).text(), /Offline/);
  }
  for (const path of ['/login', '/api/presenze', '/api/programma', '/auth/conferma', '/documenti-interni/file', `/condivisi/${id}`, '/gestione/squadre/inesistente/componenti', 'https://altro.test/offline.html']) {
    assert.equal(worker.trigger('fetch', request(path)), undefined);
  }
  assert.equal(worker.trigger('fetch', request('/agenda?_rsc=r', { mode: 'cors', destination: '' })), undefined);
  assert.equal(worker.trigger('fetch', request('/agenda', { method: 'POST' })), undefined);
  assert.equal(worker.trigger('fetch', request('/agenda', { destination: 'iframe' })), undefined);
  await assert.rejects(worker.trigger('fetch', request('/agenda', { signal: { aborted: true } })));
});

test('navigation uses the network without caching and never hides an access denial', async () => {
  const worker = serviceWorker({ fetch: async (request, options) => {
    assert.equal(options.cache, 'no-store');
    const status = Number(new URL(request.url).searchParams.get('status'));
    return new Response('Risposta dal gestionale', { status });
  } });
  for (const status of [200, 401, 403, 404]) {
    const response = await worker.trigger('fetch', request(`/agenda?status=${status}`));
    assert.equal(response.status, status);
    assert.equal(await response.text(), 'Risposta dal gestionale');
  }
  assert.match(await (await worker.trigger('fetch', request('/agenda?status=503'))).text(), /Offline/);
});

test('push shows generic copy and opens only approved app routes', async () => {
  const worker = serviceWorker();
  const url = '/gestione/magazzino?veicolo=1&azienda=2';
  await worker.trigger('push', { data: { json: () => ({ url, title: 'Dettaglio aziendale', body: 'Dato privato' }) } });
  assert.equal(worker.notifications[0].title, 'Imprelio');
  assert.equal(worker.notifications[0].body, 'Hai un avviso urgente da consultare.');
  assert.equal(worker.notifications[0].data.url, url);
  const notification = value => ({ notification: { data: { url: value }, close() {} } });
  await worker.trigger('notificationclick', notification(url));
  await worker.trigger('notificationclick', notification('//altro.test/notifiche'));
  await worker.trigger('notificationclick', notification('/api/backup'));
  assert.deepEqual(worker.opened, [origin + url, origin + '/notifiche', origin + '/notifiche']);
});

test('Il promemoria conserva il collegamento preciso e mostra solo l’orario sul blocco schermo', async () => {
  const worker = serviceWorker();
  const intervention = 'fa2a518b-00d0-49d3-a03a-f6755cd1502f';
  const url = '/agenda?periodo=data&data=2026-12-06&intervento=' + intervention;
  await worker.trigger('push', { data: { json: () => ({ url, reminderTime: '15:50', body: 'Indirizzo del cliente' }) } });
  const [notice] = worker.notifications;
  assert.equal(notice.title, 'Promemoria intervento · Imprelio');
  assert.equal(notice.body, 'Hai un intervento programmato alle 15:50.');
  await worker.trigger('notificationclick', { notification: { data: notice.data, close() {} } });
  assert.deepEqual(worker.opened, [origin + url]);
});
