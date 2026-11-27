import { session } from '@/lib/backend';
import { internalDocumentQuery } from '@/lib/document-share';
import { privateDocumentHeaders, serveInternalDocument } from '@/lib/document-share-backend';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = internalDocumentQuery.safeParse({ azienda: params.get('azienda'), fonte: params.get('fonte'), id: params.get('id') });
  if (!parsed.success) return new Response(null, { status: 404, headers: privateDocumentHeaders });
  try {
    const { db, identity } = await session(parsed.data.azienda);
    if (!db || identity?.org.id !== parsed.data.azienda) return new Response(null, { status: 404, headers: privateDocumentHeaders });
    return await serveInternalDocument(request, db, parsed.data);
  } catch {
    return new Response(null, { status: 503, headers: privateDocumentHeaders });
  }
}

export async function HEAD(request: Request) { return GET(request); }
