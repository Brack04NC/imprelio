const version = 1; // IndexedDB layout; both snapshot formats use these stores.
export const incrementalFormat = 2;
const databaseName = 'imprelio-offline';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
let database;

function changed(id) {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel('imprelio-offline-vault');
  channel.postMessage(id ? { id } : {});
  channel.close();
}

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function db() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, version);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('vaults', { keyPath: 'metadata.id' });
      request.result.createObjectStore('pages', { keyPath: ['generation', 'dataset', 'number'] });
      request.result.createObjectStore('control');
    };
    request.onsuccess = () => {
      const connection = request.result;
      connection.onversionchange = () => { connection.close(); database = undefined; };
      resolve(connection);
    };
    request.onerror = () => { database = undefined; reject(request.error); };
  });
  return database;
}

async function transaction(names, mode, run) {
  const connection = await db();
  const tx = connection.transaction(names, mode);
  const complete = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error ?? new Error('Memoria offline non disponibile.'));
    tx.onerror = () => reject(tx.error);
  });
  complete.catch(() => {});
  let value;
  try { value = await run(tx); }
  catch (error) {
    try { tx.abort(); } catch { /* Already closed. */ }
    throw error;
  }
  await complete;
  return value;
}

function range(generation, dataset) {
  return dataset
    ? IDBKeyRange.bound([generation, dataset, 0], [generation, dataset, Number.MAX_SAFE_INTEGER])
    : IDBKeyRange.bound([generation], [generation, []]);
}

const checkTime = metadata => Number.isFinite(Date.parse(metadata.expiresAt)) && Date.parse(metadata.expiresAt) > Date.now();
const readVault = id => transaction(['vaults'], 'readonly', tx => result(tx.objectStore('vaults').get(id)));
const readAllVaults = () => transaction(['vaults'], 'readonly', tx => result(tx.objectStore('vaults').getAll()));

export async function listVaults() {
  return (await readAllVaults()).map(vault => vault.blocked ? { ...vault.metadata, blocked: true } : vault.metadata);
}

// Withdrawn catalogues lock the entire old generation immediately. Authorized, unchanged
// editions can still be re-encrypted during an online refresh with the user's passphrase.
export async function blockVault(id, updatedAt) {
  const blocked = await transaction(['vaults', 'control'], 'readwrite', async tx => {
    const store = tx.objectStore('vaults');
    const vault = await result(store.get(id));
    if (!vault || vault.blocked || vault.metadata.updatedAt !== updatedAt) return false;
    store.put({ ...vault, blocked: true });
    tx.objectStore('control').put(crypto.randomUUID(), 'epoch');
    return true;
  });
  if (blocked) changed(id);
}

export async function deleteVault(id, updatedAt) {
  await transaction(['vaults', 'pages', 'control'], 'readwrite', async tx => {
    const store = tx.objectStore('vaults');
    const vault = await result(store.get(id));
    if (!vault || (updatedAt && vault.metadata.updatedAt !== updatedAt)) return;
    tx.objectStore('control').put(crypto.randomUUID(), 'epoch');
    tx.objectStore('pages').delete(range(vault.generation));
    store.delete(id);
  });
  changed(id);
}

export async function deleteAllVaults() {
  await transaction(['vaults', 'pages', 'control'], 'readwrite', tx => {
    const control = tx.objectStore('control');
    control.clear();
    control.put(crypto.randomUUID(), 'epoch');
    tx.objectStore('vaults').clear();
    tx.objectStore('pages').clear();
  });
  changed();
}

async function derive(secret, salt) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function associated(metadata, generation, dataset, number) {
  return encoder.encode(JSON.stringify([metadata, generation, dataset, number]));
}

async function seal(key, value, additionalData) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const valueBytes = encoder.encode(JSON.stringify(value));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, valueBytes);
  return { iv, cipher };
}

async function unseal(key, value, additionalData) {
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: value.iv, additionalData }, key, value.cipher);
  return JSON.parse(decoder.decode(plaintext));
}

export async function openVault(id, secret) {
  const vault = await readVault(id);
  if (!vault || vault.blocked || ![1, 2].includes(vault.metadata.schema) || !checkTime(vault.metadata)) {
    throw new Error('La copia è scaduta o non è più disponibile. Accedi online per aggiornarla.');
  }
  let key = await derive(secret, vault.salt);
  try { await unseal(key, vault.check, associated(vault.metadata, vault.generation, '', 0)); }
  catch { throw new Error('Passphrase errata o copia non leggibile.'); }
  return {
    metadata: vault.metadata,
    async readAll(dataset) {
      const stillPresent = await readVault(id);
      if (!key || !checkTime(vault.metadata) || stillPresent?.generation !== vault.generation || stillPresent.blocked) {
        throw new Error('La copia è stata bloccata. Aprila di nuovo.');
      }
      const pages = await transaction(['pages'], 'readonly', tx => result(tx.objectStore('pages').getAll(range(vault.generation, dataset))));
      const rows = [];
      for (const page of pages) {
        if (!key) throw new Error('La copia è stata bloccata.');
        const values = await unseal(key, page, associated(vault.metadata, vault.generation, dataset, page.number));
        for (const value of values) rows.push(value);
      }
      const current = await readVault(id);
      if (!key || !checkTime(vault.metadata) || current?.generation !== vault.generation || current.blocked) {
        throw new Error('La copia è stata bloccata. Aprila di nuovo.');
      }
      return rows;
    },
    close() { key = null; },
  };
}

export async function saveVault(metadata, secret, getPage, finalize, progress, signal, catalogs) {
  const generation = crypto.randomUUID();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const [epoch, original] = await transaction(['control', 'vaults'], 'readonly', tx => Promise.all([
    result(tx.objectStore('control').get('epoch')), result(tx.objectStore('vaults').get(metadata.id)),
  ]));
  const key = await derive(secret, salt);
  let previousKey;
  let previousEditions;
  if (catalogs && original?.metadata.schema === 2 && original.metadata.orgId === metadata.orgId
      && original.metadata.accountId === metadata.accountId && original.metadata.scopeRevision === metadata.scopeRevision) {
    try {
      previousKey = await derive(secret, original.salt);
      const header = await unseal(previousKey, original.check, associated(original.metadata, original.generation, '', 0));
      previousEditions = header.editions;
    } catch { /* A different passphrase or format requires a fresh download. */ }
  }
  const editions = {};
  let committed = false;
  let bytes = 0;
  let total = 0;
  try {
    // Discard interrupted downloads while leaving recent preparations in other tabs intact.
    await transaction(['control', 'pages'], 'readwrite', async tx => {
      const control = tx.objectStore('control');
      const stages = await result(control.getAllKeys());
      for (const stage of stages) {
        if (typeof stage !== 'string' || !stage.startsWith('stage:')) continue;
        const started = await result(control.get(stage));
        if (Date.now() - started < 24 * 60 * 60 * 1000) continue;
        tx.objectStore('pages').delete(range(stage.slice(6)));
        control.delete(stage);
      }
      control.put(Date.now(), 'stage:' + generation);
    });
    for (const { key: dataset } of metadata.datasets) {
      let number = 0;
      async function storePage(rows) {
        signal?.throwIfAborted();
        const page = await seal(key, rows, associated(metadata, generation, dataset, number));
        await transaction(['pages', 'control'], 'readwrite', async tx => {
          if (await result(tx.objectStore('control').get('epoch')) !== epoch) throw new Error('L’accesso è cambiato. Riprova.');
          tx.objectStore('pages').put({ generation, dataset, number, ...page });
        });
        bytes += page.cipher.byteLength;
        total += rows.length;
        number++;
        progress({ bytes, total, dataset });
      }
      async function download(fetchPage) {
        let cursor = null;
        do {
          signal?.throwIfAborted();
          const { rows, nextCursor } = await fetchPage(cursor);
          if (!Array.isArray(rows) || (nextCursor !== null && (typeof nextCursor !== 'string' || nextCursor === cursor))) {
            throw new Error('La copia ricevuta è incompleta. Riprova.');
          }
          await storePage(rows);
          cursor = nextCursor;
        } while (cursor !== null);
      }
      if (dataset !== 'regional_catalog_entries' || !catalogs) {
        await download(cursor => getPage(dataset, cursor));
        continue;
      }
      for (const edition of catalogs.editions) {
        const start = number;
        const previous = previousEditions?.[edition.id];
        if (previous?.version === edition.version && previousKey) {
          const initialBytes = bytes, initialTotal = total;
          for (let i = 0; i < previous.count; i++) {
            signal?.throwIfAborted();
            const index = previous.start + i;
            const old = await transaction(['pages'], 'readonly', tx =>
              result(tx.objectStore('pages').get([original.generation, dataset, index])));
            let rows;
            try {
              rows = await unseal(previousKey, old, associated(original.metadata, original.generation, dataset, index));
            } catch {
              // A locally damaged edition can be recovered from the current authorized server copy.
              if (number > start) await transaction(['pages'], 'readwrite', tx => {
                tx.objectStore('pages').delete(IDBKeyRange.bound([generation, dataset, start], [generation, dataset, number - 1]));
              });
              number = start;
              bytes = initialBytes;
              total = initialTotal;
              break;
            }
            await storePage(rows);
          }
        }
        if (number === start) await download(cursor => catalogs.getPage(edition, cursor));
        editions[edition.id] = { version: edition.version, start, count: number - start };
      }
    }
    const check = await seal(key, catalogs ? { editions } : true, associated(metadata, generation, '', 0));
    await finalize();
    signal?.throwIfAborted();
    if (!checkTime(metadata)) throw new Error('La preparazione della copia è scaduta. Riprova.');
    await transaction(['vaults', 'pages', 'control'], 'readwrite', async tx => {
      const control = tx.objectStore('control');
      if (await result(control.get('epoch')) !== epoch) throw new Error('L’accesso è cambiato. Riprova.');
      const previous = await result(tx.objectStore('vaults').get(metadata.id));
      if (previous?.generation !== original?.generation) throw new Error('La copia è stata aggiornata in un’altra finestra. Riprova.');
      signal?.throwIfAborted();
      tx.objectStore('vaults').put({ metadata, generation, bytes, total, salt, check });
      control.delete('stage:' + generation);
      if (previous) tx.objectStore('pages').delete(range(previous.generation));
    });
    committed = true;
    changed(metadata.id);
    return { bytes, total };
  } finally {
    if (!committed) {
      await transaction(['pages', 'control'], 'readwrite', tx => {
        tx.objectStore('pages').delete(range(generation));
        tx.objectStore('control').delete('stage:' + generation);
      }).catch(() => {});
    }
  }
}
