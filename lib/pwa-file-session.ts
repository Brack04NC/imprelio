import type { DocumentMime } from './document-intake.ts';
import type { DocumentShareSource } from './document-share.ts';

export type OfflineFile = { source: DocumentShareSource; id: string; scope: string; name: string; mime: DocumentMime; blob: Blob };
export const offlineFilesClearedEvent = 'imprelio:offline-files-cleared';
export const offlineFileSession = {
  scope: null as string | null,
  files: new Map<string, OfflineFile>(),
  pending: new Map<string, { controller: AbortController; promise: Promise<OfflineFile> }>(),
};

export function clearOfflineFiles() {
  const { files, pending } = offlineFileSession;
  const hadFiles = files.size > 0 || pending.size > 0;
  for (const { controller } of pending.values()) controller.abort();
  pending.clear();
  files.clear();
  offlineFileSession.scope = null;
  if (hadFiles) window.dispatchEvent(new Event(offlineFilesClearedEvent));
}
