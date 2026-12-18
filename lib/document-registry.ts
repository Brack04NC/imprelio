import { z } from 'zod';
import type { Values } from './operation-types.ts';

export const documentSearchPageSize = 12;
export const documentSearchResponseBytes = 64 * 1024;
export const documentIdentifier = z.uuid().transform(value => value.toLowerCase());
export const documentStatus = z.enum(['pending', 'processing', 'ready', 'error', 'review']);
export const documentMatchSource = z.enum(['metadata', 'native', 'ocr', 'linked']);
export const documentRegistrySource = z.enum(['intake', 'estimate-pdf', 'estimate-quote', 'operation']);
export const documentTargetType = z.enum(['client', 'site', 'intervention', 'operation']);
export const documentResultSource = z.enum([...documentRegistrySource.options, 'client', 'site', 'intervention']);
export const documentDraftKind = z.enum(['invoice', 'order', 'ddt']);

const userText = (limit: number) => z.string().trim().max(limit).refine(value => !value.includes('\0'));
const jsonObject = z.record(z.string(), z.unknown());
const dateTime = z.iso.datetime({ offset: true });

export const documentSearchInput = z.strictObject({
  term: userText(250).default(''),
  filters: z.strictObject({
    kind: z.string().regex(/^[a-z][a-z-]{1,39}$/).optional(),
    start_date: z.iso.date().optional(),
    end_date: z.iso.date().optional(),
    client_id: documentIdentifier.optional(),
    site_id: documentIdentifier.optional(),
    status: documentStatus.optional(),
    match_source: documentMatchSource.optional(),
  }).refine(filters => !filters.start_date || !filters.end_date || filters.start_date <= filters.end_date).default({}),
  page: z.number().int().min(1).max(1000).default(1),
});

export const documentSearchResult = z.object({
  id: documentIdentifier.nullable(),
  source: documentResultSource,
  source_id: documentIdentifier,
  kind: z.string().max(40),
  title: z.string().transform(value => value.slice(0, 250)),
  snippet: z.string().nullish().transform(value => (value ?? '').slice(0, 320)),
  match_source: documentMatchSource.nullable(),
  page_number: z.number().int().positive().nullable(),
  created_at: dateTime.nullable(),
  site_id: documentIdentifier.nullable(),
  status: documentStatus.nullable(),
  archived: z.boolean().optional(),
  href: z.string().nullable().default(null),
});
export const documentSearchPage = z.object({
  results: z.array(documentSearchResult).max(documentSearchPageSize),
  has_more: z.boolean(),
  page: z.number().int().positive(),
});

export const documentMetadataInput = z.strictObject({
  title: userText(250).optional(),
  description: userText(2000).optional(),
  author: userText(160).optional(),
  notes: userText(2000).optional(),
  tags: z.array(userText(60).min(1)).max(20).transform(tags => [...new Set(tags)]).optional(),
  search_excluded: z.boolean().optional(),
  archived: z.boolean().optional(),
});

export const documentRegistryEntry = z.object({
  id: documentIdentifier,
  organization_id: documentIdentifier,
  source: documentRegistrySource,
  source_id: documentIdentifier,
  kind: z.string().max(40),
  site_id: documentIdentifier.nullable(),
  file_name: z.string().nullable(),
  mime_type: z.string().nullable(),
  size_bytes: z.number().int().nonnegative().nullable(),
  page_count: z.number().int().nonnegative().nullable(),
  uploaded_by: documentIdentifier.nullable(),
  uploaded_at: dateTime.nullable(),
  created_at: dateTime,
  updated_at: dateTime,
  record_date: z.iso.date().nullable(),
  archived: z.boolean(),
  base_title: z.string().nullable(),
  title: z.string().nullish().transform(value => value ?? ''),
  description: z.string().nullish().transform(value => value ?? ''),
  author: z.string().nullish().transform(value => value ?? ''),
  notes: z.string().nullish().transform(value => value ?? ''),
  tags: z.array(z.string()),
  structured: jsonObject,
  extracted: jsonObject,
  status: documentStatus,
  operational_status: z.string().nullable(),
  processing_error: z.string().nullable(),
  search_excluded: z.boolean(),
  checksum: z.string().nullable(),
  extractor_version: z.string().nullable(),
});

export const documentContent = z.object({
  page_number: z.number().int().positive(),
  native_text: z.string().nullish().transform(value => value ?? ''),
  ocr_text: z.string().nullish().transform(value => value ?? ''),
  truncated: z.boolean().default(false),
});

export const documentLink = z.object({
  target_type: documentTargetType,
  target_id: documentIdentifier,
  title: z.string(),
  href: z.string().nullable(),
});

export const documentTarget = z.object({
  id: documentIdentifier,
  type: documentTargetType,
  title: z.string(),
  href: z.string().nullable(),
});

export const documentDetail = z.object({
  document: documentRegistryEntry,
  content: documentContent.nullable(),
  links: z.array(documentLink),
  editable: z.boolean(),
  original_url: z.string().nullable(),
  download_url: z.string().nullable(),
  source_url: z.string().nullable(),
  draft_url: z.string().nullable(),
  suggested_links: z.array(documentTarget).max(3).default([]),
  suggestions: documentMetadataInput.pick({ title: true, description: true, author: true, tags: true }),
});

export const documentIndexStatus = z.object({
  paused: z.boolean(),
  pending: z.number().int().nonnegative(),
  processing: z.number().int().nonnegative(),
  ready: z.number().int().nonnegative(),
  error: z.number().int().nonnegative(),
  review: z.number().int().nonnegative(),
  ocr_pages: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  estimated_seconds: z.number().int().nonnegative().nullable(),
  issues: z.array(z.object({
    id: documentIdentifier,
    title: z.string().max(250),
    status: z.enum(['error', 'review']),
    error_code: z.string().nullable(),
  })).max(12).default([]),
});

export const documentIndexControl = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['pause', 'resume', 'retry_all', 'backfill']) }),
  z.strictObject({ action: z.literal('retry'), document_id: documentIdentifier }),
]);

export type RegistryDocument = z.infer<typeof documentRegistryEntry>;
export type DocumentDetail = z.infer<typeof documentDetail>;
export type DocumentIndexStatus = z.infer<typeof documentIndexStatus>;
export type DocumentSearchPage = z.infer<typeof documentSearchPage>;
export type DocumentSearchResult = z.infer<typeof documentSearchResult>;
export type DocumentTarget = z.infer<typeof documentTarget>;
export type DocumentTargetType = z.infer<typeof documentTargetType>;
export type DocumentSearchInput = z.input<typeof documentSearchInput>;
export type DocumentIndexControl = z.input<typeof documentIndexControl>;

export type OperationDocumentDraft = {
  documentId: string;
  kind: z.infer<typeof documentDraftKind>;
  title: string;
  date: string;
  siteId: string | null;
  fields: Values;
  lines: Values[];
};
