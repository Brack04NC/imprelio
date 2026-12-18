import { z } from 'zod';
import { documentDraftKind, documentMetadataInput, type OperationDocumentDraft, type RegistryDocument } from './document-registry.ts';

const extractedFields = z.object({
  title: z.string().optional(), number: z.string().optional(), date: z.iso.date().optional().catch(undefined),
  issuer: z.string().optional(), recipient: z.string().optional(),
});
const extractedMetadata = z.object({
  title: z.string().optional(), description: z.string().optional(), author: z.string().optional(), keywords: z.array(z.string()).optional(),
});
const invoiceData = z.object({
  cause: z.array(z.string()).optional(),
  vat: z.array(z.object({ rate: z.string().optional() })).optional(),
  lines: z.array(z.object({
    description: z.string(), unit: z.string().optional(), quantity: z.string().optional(), unitPrice: z.string().optional(),
  })).optional(),
});
const extractedDocument = z.object({
  kind: documentDraftKind.optional().catch(undefined),
  fields: extractedFields.optional().catch(undefined),
  metadata: extractedMetadata.optional().catch(undefined),
  structured: z.object({ invoices: z.array(invoiceData).optional() }).optional().catch(undefined),
});

export function extractionOf(document: RegistryDocument) {
  return extractedDocument.parse(document.extracted ?? {});
}

export function metadataSuggestions(document: RegistryDocument) {
  const { fields, metadata, structured } = extractionOf(document);
  const clean = (value?: string) => value?.replaceAll('\0', '').trim() ?? '';
  const title = clean(metadata?.title) || clean(fields?.title);
  const description = clean(metadata?.description) || clean(structured?.invoices?.[0]?.cause?.join(' '));
  const author = clean(metadata?.author);
  const tags = metadata?.keywords?.map(tag => clean(tag).slice(0, 60)).filter(Boolean).slice(0, 20) ?? [];
  return documentMetadataInput.pick({ title: true, description: true, author: true, tags: true }).parse({
    ...(!document.title && title ? { title: title.slice(0, 250) } : {}),
    ...(!document.description && description ? { description: description.slice(0, 2000) } : {}),
    ...(!document.author && author ? { author: author.slice(0, 160) } : {}),
    ...(!document.tags.length && tags.length ? { tags } : {}),
  });
}

export function draftFrom(document: RegistryDocument): OperationDocumentDraft | undefined {
  if (document.source !== 'intake' || document.search_excluded || document.archived ||
    (document.status !== 'ready' && document.status !== 'review')) return undefined;
  const { kind, fields, structured } = extractionOf(document);
  if (!kind || !fields) return undefined;
  const invoice = structured?.invoices?.length === 1 ? structured.invoices[0] : undefined;
  const lines = (invoice?.lines ?? []).slice(0, 100).map(row => ({
    description: row.description.slice(0, 2000),
    unit: row.unit?.slice(0, 60) || '',
    quantity: row.quantity || '',
    unit_price: row.unitPrice || '',
  }));
  const rates = new Set(invoice?.vat?.map(rate => rate.rate?.trim()).filter(Boolean) ?? []);
  const vat = rates.size === 1 ? [...rates][0] ?? '' : '';
  const party = kind === 'invoice' ? { party: fields.issuer || fields.recipient || '', direction: '', vat } :
    kind === 'order' ? { supplier: fields.issuer || '', vat } :
      { sender: fields.issuer || '', recipient: fields.recipient || '', direction: '' };
  const draftFields: Record<string, string> = Object.fromEntries(Object.entries(party).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string').map(([key, value]) => [key, value.slice(0, 2000)]));
  return {
    documentId: document.id, kind, title: (fields.number || document.title || fields.title || '').slice(0, 160),
    date: fields.date || '', siteId: document.site_id, fields: draftFields, lines,
  };
}

