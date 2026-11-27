'use client';

import { assembleBackup, backupFileName, backupSnapshotSchema, type BackupOriginal } from './backup';
import { readDemoBackup } from './backup-demo';
import { readDemoDocument } from './document-intake-client';
import type { Identity } from './domain';

function cloudUrl(identity: Identity, original?: BackupOriginal) {
  const params = new URLSearchParams({ azienda: identity.org.id });
  if (original) {
    params.set('source', original.source);
    params.set('id', original.id);
  }
  return `/api/backup?${params}`;
}

async function loadSnapshot(identity: Identity, signal: AbortSignal) {
  if (identity.demo) return readDemoBackup(identity, signal);
  const response = await fetch(cloudUrl(identity), { signal, cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || 'Impossibile leggere i dati dell’azienda. Riprova.');
  return backupSnapshotSchema.parse(payload);
}

async function readOriginal(identity: Identity, file: BackupOriginal, signal: AbortSignal) {
  if (identity.demo) return readDemoDocument(file);
  const response = await fetch(cloudUrl(identity, file), { signal, cache: 'no-store' });
  if (!response.ok || response.headers.get('content-type') !== file.mime_type) {
    await response.body?.cancel().catch(() => {});
    throw new Error('L’originale non è più disponibile.');
  }
  return response.blob();
}

export async function downloadWorkspaceBackup(identity: Identity, preferences: unknown,
  onProgress: (current: number, total: number) => void, signal: AbortSignal) {
  const now = new Date();
  const snapshot = await loadSnapshot(identity, signal);
  const result = await assembleBackup(identity, preferences, snapshot, now, file => readOriginal(identity, file, signal), onProgress, signal);
  signal.throwIfAborted();
  const url = URL.createObjectURL(result.blob);
  const link = document.createElement('a');
  link.download = backupFileName(identity.org.name, now);
  link.href = url;
  document.body.append(link);
  try { link.click(); }
  finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  return { missing: result.missing, unavailable: snapshot.unavailable.length };
}
