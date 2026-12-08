import { dispatchAgendaReminders, isAuthorizedPwaDispatch, pwaPushCredentials, recordAgendaReminderCheck } from '@/lib/pwa-push-backend';

export const runtime = 'nodejs';
export const maxDuration = 60;
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request) {
  if (!isAuthorizedPwaDispatch(request.headers.get('authorization'))) {
    return Response.json({ error: 'Accesso negato.' }, { status: 401, headers });
  }
  const credentials = pwaPushCredentials();
  if (!credentials) {
    console.warn('Promemoria agenda: configurazione push mancante.');
    return Response.json({ error: 'Notifiche push non configurate.' }, { status: 503, headers });
  }
  try {
    const delivery = await dispatchAgendaReminders(credentials);
    await recordAgendaReminderCheck(credentials, !delivery.failed);
    if (delivery.checked || delivery.failed) console.info('Promemoria agenda: esito invio.', delivery);
    return Response.json(delivery, { headers, status: delivery.failed ? 503 : 200 });
  } catch {
    await recordAgendaReminderCheck(credentials, false);
    console.error('Promemoria agenda: esecuzione non completata.');
    return Response.json({ error: 'Invio non completato.' }, { status: 503, headers });
  }
}
