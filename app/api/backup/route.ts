import { z } from 'zod';
import { session } from '@/lib/backend';
import { readCloudBackup, streamBackupSnapshot } from '@/lib/backup-backend';
import { documentMimeSchema } from '@/lib/document-intake';
import { DocumentIntakeError, openDocument } from '@/lib/document-intake-backend';
import { documentShareSource } from '@/lib/document-share';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  azienda: z.uuid().transform(value => value.toLowerCase()),
  source: documentShareSource.optional(),
  id: z.uuid().transform(value => value.toLowerCase()).optional(),
}).refine(query => Boolean(query.source) === Boolean(query.id));

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = querySchema.safeParse({ azienda: params.get('azienda'), source: params.get('source') ?? undefined,
    id: params.get('id') ?? undefined });
  if (!parsed.success) return json({ error: 'Richiesta di backup non valida.' }, 400);
  const { azienda, source, id } = parsed.data;
  try {
    const { identity, db } = await session(azienda);
    if (!db || identity?.org.id !== azienda || identity.org.role !== 'admin') {
      return json({ error: 'Il backup è riservato agli amministratori dell’azienda.' }, 403);
    }
    if (!source || !id) {
      const snapshot = await readCloudBackup(db, azienda, request.signal);
      return new Response(streamBackupSnapshot(snapshot), { headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
    }

    const signed = await openDocument(db, azienda, id, source, true);
    const file = await fetch(signed, { cache: 'no-store', redirect: 'error', signal: request.signal });
    const mime = documentMimeSchema.safeParse(file.headers.get('content-type')?.split(';')[0].trim().toLowerCase());
    if (!file.ok || !file.body || !mime.success) {
      await file.body?.cancel().catch(() => {});
      return json({ error: 'File originale non disponibile.' }, file.status === 404 ? 404 : 502);
    }
    return new Response(file.body, { headers: { ...headers, 'Content-Type': mime.data, 'Content-Disposition': 'attachment' } });
  } catch (error) {
    if (error instanceof DocumentIntakeError) return json({ error: error.message }, error.status);
    return json({ error: 'Impossibile preparare il backup. Riprova.' }, 500);
  }
}
