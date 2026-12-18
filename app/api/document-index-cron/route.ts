import { isAuthorizedCron } from '@/lib/cron-auth';
import { dispatchDocumentIndex, documentIndexCredentials } from '@/lib/document-index-worker';

export const runtime = 'nodejs';
export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  if (!isAuthorizedCron(request.headers.get('authorization'))) {
    return Response.json({ error: 'Accesso negato.' }, { status: 401, headers });
  }
  const credentials = documentIndexCredentials();
  if (!credentials) return Response.json({ error: 'Indicizzazione in attesa di configurazione.' }, { status: 503, headers });
  try {
    const result = await dispatchDocumentIndex(credentials);
    return Response.json(result, { headers });
  } catch {
    return Response.json({ error: 'Elaborazione documenti temporaneamente non disponibile.' }, { status: 503, headers });
  }
}
