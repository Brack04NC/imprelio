import { z } from 'zod';

const jsonBodyLimit = 64 * 1024;
const safeHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

export class DocumentRegistryError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function documentJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: safeHeaders });
}

export function invalidDocumentRequest() {
  return new DocumentRegistryError(400, 'invalid_request', 'Controlla i dati della richiesta.');
}

export function documentApiError(error: unknown) {
  if (error instanceof DocumentRegistryError) return documentJson({ code: error.code, error: error.message }, error.status);
  const { code } = z.object({ code: z.string().optional() }).safeParse(error).data ?? {};
  if (['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(code ?? '')) {
    return documentJson({ code: 'migration_missing', error: 'Attiva il nuovo archivio documenti su Supabase.' }, 503);
  }
  if (code === '42501') return documentJson({ code: 'forbidden', error: 'Operazione non consentita.' }, 403);
  if (code === 'P0002' || code === '23503') return documentJson({ code: 'not_found', error: 'Documento o collegamento non disponibile.' }, 404);
  if (code === 'PT409' || code === '23505') return documentJson({ code: 'conflict', error: 'Esiste già una scheda collegata oppure il documento è cambiato.' }, 409);
  if (code === '22023' || code === '23514') return documentJson({ code: 'invalid_request', error: 'Controlla i dati della richiesta.' }, 400);
  return documentJson({ code: 'unavailable', error: 'Servizio documenti non disponibile. Riprova.' }, 503);
}

export async function readDocumentJson(request: Request, limit = jsonBodyLimit): Promise<unknown> {
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  // Browsers establish same-origin before Next.js normalizes the host behind a proxy.
  if ((fetchSite !== null && fetchSite !== 'same-origin') ||
    (fetchSite === null && origin !== null && origin !== new URL(request.url).origin) ||
    request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' || !request.body) {
    throw invalidDocumentRequest();
  }
  const oversized = () => new DocumentRegistryError(413, 'request_too_large', 'La richiesta supera la dimensione consentita.');
  if (Number(request.headers.get('content-length')) > limit) throw oversized();
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let json = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw oversized();
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode()) as unknown;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof DocumentRegistryError) throw error;
    throw invalidDocumentRequest();
  } finally { reader.releaseLock(); }
}

