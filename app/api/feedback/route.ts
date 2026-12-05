import { after, NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { feedbackInboxSchema, feedbackInputSchema, feedbackMaxPage } from '@/lib/feedback';
import { dispatchFeedbackEmail } from '@/lib/feedback-email';

const headers = { 'Cache-Control': 'private, no-store' };
const idSchema = z.uuid();
const maxBodyBytes = 20_000;

function failure(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

function unavailable(code?: string) {
  return ['42883', 'PGRST202'].includes(code ?? '')
    ? failure('Le segnalazioni saranno disponibili dopo l’aggiornamento del database alla versione 073.', 503)
    : null;
}

export async function GET(request: NextRequest) {
  const rawPage = request.nextUrl.searchParams.get('pagina') ?? '1';
  const page = Number(rawPage);
  const reference = request.nextUrl.searchParams.get('riferimento');
  if (reference !== null && !idSchema.safeParse(reference).success) return failure('Riferimento non valido.', 400);
  if (!/^\d{1,4}$/.test(rawPage) || page < 1 || page > feedbackMaxPage) {
    return failure('Pagina delle segnalazioni non valida.', 400);
  }
  try {
    const { db, signedIn } = await session();
    if (!db || !signedIn) return failure('Accedi a Imprelio per continuare.', 401);
    const { data, error } = reference
      ? await db.rpc('imprelio_feedback_lookup', { report_id: reference })
      : await db.rpc('imprelio_feedback_inbox', { requested_page: page });
    if (error?.code === '42501') return failure('L’elenco è riservato agli amministratori della piattaforma.', 403);
    if (reference && ['42883', 'PGRST202'].includes(error?.code ?? '')) {
      return failure('Applica la migrazione 079 per cercare le segnalazioni per riferimento.', 503);
    }
    if (error) return unavailable(error.code) ?? failure('Impossibile caricare le segnalazioni. Riprova.', 500);
    return NextResponse.json(feedbackInboxSchema.parse(data), { headers });
  } catch {
    return failure('Impossibile caricare le segnalazioni. Riprova.', 500);
  }
}

export async function POST(request: NextRequest) {
  const org = idSchema.safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!org.success || request.headers.get('sec-fetch-site') === 'cross-site'
    || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return failure('Richiesta di invio non valida.', 400);
  }
  if (Number(request.headers.get('content-length')) > maxBodyBytes) return failure('La segnalazione è troppo lunga.', 413);

  try {
    const { db, identity, signedIn } = await session(org.data);
    if (!db || !signedIn) return failure('Accedi a Imprelio per inviare la segnalazione.', 401);
    if (identity?.org.id !== org.data) return failure('L’azienda selezionata non è accessibile.', 403);

    const reader = request.body?.getReader();
    if (!reader) return failure('Compila titolo e descrizione.', 400);
    let bytes = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) {
        await reader.cancel();
        return failure('La segnalazione è troppo lunga.', 413);
      }
      chunks.push(value);
    }
    let input: unknown;
    try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { return failure('Richiesta di invio non valida.', 400); }

    const parsed = feedbackInputSchema.safeParse(input);
    if (!parsed.success) return failure('Controlla il tipo, il titolo e la descrizione della segnalazione.', 400);
    const { requestId, kind, title, description } = parsed.data;
    const { data, error } = await db.rpc('imprelio_submit_feedback', { org: org.data, request_id: requestId, kind, title, description });
    if (error?.code === '42501') return failure('L’azienda selezionata non è accessibile.', 403);
    if (error?.code === 'PT429') return failure('Hai raggiunto il limite orario di segnalazioni. Riprova più tardi.', 429);
    if (error?.code === '22023') return failure('Controlla il titolo e la descrizione della segnalazione.', 400);
    if (error) return unavailable(error.code) ?? failure('Impossibile confermare l’invio. Riprova con lo stesso testo.', 500);
    const id = idSchema.parse(data);
    after(async () => {
      try {
        const result = await dispatchFeedbackEmail(id);
        if (!result || result.failed) console.warn('Inoltro email della segnalazione in attesa.');
      } catch {
        console.warn('Inoltro email della segnalazione in attesa.');
      }
    });
    return NextResponse.json({ id }, { status: 201, headers });
  } catch {
    return failure('Impossibile confermare l’invio. Riprova con lo stesso testo.', 500);
  }
}
