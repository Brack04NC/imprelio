import { isAuthorizedCron } from '@/lib/cron-auth';
import { dispatchFeedbackEmail } from '@/lib/feedback-email';

export const runtime = 'nodejs';
export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  if (!isAuthorizedCron(request.headers.get('authorization'))) {
    return Response.json({ error: 'Accesso negato.' }, { status: 401, headers });
  }
  try {
    const result = await dispatchFeedbackEmail();
    if (!result) return Response.json({ error: 'Configurazione email delle segnalazioni incompleta.' }, { status: 503, headers });
    return Response.json(result, { status: result.failed ? 503 : 200, headers });
  } catch {
    return Response.json({ error: 'Invio delle segnalazioni in attesa.' }, { status: 503, headers });
  }
}
