import { z } from 'zod';

export const documentShareSource = z.enum(['intake', 'estimate-pdf']);
export const documentShareDuration = z.enum(['24h', '7d', 'permanent']);
export const documentShareHours = { '24h': 24, '7d': 168, permanent: null } as const;
export const documentShareMode = z.enum(['original', 'preview']);
export const documentShareRecipientEmail = z.string().trim().toLowerCase().pipe(z.email().max(254));
export const documentShareToken = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const identifier = z.uuid().transform(value => value.toLowerCase());

export const documentShareQuery = z.object({ azienda: identifier, source: documentShareSource, id: identifier });
export const documentShareAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create_simple'), source: documentShareSource, id: identifier }),
  z.strictObject({ action: z.literal('create'), source: documentShareSource, id: identifier, duration: documentShareDuration.default('7d'),
    mode: documentShareMode.default('original'), recipient_email: documentShareRecipientEmail.nullable().default(null) }),
  z.strictObject({ action: z.literal('revoke'), share_id: identifier }),
]).refine(action => action.action !== 'create' || action.duration !== 'permanent' || action.recipient_email !== null,
  { path: ['recipient_email'], message: 'Indica l’email del destinatario per un link senza scadenza.' });

export const documentShareSchema = z.strictObject({
  id: z.uuid(),
  created_at: z.iso.datetime({ offset: true }),
  expires_at: z.iso.datetime({ offset: true }).nullable(),
  revoked_at: z.iso.datetime({ offset: true }).nullable(),
  mode: documentShareMode.default('original'),
  recipient_email: documentShareRecipientEmail.nullable().default(null),
});
export type DocumentShare = z.infer<typeof documentShareSchema>;
export type DocumentShareSource = z.infer<typeof documentShareSource>;
export type DocumentShareDuration = z.infer<typeof documentShareDuration>;
export type DocumentShareMode = z.infer<typeof documentShareMode>;

export const internalDocumentQuery = z.object({ azienda: identifier, fonte: documentShareSource, id: identifier });
export type InternalDocument = z.infer<typeof internalDocumentQuery>;

export function internalDocumentPath(document: InternalDocument, file = false) {
  const query = new URLSearchParams({ azienda: document.azienda, fonte: document.fonte, id: document.id });
  return `/documenti-interni${file ? '/file' : ''}?${query}`;
}

export function internalDocumentReturnPath(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/documenti-interni?') || value.length > 300) return null;
  const url = new URL(value, 'https://imprelio.invalid');
  const params = url.searchParams;
  const document = internalDocumentQuery.safeParse({ azienda: params.get('azienda'), fonte: params.get('fonte'), id: params.get('id') });
  return document.success && !url.hash ? internalDocumentPath(document.data) : null;
}

export function documentByteRange(header: string | null, size: number) {
  if (header === null) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start < size && end >= start ? { start, end } : null;
}

export function documentContentDisposition(fileName: string, download: boolean) {
  const fallback = fileName.normalize('NFKD').replace(/\p{Mark}/gu, '').replace(/[^\x20-\x7e]|["\\/%]/g, '_');
  const unicode = encodeURIComponent(fileName).replace(/['()*]/g, character => '%' + character.charCodeAt(0).toString(16).toUpperCase());
  return `${download ? 'attachment' : 'inline'}; filename="${fallback}"; filename*=UTF-8''${unicode}`;
}
