import { z } from 'zod';

export const documentKinds = ['invoice', 'quote', 'estimate', 'other'] as const;
export const documentKindSchema = z.enum(documentKinds);
export type DocumentKind = z.infer<typeof documentKindSchema>;
export const documentKindLabels: Record<DocumentKind, string> = {
  invoice: 'Fattura', quote: 'Preventivo', estimate: 'Computo metrico', other: 'Altro documento',
};

export const documentExtensionByMime = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'text/csv': '.csv',
  'text/plain': '.txt',
  'application/xml': '.xml',
} as const;
export const documentMimeSchema = z.enum(Object.keys(documentExtensionByMime) as (keyof typeof documentExtensionByMime)[]);
export type DocumentMime = z.infer<typeof documentMimeSchema>;
export const documentMaxBytes = 25 * 1024 * 1024;
export const documentPreviewMimeSchema = z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

export function canPreviewDocument(mime: string) {
  return documentPreviewMimeSchema.safeParse(mime).success;
}

const extensions = new Map<string, DocumentMime>(
  (Object.entries(documentExtensionByMime) as [DocumentMime, string][]).map(([mime, suffix]) => [suffix, mime]),
);
extensions.set('.jpeg', 'image/jpeg');

export function documentMimeForName(name: string): DocumentMime | undefined {
  const extension = /\.[a-z]+$/i.exec(name.trim())?.[0].toLowerCase();
  return extension ? extensions.get(extension) : undefined;
}

export function documentFileName(name: string) {
  const base = name.normalize('NFC').split(/[/\\]/).pop()?.replace(/[\x00-\x1f\x7f]/g, '').trim() ?? '';
  const extension = /\.[a-z]+$/i.exec(base)?.[0] ?? '';
  const stem = (extension ? base.slice(0, -extension.length) : base).trim() || 'Documento';
  return stem.slice(0, 250 - extension.length) + extension;
}

export const documentFieldLimits = { title: 250, number: 100, issuer: 250, recipient: 250, text: 24_000 } as const;
const text = (size: number) => z.string().trim().max(size).refine(value => !value.includes('\0'));

export const documentFieldsSchema = z.strictObject({
  title: text(documentFieldLimits.title),
  number: text(documentFieldLimits.number),
  date: z.union([z.literal(''), z.iso.date().refine(value => value >= '0001-01-01')]),
  issuer: text(documentFieldLimits.issuer),
  recipient: text(documentFieldLimits.recipient),
  total: z.string().trim().transform(value => value.replace(',', '.')).refine(value => value === '' || /^-?\d{1,12}(?:\.\d{1,2})?$/.test(value)),
  currency: z.string().trim().toUpperCase().regex(/^(?:[A-Z]{3})?$/),
  text: text(documentFieldLimits.text),
});
export type DocumentFields = z.infer<typeof documentFieldsSchema>;

export function blankDocumentFields(): DocumentFields {
  return { title: '', number: '', date: '', issuer: '', recipient: '', total: '', currency: '', text: '' };
}

export const documentExtractionSchema = z.strictObject({
  kind: documentKindSchema,
  status: z.enum(['extracted', 'review', 'unreadable']),
  fields: documentFieldsSchema,
});
export type DocumentExtraction = z.infer<typeof documentExtractionSchema>;

export const documentEntrySchema = z.strictObject({
  id: z.uuid(),
  kind: documentKindSchema,
  file_name: z.string().min(1).max(250),
  mime_type: documentMimeSchema,
  size_bytes: z.number().int().min(1).max(documentMaxBytes),
  site_id: z.uuid().nullable(),
  created_at: z.iso.datetime({ offset: true }),
  source: z.enum(['intake', 'estimate-pdf']),
  extraction: documentExtractionSchema,
});
export type DocumentEntry = z.infer<typeof documentEntrySchema>;

export const documentPageSize = 12;
export const documentSiteSchema = z.object({ id: z.uuid(), name: z.string(), city: z.string() });
export type DocumentSite = z.infer<typeof documentSiteSchema>;

export const documentSummarySchema = documentEntrySchema.extend({
  site_name: z.string().nullable().optional(),
  extraction: documentExtractionSchema.extend({ fields: documentFieldsSchema.omit({ text: true }) }),
});
export type DocumentSummary = z.infer<typeof documentSummarySchema>;
export const documentPageSchema = z.object({
  entries: z.array(documentSummarySchema).max(documentPageSize),
  total: z.number().int().nonnegative(),
  matched: z.number().int().nonnegative(),
  page: z.number().int().positive(),
});
export type DocumentPage = z.infer<typeof documentPageSchema>;

export function summarizeDocument(entry: DocumentSummary): DocumentSummary {
  if (!('text' in entry.extraction.fields)) return entry;
  const { text: _transcript, ...fields } = entry.extraction.fields;
  return { ...entry, extraction: { ...entry.extraction, fields } };
}

export function paginateDocuments(entries: DocumentSummary[], sites: { id: string; name: string }[], search: string,
  kind: DocumentKind | '', requestedPage: number): DocumentPage {
  const names = new Map(sites.map(site => [site.id, site.name]));
  const needle = search.trim().toLocaleLowerCase('it');
  const filtered = entries.filter(entry => {
    const { fields } = entry.extraction;
    return (!kind || entry.kind === kind) && (!needle || [entry.file_name, fields.title, fields.number, fields.issuer,
      fields.recipient, entry.site_id && names.get(entry.site_id)].some(field => field?.toLocaleLowerCase('it').includes(needle)));
  });
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(filtered.length / documentPageSize)));
  const summaries = filtered.slice((page - 1) * documentPageSize, page * documentPageSize).map(entry => ({
    ...summarizeDocument(entry), site_name: entry.site_id ? names.get(entry.site_id) ?? null : null,
  }));
  return { entries: summaries, total: entries.length, matched: filtered.length, page };
}

export function documentIntakeHref(kind?: DocumentKind, site?: string) {
  const query = new URLSearchParams({ importa: '1' });
  if (kind) query.set('tipo', kind);
  if (site) query.set('cantiere', site);
  return `/gestione/archivio-documenti?${query}`;
}
