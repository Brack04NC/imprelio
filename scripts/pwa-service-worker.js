const scope = self.location.origin;
const cachePrefix = 'imprelio-public-';
const cacheName = cachePrefix + '__IMPRELIO_PWA_VERSION__';
const publicAssets = new Set(/* __IMPRELIO_PWA_ASSETS__ */ []);
const offlineUrl = new URL('/offline.html', scope);

const workspacePages = new Set(['/', '/agenda', '/programma', '/clienti', '/notifiche', '/impostazioni', '/accessi',
  '/accessi/aziende', '/accessi/cronologia']);
const workspaceAreas = new Set([
  'amministrazione', 'archivio-documenti', 'assegnazioni-veicoli', 'bilanci', 'cestino',
  'computi-metrici', 'consuntivo-cantieri', 'magazzino', 'personale', 'presenze', 'preventivi-computo', 'statistiche',
]);
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const workspaceDetail = new RegExp(`^/(?:cantieri(?:/${uuid})?|gestione/(?:veicoli/${uuid}|operai/${uuid}/scadenze|squadre/${uuid}/componenti|presenze/resoconto))$`, 'i');
const pushDetail = new RegExp(`^/gestione/operai/${uuid}/scadenze$`, 'i');
const pushPages = new Set(['/notifiche', '/agenda', '/gestione/magazzino', '/gestione/amministrazione',
  '/gestione/computi-metrici', '/gestione/preventivi-computo']);

function canViewOffline(path) {
  return workspacePages.has(path) || workspaceDetail.test(path)
    || (path.startsWith('/gestione/') && workspaceAreas.has(path.slice('/gestione/'.length)));
}

function assetRequest(path) {
  return new Request(new URL(path, scope), { credentials: 'omit', redirect: 'error', cache: 'no-store' });
}

function cachedAsset(url) {
  return caches.match(url, { cacheName });
}

self.addEventListener('install', event => {
  // Cache.addAll commits the complete, public resource set at once.
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll([...publicAssets].map(assetRequest))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys())
      .filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function navigate(request) {
  let response;
  try {
    response = await fetch(request, { cache: 'no-store' });
    if (response.status < 500) return response;
  } catch (error) {
    if (request.signal.aborted) throw error;
  }
  return await cachedAsset(offlineUrl.href) ?? response ?? Response.error();
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== scope) return;

  if (!url.search && publicAssets.has(url.pathname)) {
    event.respondWith(cachedAsset(url.href).then(response => response ?? fetch(assetRequest(url.pathname))));
    return;
  }
  if (request.mode === 'navigate' && request.destination === 'document' && canViewOffline(url.pathname)) {
    event.respondWith(navigate(request));
  }
});

function pushTarget(value) {
  const fallback = new URL('/notifiche', scope);
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > 1024) return fallback;
  try {
    const url = new URL(value, scope);
    if (url.origin === scope && (pushPages.has(url.pathname) || pushDetail.test(url.pathname))) return url;
  } catch { /* An invalid route opens the notification center. */ }
  return fallback;
}

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { /* Use the notification center for malformed payloads. */ }
  const target = pushTarget(message?.url);
  const time = message?.reminderTime;
  const tag = message?.reminderTag;
  const reminder = target.pathname === '/agenda' && typeof time === 'string' && /^\d{2}:\d{2}$/.test(time);
  event.waitUntil(self.registration.showNotification(reminder ? 'Promemoria intervento · Imprelio' : 'Imprelio', {
    body: reminder ? 'Hai un intervento programmato alle ' + time + '.' : 'Hai un avviso urgente da consultare.',
    ...(reminder && typeof tag === 'string' && /^[a-zA-Z0-9_-]{32}$/.test(tag) ? { tag } : {}),
    icon: '/brand/imprelio-pwa-192.png',
    data: { url: target.pathname + target.search + target.hash },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = pushTarget(event.notification.data?.url).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = windows.find(client => client.url === target);
    if (existing) await existing.focus();
    else await self.clients.openWindow(target);
  })());
});
