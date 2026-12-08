import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { pwaPushCredentials } from '@/lib/pwa-push-backend';
import { pwaPushAction, pwaPushDeviceCookie, pwaPushStatus } from '@/lib/pwa-push';

const headers = { 'Cache-Control': 'private, no-store' };
const maxBody = 4096;

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

async function push(request: NextRequest) {
  const org = z.uuid().safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!org.success || request.headers.get('sec-fetch-site') === 'cross-site') return failure('Richiesta non valida.', 400);
  try {
    const { db, identity } = await session(org.data);
    if (!db || identity?.org.id !== org.data) return failure('Azienda non accessibile.', 403);
    const previousDevice = z.uuid().safeParse(request.cookies.get(pwaPushDeviceCookie)?.value);
    const device = previousDevice.success ? previousDevice.data : randomUUID();
    const credentials = pwaPushCredentials();
    if (request.method === 'POST') {
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json'
        || Number(request.headers.get('content-length')) > maxBody) return failure('Richiesta non valida.', 400);
      let input: unknown;
      try {
        const text = await request.text();
        if (Buffer.byteLength(text) > maxBody) return failure('Richiesta non valida.', 400);
        input = JSON.parse(text);
      } catch { return failure('Richiesta non valida.', 400); }
      const parsed = pwaPushAction.safeParse(input);
      if (!parsed.success) return failure('Controlla la sottoscrizione e le categorie selezionate.', 400);
      const action = parsed.data;
      if (!credentials && (action.action === 'subscribe' || (action.action === 'configure' && action.enabled))) {
        return failure('Le notifiche push non sono configurate sul server.', 503);
      }
      if (action.action === 'configure' && identity.org.role !== 'admin') return failure('Operazione riservata agli amministratori.', 403);
      const { error } = action.action === 'configure'
        ? await db.rpc('imprelio_configure_pwa_push', { org: org.data, enabled: action.enabled })
        : action.action === 'unsubscribe'
          ? await db.rpc('imprelio_unsubscribe_pwa_push', { org: org.data, device })
          : await db.rpc('imprelio_subscribe_pwa_push', {
            org: org.data, device, endpoint: action.subscription.endpoint, p256dh: action.subscription.keys.p256dh,
            auth_secret: action.subscription.keys.auth, categories: action.categories,
          });
      if (error) throw error;
    }
    const { data, error } = await db.rpc('imprelio_pwa_push_preferences', { org: org.data, device });
    if (error) throw error;
    const response = NextResponse.json(pwaPushStatus.parse({
      ...data, publicKey: credentials?.vapidDetails.publicKey ?? null,
    }), { headers });
    if (!previousDevice.success) response.cookies.set(pwaPushDeviceCookie, device, {
      path: '/', httpOnly: true, sameSite: 'strict', secure: request.nextUrl.protocol === 'https:', maxAge: 365 * 86_400,
    });
    return response;
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === '42501') return failure('Operazione non autorizzata per questa azienda.', 403);
    if (code === 'PGRST202' || code === '42883') return failure('Aggiorna Supabase alla migrazione 034 per usare le notifiche push.', 503);
    if (code === 'PT409') return failure('Hai raggiunto il limite di dispositivi associati.', 409);
    if (code === '23505') return failure('Le notifiche di questo browser sono già associate a un altro profilo. Esci dal profilo precedente e riprova.', 409);
    return failure('Impossibile aggiornare le notifiche sul dispositivo.', 500);
  }
}

export { push as GET, push as POST };
