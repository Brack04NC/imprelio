import { z } from 'zod';
import { session } from '@/lib/backend';
import { parseRestoreSubmission, restoreDataLimits, restoreResultSchema } from '@/lib/backup-restore';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function POST(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site'
    || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return json({ error: 'Richiesta non valida.' }, 400);
  }
  const parsed = z.uuid().toLowerCase().safeParse(new URL(request.url).searchParams.get('azienda'));
  if (!parsed.success) return json({ error: 'Azienda non valida.' }, 400);
  const org = parsed.data;
  const { identity, db } = await session(org);
  if (!db || identity?.org.id !== org || identity.org.role !== 'admin') {
    return json({ error: 'Il ripristino è riservato agli amministratori dell’azienda.' }, 403);
  }

  const declaredBytes = Number(request.headers.get('content-length') ?? 0);
  if (declaredBytes > restoreDataLimits.requestBytes) return json({ error: 'I dati superano il limite di un singolo ripristino.' }, 413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > restoreDataLimits.requestBytes) return json({ error: 'I dati superano il limite di un singolo ripristino.' }, 413);
  let payload;
  try { payload = parseRestoreSubmission(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))); }
  catch { return json({ error: 'I dati del ripristino non sono validi.' }, 400); }
  if (payload.source_org !== org) return json({ error: 'Seleziona l’azienda indicata nel manifesto del backup.' }, 409);

  const { data, error } = await db.rpc('imprelio_restore_backup', { org, payload });
  if (error?.code === 'PGRST202' || error?.code === '42883') return json({ error: 'Attiva il ripristino con la migrazione 062 di Supabase.' }, 503);
  if (error?.code === '42501') return json({ error: 'Ripristino riservato agli amministratori.' }, 403);
  if (error?.code === '22023') return json({ error: 'Controlla date, riferimenti e dati del backup. La transazione è stata annullata.' }, 400);
  const result = restoreResultSchema.safeParse(data);
  return error || !result.success ? json({ error: 'Impossibile completare il ripristino. Riprova.' }, 500) : json(result.data);
}
