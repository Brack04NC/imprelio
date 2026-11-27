import { documentMaxBytes, documentMimeSchema, type DocumentMime } from './document-intake.ts';
import { internalDocumentPath, type DocumentShareSource } from './document-share.ts';
import type { Identity } from './domain';

type FileReference = { source: DocumentShareSource; id: string };
type ArchiveFile = FileReference & { file_name: string; mime_type: string; size_bytes: number };
export type OfflineFile = FileReference & { scope: string; name: string; mime: DocumentMime; blob: Blob };

const files = new Map<string, OfflineFile>();
const pending = new Map<string, { controller: AbortController; promise: Promise<OfflineFile> }>();
const maxFiles = 12;
const maxBytes = 75 * 1024 * 1024;
let activeScope: string | null = null;

export const offlineFilesClearedEvent = 'imprelio:offline-files-cleared';

export function offlineFileScope(identity: Identity) {
  return JSON.stringify([identity.demo, identity.org.id, identity.email, identity.org.role]);
}

function fileKey(source: DocumentShareSource, id: string) { return `${source}:${id}`; }

export function offlineFiles(scope: string): FileReference[] {
  if (scope !== activeScope) return [];
  return Array.from(files.values(), ({ source, id }) => ({ source, id }));
}

export function openOfflineFile(scope: string, source: DocumentShareSource, id: string) {
  return scope === activeScope ? files.get(fileKey(source, id)) ?? null : null;
}

export function clearOfflineFiles() {
  const hadFiles = files.size > 0 || pending.size > 0;
  for (const { controller } of pending.values()) controller.abort();
  pending.clear();
  files.clear();
  activeScope = null;
  if (hadFiles) window.dispatchEvent(new Event(offlineFilesClearedEvent));
}

export function forgetOfflineFile(scope: string, source: DocumentShareSource, id: string) {
  if (scope !== activeScope) return;
  const key = fileKey(source, id);
  pending.get(key)?.controller.abort();
  pending.delete(key);
  if (files.delete(key)) window.dispatchEvent(new Event(offlineFilesClearedEvent));
}

async function readCompleteFile(organization: string, archive: ArchiveFile, mime: DocumentMime, signal: AbortSignal) {
  const response = await fetch(internalDocumentPath({ azienda: organization, fonte: archive.source, id: archive.id }, true), {
    signal, cache: 'no-store', redirect: 'error', credentials: 'same-origin', referrerPolicy: 'no-referrer',
  });
  const actual = response.headers.get('content-type')?.split(';', 1)[0].trim();
  const declaredLength = response.headers.get('content-length');
  if (response.status !== 200 || actual !== mime || !response.body || response.headers.has('content-range')
    || (declaredLength !== null && Number(declaredLength) !== archive.size_bytes)) {
    await response.body?.cancel().catch(() => {});
    if ([401, 403, 404].includes(response.status)) {
      throw new DOMException('Il file originale non è più accessibile.', 'NotAllowedError');
    }
    throw new Error('Impossibile caricare il file originale. Riprova con la connessione attiva.');
  }

  const bytes = new Uint8Array(archive.size_bytes);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > bytes.byteLength) throw new Error('La dimensione del file non coincide.');
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== bytes.byteLength) throw new Error('Il caricamento del file non è completo.');
    signal.throwIfAborted();
    return new Blob([bytes], { type: mime });
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function remember(file: OfflineFile) {
  const key = fileKey(file.source, file.id);
  files.delete(key);
  files.set(key, file);
  let bytes = Array.from(files.values()).reduce((sum, item) => sum + item.blob.size, 0);
  for (const [oldKey, item] of files) {
    if (bytes <= maxBytes && files.size <= maxFiles) break;
    files.delete(oldKey);
    bytes -= item.blob.size;
  }
}

export async function loadOfflineFile(identity: Identity, archive: ArchiveFile): Promise<OfflineFile> {
  const mime = documentMimeSchema.safeParse(archive.mime_type);
  if (identity.demo || !mime.success || !Number.isSafeInteger(archive.size_bytes) || archive.size_bytes < 1 || archive.size_bytes > documentMaxBytes) {
    throw new Error('Questo file può essere aperto dal visualizzatore del browser.');
  }
  const scope = offlineFileScope(identity);
  if (activeScope !== scope) {
    clearOfflineFiles();
    activeScope = scope;
  }
  const key = fileKey(archive.source, archive.id);
  const existing = pending.get(key);
  if (existing) return existing.promise;
  if (pending.size >= 2) throw new Error('Attendi che i file in apertura siano caricati e riprova.');

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 30_000);
  const promise = readCompleteFile(identity.org.id, archive, mime.data, controller.signal).then(blob => {
    controller.signal.throwIfAborted();
    const file = { scope, source: archive.source, id: archive.id, name: archive.file_name, mime: mime.data, blob };
    remember(file);
    return file;
  }).catch((failure: unknown) => {
    if (!controller.signal.aborted && activeScope === scope && failure instanceof DOMException && failure.name === 'NotAllowedError') {
      if (files.delete(key)) window.dispatchEvent(new Event(offlineFilesClearedEvent));
    }
    throw failure;
  }).finally(() => {
    window.clearTimeout(timer);
    if (pending.get(key)?.controller === controller) pending.delete(key);
  });
  pending.set(key, { controller, promise });
  return promise;
}
