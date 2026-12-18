import { z } from 'zod';
import { session } from '@/lib/backend';
import { parseRestoreSubmission, restoreDataLimits, restoreResultSchema } from '@/lib/backup-restore';
import { documentRestoreResultSchema, isDocumentRestoreSubmission, parseDocumentRestoreSubmission } from '@/lib/backup-document-restore';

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
  const tooLarge = () => json({ error: 'I dati superano il limite di un singolo ripristino.' }, 413);
  if (declaredBytes > restoreDataLimits.requestBytes) return tooLarge();
  const invalid = () => json({ error: 'I dati del ripristino non sono validi.' }, 400);
  const reader = request.body?.getReader();
  if (!reader) return invalid();
  let payload;
  try {
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > restoreDataLimits.requestBytes) {
        void reader.cancel().catch(() => undefined);
        return tooLarge();
      }
      chunks.push(value);
    }
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes));
    const raw: unknown = JSON.parse(decoded);
    payload = isDocumentRestoreSubmission(raw) ? parseDocumentRestoreSubmission(raw) : parseRestoreSubmission(raw);
  } catch {
    return invalid();
  } finally {
    reader.releaseLock();
  }
  if (payload.source_org !== org) return json({ error: 'Seleziona l’azienda indicata nel manifesto del backup.' }, 409);

  const documents = 'type' in payload;
  const rpc = documents ? 'imprelio_restore_document_backup' : 'imprelio_restore_backup';
  const { data, error } = await db.rpc(rpc, { org, payload });
  if (error?.code === 'PGRST202' || error?.code === '42883') {
    return json({ error: documents ? 'Attiva il ripristino documenti con la migrazione 091 di Supabase.'
      : 'Attiva il ripristino con la migrazione 062 di Supabase.' }, 503);
  }
  if (error?.code === '42501') return json({ error: 'Ripristino riservato agli amministratori.' }, 403);
  if (error?.code === '22023') return json({ error: 'Controlla date, riferimenti e dati del backup. La transazione è stata annullata.' }, 400);
  const result = documents ? documentRestoreResultSchema.safeParse(data) : restoreResultSchema.safeParse(data);
  return error || !result.success ? json({ error: 'Impossibile completare il ripristino. Riprova.' }, 500) : json(result.data);
}
