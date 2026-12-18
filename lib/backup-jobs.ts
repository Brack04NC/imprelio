import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { database } from './backend';
import { backupFileName, streamWorkspaceBackup, type BackupOriginal } from './backup';
import { cloudBackupContents } from './backup-backend';
import { backupChunks, backupDownloadResponse } from './backup-chunks';
import { openDocument } from './document-intake-backend';
import type { Identity } from './domain';

type Database = Awaited<ReturnType<typeof database>>;
type Owner = { id: string; organization_id: string; user_id: string };
type Job = Owner & { state: 'running' | 'failed' | 'cancelled' | 'ready'; processed: number; total: number;
  chunks: number; size_bytes: number; missing: number; unavailable: number; file_name: string; expires_at: string };
const bucket = 'temporary-backups';
const noStore = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

function storageService() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new Error('Storage per i backup non configurato.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
type Service = ReturnType<typeof storageService>;
const chunkPrefix = (owner: Owner) => owner.organization_id + '/' + owner.id;
const chunkName = (index: number) => String(index).padStart(8, '0');

async function metadata(service: Service, owner: Owner) {
  const { data, error } = await service.from('backup_jobs').select('*').match(owner).maybeSingle<Job>();
  if (error) throw error;
  return data;
}

export async function startBackup(owner: Owner, identity: Identity) {
  const service = storageService();
  const now = new Date();
  const scope = { organization_id: owner.organization_id, user_id: owner.user_id };
  const { error: expireError } = await service.from('backup_jobs').update({ state: 'failed' })
    .match(scope).eq('state', 'running').lte('expires_at', now.toISOString());
  if (expireError) throw expireError;
  const { error } = await service.from('backup_jobs').insert({ ...owner, file_name: backupFileName(identity.org.name, now) });
  if (error?.code === '23505') {
    // An interrupted browser may retry the same start request. Do not launch a second worker.
    const existing = await metadata(service, owner);
    return existing ? 'existing' : 'busy';
  }
  if (error) throw error;
  return 'started';
}

async function removeChunks(service: Service, owner: Owner) {
  const storage = service.storage.from(bucket);
  const prefix = chunkPrefix(owner);
  for (;;) {
    const files = await storage.list(prefix, { limit: 100 });
    if (files.error) throw files.error;
    if (!files.data.length) return;
    const removed = await storage.remove(files.data.map(file => prefix + '/' + file.name));
    if (removed.error) throw removed.error;
  }
}

async function stillAdmin(db: Database, owner: Owner) {
  const { data, error } = await db.from('organization_members').select('user_id').eq('organization_id', owner.organization_id)
    .eq('user_id', owner.user_id).eq('active', true).eq('role', 'admin').maybeSingle();
  if (!data || error) throw new Error('Accesso al backup scaduto.');
}

async function originalStream(db: Database, org: string, file: BackupOriginal, signal: AbortSignal) {
  const url = await openDocument(db, org, file.id, file.source, true);
  const response = await fetch(url, { headers: { 'Accept-Encoding': 'identity' }, signal, cache: 'no-store', redirect: 'error' });
  if (response.status !== 200 || !response.body || response.headers.get('content-type')?.split(';')[0] !== file.mime_type
    || Number(response.headers.get('content-length')) !== file.size_bytes) {
    await response.body?.cancel();
    throw new Error('Originale incompleto.');
  }
  let read = 0;
  return response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, target) {
      read += chunk.byteLength;
      if (read > file.size_bytes) throw new Error('Originale cambiato durante la lettura.');
      target.enqueue(chunk);
    },
    flush() {
      if (read !== file.size_bytes) throw new Error('Originale incompleto.');
    },
  }), { signal });
}

export async function buildBackup(owner: Owner, db: Database, identity: Identity, preferences: unknown) {
  const service = storageService();
  // Leave room within Vercel's five-minute invocation to mark and clean an interrupted job.
  const stop = new AbortController();
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(260_000)]);
  let processed = 0;
  let total = 0;
  let chunks = 0;
  let bytes = 0;
  let nextCheck = 0;
  async function check(force = false) {
    signal.throwIfAborted();
    if (!force && Date.now() < nextCheck) return;
    try { await stillAdmin(db, owner); }
    catch (error) { stop.abort(error); throw error; }
    const { data, error } = await service.from('backup_jobs').update({ processed, total }).match(owner)
      .eq('state', 'running').gt('expires_at', new Date().toISOString()).select('id').maybeSingle();
    if (error || !data) {
      stop.abort(new Error('Esportazione interrotta.'));
      signal.throwIfAborted();
    }
    nextCheck = Date.now() + 2_000;
  }
  try {
    await check(true);
    const contents = cloudBackupContents(db, owner.organization_id, signal, check);
    const archive = await streamWorkspaceBackup(identity, preferences, contents, new Date(),
      async file => { await check(); return originalStream(db, owner.organization_id, file, signal); },
      (current, count) => { processed = current; total = count; }, signal);
    for await (const part of backupChunks(archive.stream, signal)) {
      await check();
      const result = await service.storage.from(bucket).upload(chunkPrefix(owner) + '/' + chunkName(chunks), part,
        { contentType: 'application/octet-stream', cacheControl: '0' });
      if (result.error) throw result.error;
      chunks++;
      bytes += part.byteLength;
    }
    await check(true);
    const { data, error } = await service.from('backup_jobs').update({
      state: 'ready', chunks, size_bytes: bytes, processed, total, missing: archive.missing.length,
      unavailable: contents.unavailable.length, expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    }).match(owner).eq('state', 'running').select('id').maybeSingle();
    if (error || !data) throw new Error('Esportazione interrotta.');
  } catch {
    await service.from('backup_jobs').update({ state: 'failed' }).match(owner).eq('state', 'running');
    await removeChunks(service, owner).catch(() => {}); // The scheduled sweep retries failed deletions.
  }
}

export async function backupStatus(owner: Owner) {
  const job = await metadata(storageService(), owner);
  if (!job || Date.parse(job.expires_at) <= Date.now()) return null;
  const { state, processed, total, unavailable, missing } = job;
  return { state, processed, total, unavailable, missing };
}

export async function cancelBackup(owner: Owner) {
  const service = storageService();
  const { data, error } = await service.from('backup_jobs').update({ state: 'cancelled' }).match(owner)
    .in('state', ['running', 'ready']).select('id').maybeSingle();
  if (error) throw error;
  if (data) await removeChunks(service, owner);
}

export async function clearExpiredBackups(maxMs = 45_000) {
  const service = storageService();
  const until = Date.now() + maxMs;
  // A download accepted just before expiry may still be streaming from its immutable parts.
  const expired = new Date(Date.now() - 300_000).toISOString();
  let removed = 0;
  while (Date.now() < until) {
    const { data, error } = await service.from('backup_jobs').select('id,organization_id,user_id')
      .lte('expires_at', expired).order('expires_at').limit(20).overrideTypes<Owner[], { merge: false }>();
    if (error) throw error;
    for (const owner of data) {
      await removeChunks(service, owner);
      const result = await service.from('backup_jobs').delete().match(owner).lte('expires_at', new Date().toISOString());
      if (result.error) throw result.error;
      removed++;
      if (Date.now() >= until) break;
    }
    if (data.length < 20) break;
  }
  return removed;
}

export async function downloadBackupJob(owner: Owner, request: Request) {
  const service = storageService();
  const job = await metadata(service, owner);
  if (job?.state !== 'ready' || Date.parse(job.expires_at) <= Date.now()) return new Response(null, { status: 404, headers: noStore });
  return backupDownloadResponse(request, job.file_name, job.size_bytes, async index => {
    const { data, error } = await service.storage.from(bucket).download(chunkPrefix(owner) + '/' + chunkName(index));
    if (error) throw error;
    return data;
  });
}
