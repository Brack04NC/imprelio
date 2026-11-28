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

function startDownload(url: string, name?: string) {
  const link = document.createElement('a');
  link.download = name ?? '';
  link.href = url;
  document.body.append(link);
  try { link.click(); } finally { link.remove(); }
}

function nextPoll(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 1500);
    function abort() { window.clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function stagedDownload(org: string, preferences: unknown, onProgress: (count: number, total: number) => void, signal: AbortSignal) {
  const url = '/api/backup/jobs?' + new URLSearchParams({ azienda: org, job: crypto.randomUUID() });
  const cancel = () => { void fetch(url, { method: 'DELETE', keepalive: true }).catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const response = await fetch(url, { method: 'POST', body: JSON.stringify(preferences ?? {}), signal,
      cache: 'no-store', headers: { 'Content-Type': 'application/json' } });
    const job = await response.json().catch(() => null);
    if (!response.ok) throw new Error(job?.error ?? 'Impossibile avviare il backup.');
    if (job?.legacy) return null;
    let failures = 0;
    for (;;) {
      await nextPoll(signal);
      const reply = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]), cache: 'no-store' }).catch(() => null);
      signal.throwIfAborted();
      if ((!reply || reply.status >= 500) && ++failures <= 3) continue;
      const state = await reply?.json().catch(() => null);
      if (!reply?.ok || !state) throw new Error(state?.error || 'Impossibile verificare il backup.');
      failures = 0;
      if (state.total) onProgress(state.processed, state.total);
      if (state.state === 'ready') {
        signal.throwIfAborted();
        startDownload(url + '&download=1');
        return { missing: state.missing as number, unavailable: state.unavailable as number };
      }
      if (state.state !== 'running') throw new Error('Il backup è stato interrotto. Puoi avviarlo nuovamente.');
    }
  } catch (error) {
    if (!signal.aborted) cancel();
    throw error;
  } finally { signal.removeEventListener('abort', cancel); }
}

export async function downloadWorkspaceBackup(identity: Identity, preferences: unknown,
  onProgress: (current: number, total: number) => void, signal: AbortSignal) {
  if (!identity.demo) {
    const staged = await stagedDownload(identity.org.id, preferences, onProgress, signal);
    if (staged) return staged;
  }
  const now = new Date();
  const snapshot = await loadSnapshot(identity, signal);
  const result = await assembleBackup(identity, preferences, snapshot, now, file => readOriginal(identity, file, signal), onProgress, signal);
  signal.throwIfAborted();
  const url = URL.createObjectURL(result.blob);
  try { startDownload(url, backupFileName(identity.org.name, now)); }
  finally { window.setTimeout(() => URL.revokeObjectURL(url), 60_000); }
  return { missing: result.missing, unavailable: snapshot.unavailable.length };
}
