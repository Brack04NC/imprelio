import { clearExpiredBackups } from '@/lib/backup-jobs';
import { isAuthorizedPwaDispatch } from '@/lib/pwa-push-backend';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'private, no-store' };
  if (!isAuthorizedPwaDispatch(request.headers.get('authorization'))) {
    return Response.json({ error: 'Accesso negato.' }, { status: 401, headers });
  }
  try { return Response.json({ removed: await clearExpiredBackups() }, { headers }); }
  catch { return Response.json({ error: 'Pulizia incompleta.' }, { status: 503, headers }); }
}
