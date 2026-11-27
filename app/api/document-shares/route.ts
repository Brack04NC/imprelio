import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { session } from '@/lib/backend';
import { documentShareAction, documentShareQuery } from '@/lib/document-share';
import { createDocumentShare, createSimpleDocumentShare, listDocumentShares, revokeDocumentShare } from '@/lib/document-share-backend';
import { DocumentIntakeError } from '@/lib/document-intake-backend';

export const runtime = 'nodejs';
const identifier = z.uuid().transform(value => value.toLowerCase());
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers });
}

function error(code: string, message: string, status: number) {
  return json({ code, error: message }, status);
}

function invalid() { return error('invalid_request', 'Richiesta non valida.', 400); }
function forbidden() { return error('forbidden', 'Azienda non accessibile.', 403); }

function fromFailure(failure: unknown) {
  if (failure instanceof DocumentIntakeError) return error(failure.code, failure.message, failure.status);
  const code = (failure as { code?: string } | null)?.code;
  if (code === '42501') return forbidden();
  if (code === '22023') return invalid();
  if (code === 'P0002') return error('not_found', 'Documento o condivisione non disponibile.', 404);
  if (['42P01', '42883', 'PGRST202', 'PGRST205'].includes(code ?? '')) {
    return error('migration_missing', 'Per attivare le condivisioni avanzate aggiorna Supabase alla migrazione 029.', 503);
  }
  return error('shares_unavailable', 'Condivisioni non disponibili. Riprova.', 500);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const query = documentShareQuery.safeParse({ azienda: params.get('azienda'), source: params.get('source'), id: params.get('id') });
  if (!query.success) return invalid();
  try {
    const { azienda, source, id } = query.data;
    const { db, identity } = await session(azienda);
    if (!db || identity?.org.id !== azienda) return forbidden();
    return json({ shares: await listDocumentShares(db, azienda, source, id) });
  } catch (failure) { return fromFailure(failure); }
}

export async function POST(request: NextRequest) {
  if (request.headers.get('sec-fetch-site') === 'cross-site'
    || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return invalid();
  const organization = identifier.safeParse(request.nextUrl.searchParams.get('azienda'));
  if (!organization.success) return invalid();
  try {
    const org = organization.data;
    const { db, identity } = await session(org);
    if (!db || identity?.org.id !== org) return forbidden();
    const action = documentShareAction.safeParse(await request.json().catch(() => null));
    if (!action.success) return invalid();
    const input = action.data;
    if (input.action === 'create_simple') {
      const productionHost = process.env.VERCEL_ENV === 'production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : null;
      const site = URL.parse(process.env.IMPRELIO_SITE_URL || (productionHost ? `https://${productionHost}` : request.nextUrl.origin));
      if (!site || !['http:', 'https:'].includes(site.protocol) || site.username || site.password) {
        return error('shares_unavailable', 'Configura l’indirizzo pubblico di Imprelio per creare il link.', 503);
      }
      const share = await createSimpleDocumentShare(db, org, input.source, input.id);
      return json({ ...share, url: new URL(share.path, site.origin).href }, 201);
    }
    if (input.action === 'create') return json(await createDocumentShare(db, org, input.source, input.id,
      input.duration, input.mode, input.recipient_email), 201);
    return json({ share: await revokeDocumentShare(db, org, input.share_id) });
  } catch (failure) { return fromFailure(failure); }
}
