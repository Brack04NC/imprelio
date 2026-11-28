import { after } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { backupStatus, buildBackup, cancelBackup, clearExpiredBackups, downloadBackupJob, startBackup } from '@/lib/backup-jobs';
import { performanceEnabled } from '@/lib/performance-rollout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
const params = z.object({ azienda: z.uuid().toLowerCase(), job: z.uuid().toLowerCase() });

async function handle(request: Request) {
  const url = new URL(request.url);
  const parsed = params.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return json({ error: 'Richiesta di backup non valida.' }, 400);
  const { azienda, job } = parsed.data;
  if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('origin') && request.headers.get('origin') !== url.origin) {
    return json({ error: 'Origine non consentita.' }, 403);
  }
  try {
    const { identity, db } = await session(azienda);
    if (!db || !identity?.accountId || identity.org.id !== azienda || identity.org.role !== 'admin') {
      return json({ error: 'Il backup è riservato agli amministratori dell’azienda.' }, 403);
    }
    const owner = { id: job, organization_id: azienda, user_id: identity.accountId };
    if (request.method === 'POST') {
      if (!performanceEnabled('backup', azienda)) return json({ legacy: true });
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return json({ error: 'Formato non valido.' }, 415);
      const input = await request.text();
      if (input.length > 128 * 1024) return json({ error: 'Impostazioni troppo grandi per il backup.' }, 413);
      let preferences: unknown;
      try { preferences = z.json().parse(JSON.parse(input)); } catch { return json({ error: 'Impostazioni non valide.' }, 400); }
      const result = await startBackup(owner, identity);
      if (result === 'busy') return json({ error: 'Un altro backup è in corso. Attendi il completamento.' }, 409);
      if (result === 'started') after(() => buildBackup(owner, db, identity, preferences));
      return json({ state: 'running' }, 202);
    }
    if (request.method === 'DELETE') { await cancelBackup(owner); return new Response(null, { status: 204, headers }); }
    if (url.searchParams.get('download') === '1') return downloadBackupJob(owner, request);
    const current = await backupStatus(owner);
    if (!current) {
      after(() => clearExpiredBackups(5_000).then(() => {}));
      return json({ error: 'Il backup è scaduto. Avvia una nuova esportazione.' }, 404);
    }
    return json(current);
  } catch {
    return json({ error: 'Impossibile preparare il backup. Riprova.' }, 503);
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
