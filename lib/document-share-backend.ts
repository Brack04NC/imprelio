import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { z } from 'zod';
import type { database } from './backend';
import { documentMaxBytes, documentPreviewMimeSchema } from './document-intake';
import { DocumentIntakeError, verifiedDocumentOriginal, verifiedOriginalVersion } from './document-intake-backend';
import type { DocumentPreviewFile } from './document-share-preview';
import { createPreviewCache } from './document-preview-cache';
import { performanceEnabled } from './performance-rollout';
import { documentByteRange, documentContentDisposition, documentShareHours, documentShareMode, documentShareRecipientEmail,
  documentShareSchema, documentShareSource, documentShareToken, type DocumentShare, type DocumentShareDuration,
  type DocumentShareMode, type DocumentShareSource, type InternalDocument } from './document-share';
import { isShareRecipientVerified, shareRecipientCookieName, shareRecipientVerificationConfigured } from './document-share-verification';

type Database = Awaited<ReturnType<typeof database>>;
const pageSize = 250;
const originalDetails = z.object({
  file_name: z.string().min(1).max(250).regex(/^[^\x00-\x1f\x7f/\\]+$/),
  mime_type: documentPreviewMimeSchema,
  size_bytes: z.number().int().min(1).max(documentMaxBytes),
});
const publicShareFile = originalDetails.extend({
  expires_at: z.iso.datetime({ offset: true }).nullable(),
  mode: documentShareMode,
});
const resolvedShareFile = publicShareFile.extend({ organization_id: z.uuid(), source: documentShareSource, document_id: z.uuid(),
  recipient_email: documentShareRecipientEmail.nullable() });
const legacyShareFile = resolvedShareFile.omit({ mode: true, recipient_email: true })
  .extend({ expires_at: z.iso.datetime({ offset: true }) });
type ResolvedShare = z.infer<typeof resolvedShareFile>;

function digest(token: string) {
  return createHash('sha256').update(token, 'ascii').digest('hex');
}

function missingRpc(error: { code?: string } | null) {
  return error?.code === 'PGRST202' || error?.code === '42883';
}

export function documentSharingEnabled() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

function serviceDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new DocumentIntakeError('Condivisioni non configurate.', 503, 'shares_unavailable');
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function createSimpleDocumentShare(db: Database, org: string, source: DocumentShareSource, id: string) {
  if (!documentSharingEnabled()) throw new DocumentIntakeError('Condivisioni non configurate.', 503, 'shares_unavailable');
  const token = randomBytes(32).toString('base64url');
  const { data, error } = await db.rpc('imprelio_create_simple_document_share', { org, src: source, file_id: id, digest: digest(token) });
  if (missingRpc(error)) {
    throw new DocumentIntakeError('Per attivare il link pubblico aggiorna Supabase alla migrazione 030.', 503, 'migration_missing');
  }
  if (error) throw error;
  return { share: documentShareSchema.parse(data), path: `/condivisi/${token}` };
}

export async function createDocumentShare(db: Database, org: string, source: DocumentShareSource, id: string, duration: DocumentShareDuration,
  mode: DocumentShareMode, recipientEmail: string | null) {
  if (!documentSharingEnabled()) throw new DocumentIntakeError('Condivisioni non configurate.', 503, 'shares_unavailable');
  if (recipientEmail && !shareRecipientVerificationConfigured()) {
    throw new DocumentIntakeError('La verifica email non è configurata. Contatta chi gestisce Imprelio.', 503, 'verification_unavailable');
  }
  const token = randomBytes(32).toString('base64url');
  const payload = {
    org, file_source: source, file_id: id, digest: digest(token), duration_hours: documentShareHours[duration],
  };
  const { data, error } = mode === 'original' && !recipientEmail && duration !== 'permanent'
    ? await db.rpc('imprelio_create_document_share', payload)
    : await db.rpc('imprelio_create_advanced_document_share', { ...payload, mode, recipient_email: recipientEmail });
  if (error) throw error;
  return { share: documentShareSchema.parse(data), path: `/condivisi/${token}` };
}

export async function listDocumentShares(db: Database, org: string, source: DocumentShareSource, id: string) {
  const shares: DocumentShare[] = [];
  const args = { org, file_source: source, file_id: id };
  const page = (name: string, offset: number) => db.rpc(name, args)
    .order('created_at', { ascending: false }).order('id').range(offset, offset + pageSize - 1);
  let name = 'imprelio_list_advanced_document_shares';
  for (let offset = 0; ; offset += pageSize) {
    let { data, error } = await page(name, offset);
    if (offset === 0 && missingRpc(error)) {
      name = 'imprelio_list_document_shares';
      ({ data, error } = await page(name, offset));
    }
    if (error) throw error;
    const rows = documentShareSchema.array().parse(data);
    shares.push(...rows);
    if (rows.length < pageSize) return shares;
  }
}

export async function revokeDocumentShare(db: Database, org: string, id: string) {
  const args = { org, share_id: id };
  let { data, error } = await db.rpc('imprelio_revoke_advanced_document_share', args);
  if (missingRpc(error)) ({ data, error } = await db.rpc('imprelio_revoke_document_share', args));
  if (error) throw error;
  return documentShareSchema.parse(data);
}

async function resolveShare(token: string, service: ReturnType<typeof serviceDatabase>) {
  const args = { digest: digest(token) };
  const result = await service.rpc('imprelio_resolve_advanced_document_share', args);
  if (missingRpc(result.error)) {
    const legacy = await service.rpc('imprelio_resolve_document_share', args);
    if (legacy.error) throw legacy.error;
    return legacy.data == null ? null : { ...legacyShareFile.parse(legacy.data), mode: 'original' as const, recipient_email: null };
  }
  if (result.error) throw result.error;
  return result.data == null ? null : resolvedShareFile.parse(result.data);
}

export async function getPublicDocumentShare(token: string) {
  if (!documentShareToken.test(token)) return null;
  const resolved = await resolveShare(token, serviceDatabase());
  if (!resolved) return null;
  if (!await recipientCanAccess(resolved, token)) {
    return { kind: shareRecipientVerificationConfigured() ? 'verify' : 'unavailable' } as const;
  }
  return { kind: 'file', file: publicShareFile.parse(resolved) } as const;
}

async function recipientCanAccess(share: ResolvedShare, token: string) {
  if (!share.recipient_email) return true;
  const cookie = (await cookies()).get(shareRecipientCookieName(token));
  return isShareRecipientVerified(cookie?.value, token, share.recipient_email);
}

export const privateDocumentHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function fileMissing() { return new Response(null, { status: 404, headers: privateDocumentHeaders }); }
function originalUnavailable(failure: unknown) {
  if (failure instanceof DocumentIntakeError && failure.status === 404) return fileMissing();
  return new Response(null, { status: 503, headers: privateDocumentHeaders });
}

export async function servePublicDocumentShare(request: Request, token: string) {
  if (!documentShareToken.test(token)) return fileMissing();
  try {
    const service = serviceDatabase();
    const share = await resolveShare(token, service);
    if (!share || share.mode !== 'original' || !await recipientCanAccess(share, token)) return fileMissing();
    return await serveOriginal(request, share,
      () => verifiedDocumentOriginal(service, share.organization_id, share.document_id, share.source, share.mime_type, 60));
  } catch (failure) { return originalUnavailable(failure); }
}

export async function getInternalDocument(db: Database, target: InternalDocument) {
  const intake = target.fonte === 'intake';
  const columns = intake ? 'file_name,mime_type,size_bytes' : 'file_name,size_bytes,sites!inner(id)';
  const { data, error } = await db.from(intake ? 'document_imports' : 'estimate_pdf_files').select(columns)
    .eq('organization_id', target.azienda).eq('id', target.id).not('uploaded_at', 'is', null).maybeSingle()
    .overrideTypes<{ file_name: string; mime_type?: string; size_bytes: number }, { merge: false }>();
  if (error) throw error;
  return data ? originalDetails.parse({ ...data, mime_type: intake ? data.mime_type : 'application/pdf' }) : null;
}

export async function serveInternalDocument(request: Request, db: Database, target: InternalDocument) {
  try {
    const file = await getInternalDocument(db, target);
    return file ? await serveOriginal(request, file,
      () => verifiedDocumentOriginal(db, target.azienda, target.id, target.fonte, file.mime_type, 60)) : fileMissing();
  } catch (failure) { return originalUnavailable(failure); }
}

const cachedOriginal = createPreviewCache<Uint8Array>(96 * 1024 * 1024, 5 * 60_000, bytes => bytes.byteLength);
const watermarkDate = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Rome' });

export async function getAuthorizedPreviewFile(request: Request, token: string) {
  if (!documentShareToken.test(token) || !documentSharingEnabled()) return null;
  const service = serviceDatabase();
  const share = await resolveShare(token, service);
  if (!share || share.mode !== 'preview' || !await recipientCanAccess(share, token)) return null;
  const { url, etag, ranges } = await verifiedOriginalVersion(service, share.organization_id, share.document_id, share.source, share.mime_type, 60);
  const enabled = performanceEnabled('pdf', share.organization_id);
  const key = enabled && etag ? JSON.stringify([share.organization_id, share.source, share.document_id, share.size_bytes, etag]) : null;
  const viewer = share.recipient_email ?? `Rif. ${digest(token).slice(0, 10).toUpperCase()}`;
  const watermark = `${viewer} · ${watermarkDate.format(new Date())} · Imprelio`;
  const readBytes = async (slice?: { start: number; end: number }) => {
    const headers = new Headers({ 'Accept-Encoding': 'identity' });
    if (etag && !etag.startsWith('W/')) headers.set('If-Match', etag);
    if (slice) headers.set('Range', `bytes=${slice.start}-${slice.end - 1}`);
    const response = await fetch(url, { headers, redirect: 'error', cache: 'no-store',
      signal: key ? AbortSignal.timeout(20_000) : AbortSignal.any([request.signal, AbortSignal.timeout(20_000)]) });
    const expectedBytes = slice ? slice.end - slice.start : share.size_bytes;
    const expectedRange = slice ? `bytes ${slice.start}-${slice.end - 1}/${share.size_bytes}` : null;
    if (response.status !== (slice ? 206 : 200) || !validOriginal(response, share.mime_type, expectedBytes, expectedRange)
        || (etag && response.headers.get('etag') !== etag)) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 404) throw new DocumentIntakeError('Pagina non disponibile.', 404, 'not_found');
      throw new Error('Originale non disponibile per l’anteprima.');
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength !== expectedBytes) throw new Error('Dimensione dell’originale non valida.');
    return bytes;
  };
  const read = async (): Promise<DocumentPreviewFile> => {
    if (key && ranges && share.mime_type === 'application/pdf' && share.size_bytes > 1024 * 1024) {
      return { watermark, mime_type: 'application/pdf', size: share.size_bytes,
        readRange: (start, end) => cachedOriginal(JSON.stringify([key, start, end]), () => readBytes({ start, end })) };
    }
    return { bytes: await cachedOriginal(key, readBytes), watermark, mime_type: share.mime_type };
  };
  return { key, watermark, read };
}

function validOriginal(response: Response, mime: string, size: number, range: string | null) {
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  return response.body && contentType === mime && response.headers.get('content-range') === range
    && Number(response.headers.get('content-length')) === size && [null, 'identity'].includes(response.headers.get('content-encoding'));
}

async function serveOriginal(request: Request, file: z.infer<typeof originalDetails>, getUrl: () => Promise<URL>) {
  const rangeHeader = request.method === 'GET' && !request.headers.has('if-range') ? request.headers.get('range') : null;
  const range = documentByteRange(rangeHeader, file.size_bytes);
  const headers = new Headers({ ...privateDocumentHeaders, 'Accept-Ranges': 'bytes' });
  if (range === null) {
    headers.set('Content-Range', `bytes */${file.size_bytes}`);
    return new Response(null, { status: 416, headers });
  }

  const url = await getUrl();
  headers.set('Content-Type', file.mime_type);
  headers.set('Content-Disposition', documentContentDisposition(file.file_name, new URL(request.url).searchParams.get('download') === '1'));
  if (request.method === 'HEAD') {
    headers.set('Content-Length', String(file.size_bytes));
    return new Response(null, { headers });
  }

  const upstreamHeaders = new Headers({ 'Accept-Encoding': 'identity' });
  if (range) upstreamHeaders.set('Range', `bytes=${range.start}-${range.end}`);
  const upstream = await fetch(url, { headers: upstreamHeaders, redirect: 'error', cache: 'no-store', signal: request.signal });
  const partial = upstream.status === 206 && range !== undefined;
  const size = partial ? range.end - range.start + 1 : file.size_bytes;
  const expectedRange = partial ? `bytes ${range.start}-${range.end}/${file.size_bytes}` : null;
  if ((upstream.status !== 200 && !partial) || !validOriginal(upstream, file.mime_type, size, expectedRange)) {
    await upstream.body?.cancel().catch(() => {});
    return upstream.status === 404 ? fileMissing() : new Response(null, { status: 502, headers: privateDocumentHeaders });
  }
  if (expectedRange) headers.set('Content-Range', expectedRange);
  headers.set('Content-Length', String(size));
  return new Response(upstream.body, { status: partial ? 206 : 200, headers });
}
